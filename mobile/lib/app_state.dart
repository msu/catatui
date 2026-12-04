// The state of the app: the sign-in, the models, the chats, and the answer that comes.

import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:http/http.dart' as http;

import 'api.dart';
import 'auth.dart';
import 'chats.dart';
import 'config.dart';
import 'continue_text.dart';
import 'demo_tools.dart';
import 'diagnostics.dart';
import 'feedback.dart';
import 'voice.dart';

// Secret values on the phone (Keychain on iOS, Keystore on Android). The tests use a map.
abstract class Secrets {
  Future<String?> read(String name);
  Future<void> write(String name, String value);
  Future<void> delete(String name);
}

String systemPrompt(DateTime now) =>
    'You are CatChat, an AI assistant for Montana State University students. '
    'Give clear and correct answers. Use markdown. '
    'Today is ${_weekdays[now.weekday - 1]}, ${now.toIso8601String().substring(0, 10)}. '
    // Reviews of campus assistants: old office hours and people, and sources that do not exist.
    'You cannot search the web and you cannot see MSU systems, schedules, grades or accounts. '
    'Your knowledge of MSU offices, people, hours, dates and prices can be old: say so, and tell the student to check montana.edu. '
    'Do not invent sources, links, quotes or citations. When you are not sure, say that you are not sure.';

const _weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

class AppState extends ChangeNotifier {
  AppState({
    required this.secrets,
    required this.store,
    required this.client,
    this.demo = demoBuild,
    AssetLoader? assets,
    ProblemLog? problems,
    RequestLog? requests,
    Voice Function()? newVoice,
  }) : api = CatChat(client),
       requests = requests ?? RequestLog(),
       newVoice = newVoice ?? PhoneVoice.new,
       problems = problems ?? ProblemLog(),
       demoTools = demo ? DemoTools(assets ?? rootBundle.loadString) : null;

  // The model can ask for tools this number of times for one question.
  static const maxToolRounds = 5;

  // The mock tools of demo mode. Null in a normal build.
  final DemoTools? demoTools;

  // Demo mode: the app shows mock data, with a "DEMO" badge. The tests set it.
  final bool demo;

  final Secrets secrets;
  final ChatStore store;
  final http.Client client;
  final CatChat api;

  bool loaded = false;
  Credential? credential;
  List<String> models = [];
  String? model;
  // A start in this time after the last change of a chat opens that chat again.
  static const reopenWithin = Duration(minutes: 10);

  List<Chat> chats = [];
  Chat chat = Chat.create();
  bool busy = false;

  // The Today card of the empty chat is open (not one line). The app keeps the choice of the student.
  bool todayOpen = false;
  Future<void> setTodayOpen(bool open) async {
    todayOpen = open;
    await secrets.write('today_open', open ? 'yes' : 'no');
  }

  // The microphone and the voice of the phone, for the voice conversation (voice.dart). The tests give a fake one.
  final Voice Function() newVoice;
  static const spokenNote =
      ' The student talks to you and hears your answer read aloud. Answer in one to three short sentences, in plain words. '
      'Do not use markdown, lists, tables, code or formulas.';

  // The last chat requests, for Diagnostics (diagnostics.dart): times and results, no message text.
  final RequestLog requests;
  // The question that waits for its answer: its clock, its requests to CatChat, and what happened to it.
  Stopwatch? _asked;
  int? _firstTextMs;
  final _traces = <RequestTrace>[];
  bool _leftFront = false;

  // The screen calls it when the app leaves the front: an answer that stops then has a known reason.
  void leftFront() {
    if (!busy) return;
    _leftFront = true;
    _cameBack = false;
  }

  // The app is at the front again. If the answer goes on after this, a later error is not from the time off the screen.
  bool _cameBack = false;
  void cameBack() => _cameBack = true;

  // The errors that the app showed, and the saved reports of Report a Problem (feedback.dart).
  final ProblemLog problems;

  // The error on the screen. Each one goes in the problem log.
  String? get error => _error;
  String? _error;
  set error(String? text) {
    _error = text;
    if (text != null) problems.noteError(text, model);
  }

  // A message for the sign-in screen: why the app asks the student to sign in again.
  String? notice;
  static const keyStopped = 'Your CatChat key does not work any more. Sign in again to get a new key. Your chats stay on this phone.';
  static const chatTooLong = 'This chat is too long for the model. Start a new chat to go on.';
  static final _contextError = RegExp(r'context[ _](length|window|size)|maximum context|too many tokens|reduce the length', caseSensitive: false);

  StreamSubscription<ChatEvent>? _answer;
  // The student's answer on the plan card (Send to advisor: true). Not null while the card waits.
  Completer<bool>? _planAnswer;

  bool get waitingForPlan => _planAnswer != null;

  // The tap on the plan card.
  void answerPlan(bool send) {
    final waiting = _planAnswer;
    _planAnswer = null;
    if (waiting != null && !waiting.isCompleted) waiting.complete(send);
  }

  Message? _answerMessage;

  // The question that waits for its answer, and the question of the last answer that failed.
  Message? _question;
  Message? _failed;

  // The error is from the last question of this chat: the Try Again button can send it again.
  bool get canRetry => !busy && error != null && _failed != null && chat.messages.contains(_failed);

  // Sends the failed question again. The part of the answer that came before the error goes.
  Future<void> retry() async {
    final question = _failed;
    if (!canRetry || question == null) return;
    // No model list: the first request of the app failed. Get the list, then ask.
    if (model == null) await refreshModels();
    if (model == null || !identical(question, _failed) || !chat.messages.contains(question)) return;
    chat.messages.removeRange(chat.messages.indexOf(question), chat.messages.length);
    send(question.text);
  }

  // The last question of the open chat.
  Message? get lastQuestion {
    for (final m in chat.messages.reversed) {
      if (m.role == 'user') return m;
    }
    return null;
  }

  bool get canAskAgain => !busy && credential != null && lastQuestion != null;

  // Asks the last question again: Regenerate (the same text) or Edit (new text). The old answer goes.
  // False: nothing was sent, and the chat did not change.
  bool askAgain([String? text]) {
    final question = lastQuestion;
    if (!canAskAgain || question == null) return false;
    final asked = (text ?? question.text).trim();
    if (asked.isEmpty) return false;
    // No model list: send gives the error, and the chat keeps the old question and answer.
    if (model == null) return send(asked);
    final at = chat.messages.indexOf(question);
    final old = chat.messages.sublist(at);
    chat.messages.removeRange(at, chat.messages.length);
    if (!send(asked)) {
      chat.messages.addAll(old);
      return false;
    }
    // If the new answer does not come (no network, an error, Stop before the first word), the old question and
    // answer come back: a tap on Regenerate with CatChat down must not delete a good answer.
    _replaced = (at: at, old: old);
    return true;
  }

  ({int at, List<Message> old})? _replaced;

  // Each step of the start is guarded: a step that fails must not leave the start screen for ever.
  // (Reviews of similar apps: a spinner with no end after an update is a top reason for one star.)
  // The start waits this long for the saved sign-in. The tests make it short.
  Duration secretsWait = const Duration(seconds: 10);

  Future<void> load() async {
    try {
      await _loadSecrets().timeout(secretsWait);
    } catch (e) {
      // The saved sign-in cannot be read (for example after a restore of the phone): the student signs in again.
      // A read that ends after this must not sign the student in behind the message.
      _secretsTooLate = true;
      credential = null;
      notice = savedSignInLost;
      problems.noteError('The saved sign-in could not be read (${e.runtimeType}).', null);
    }
    try {
      chats = await store.list().timeout(const Duration(seconds: 20));
      if (credential != null) draft = await store.readDraft();
    } catch (e) {
      chats = [];
      error = 'catai could not read your saved chats. They are still on this phone. Close catai and open it again.';
      problems.noteError('The saved chats could not be read (${e.runtimeType}).', null);
    }
    // A start a short time after the last use (Android Back closes the app; the phone can end it in the
    // background) opens the chat that the student was in. A later start is a new chat.
    // The chat that was open when the app left the front. With no note of that (the phone ended the app at
    // once), the newest chat: the first of the list can be an old pinned chat.
    if (credential != null) {
      final open = await store.readOpen();
      if (open != null && DateTime.now().difference(open.at).abs() < reopenWithin) {
        for (final c in chats) {
          if (c.id == open.id) chat = c;
        }
      } else {
        final newest = chats.isEmpty ? null : chats.reduce((a, b) => a.updated.isAfter(b.updated) ? a : b);
        if (newest != null && DateTime.now().difference(newest.updated).abs() < reopenWithin) chat = newest;
        // A later start is a new chat. The text that was not sent is of the chat that was open: it goes to
        // that chat, not to the new chat.
        if (open != null && open.id.isNotEmpty && draft.trim().isNotEmpty && !identical(chat, newest)) {
          for (final c in chats) {
            if (c.id != open.id) continue;
            c.draft = draft;
            draft = '';
            await _save(c, touch: false);
            try {
              await store.saveDraft('');
            } catch (_) {}
          }
        }
      }
    }
    try {
      await problems.load();
      await requests.load();
    } catch (_) {
      // The logs are not needed for a chat.
    }
    loaded = true;
    notifyListeners();
    final chatProblem = error;
    if (credential != null) await refreshModels();
    // The model list came: that must not hide the message about the chats.
    if (chatProblem != null && error == null) {
      error = chatProblem;
      notifyListeners();
    }
  }

  bool _secretsTooLate = false;

  bool _signInStarted = false;

  Future<void> _loadSecrets() async {
    final saved = Credential.decode(await secrets.read('catchat'));
    final savedModel = await secrets.read('model');
    final open = await secrets.read('today_open') == 'yes';
    if (_secretsTooLate) {
      // The read was slow, not broken (a slow phone at a start): the sign-in screen with "could not read your
      // saved sign-in" is on the screen, and the key is there after all. The student is signed in, when they
      // did not sign in or get another message in the time between.
      if (saved == null || credential != null || notice != savedSignInLost || _signInStarted) return;
      credential = saved;
      model = savedModel;
      todayOpen = open;
      notice = null;
      draft = await store.readDraft();
      notifyListeners();
      await refreshModels();
      return;
    }
    credential = saved;
    model = savedModel;
    todayOpen = open;
    final owner = credential?.owner;
    if (owner != null && await secrets.read('owner') == null) await secrets.write('owner', owner);
  }

  static const savedSignInLost = 'catai could not read your saved sign-in. Sign in again. Your chats are still on this phone.';
  static const busyNow = 'CatChat is busy right now. Try again in a minute, or select another model.';
  static const serviceProblem = 'CatChat has a problem right now. It is not your phone. Try again later.';
  static const stoppedOffScreen = 'The answer stopped because catai was not on the screen. Keep catai open while it answers, then try again.';
  static const appProblem = 'catai had a problem. Try again, or report the problem.';

  // The error for the student: what happened, whose side it is on, and one thing to do. The text of the server and
  // of the exception goes to the problem log (Report a Problem), not on the screen.
  String plainError(Object e, {bool leftFront = false}) {
    if (e is ApiError) {
      if (e.message == CatChat.timeoutMessage) return leftFront ? stoppedOffScreen : e.message;
      // Only the kind of the answer goes in the log. The text of the server can repeat the words of the student.
      problems.noteError(e.status == null ? 'CatChat sent an error in its answer.' : 'CatChat answered with HTTP ${e.status}.', model);
      final status = e.status;
      if (status == 429 || status == 503) return busyNow;
      if (status == null || status >= 500) return e.message.startsWith('CatChat error') || status != null ? serviceProblem : e.message;
      return 'CatChat could not answer this (error $status). Try again, or report the problem.';
    }
    if (leftFront) return stoppedOffScreen;
    if (e is SocketException || e is http.ClientException || e is TimeoutException || e is TlsException) return noConnection(e).message;
    problems.noteError('App error: ${e.runtimeType}', model);
    return appProblem;
  }

  // A new key for the same student keeps the chats. The chats of a different student go first.
  Future<void> signIn(Credential c) async {
    // A slow read of the saved sign-in that ends from now on must not sign in the student of before.
    _secretsTooLate = true;
    _signInStarted = true;
    final owner = c.owner;
    if (owner != null) {
      final last = await secrets.read('owner');
      if (last != null && last != owner) {
        await stop();
        chats = [];
        chat = Chat.create();
        await store.clear();
        // The saved reports can have the text of a chat, and the request log has the times of the other student.
        await problems.clear();
        await requests.clear();
        await secrets.delete('model');
        model = null;
      }
      await secrets.write('owner', owner);
    }
    // The text that was not sent: of this student (from the file), or none after another student.
    draft = await store.readDraft();
    credential = c;
    error = null;
    notice = null;
    await secrets.write('catchat', c.encode());
    notifyListeners();
    await refreshModels();
  }

  // Sign out removes the key, the saved model, and the chats, so the next student starts clean.
  Future<void> signOut() async {
    // Wait for the save of the chat that was answering, so it cannot be written after the chats are deleted.
    await stop();
    // The chats leave the app before the first wait: a save from the app going to the background cannot write
    // a chat again after the files are deleted.
    chats = [];
    chat = Chat.create();
    draft = '';
    await _forgetKey();
    await secrets.delete('model');
    await secrets.delete('owner');
    await store.clear();
    await problems.clear();
    await requests.clear();
    models = [];
    model = null;
    error = null;
    notice = null;
    notifyListeners();
  }

  Future<void> _forgetKey() async {
    credential = null;
    // The next sign-in can be another student: the text of the message box is not for them.
    draft = '';
    await secrets.delete('catchat');
  }

  // quiet: a failure shows no error. For the tries that the student did not ask for.
  Future<void> refreshModels({bool quiet = false}) async {
    final c = credential;
    if (c == null) return;
    try {
      models = await api.models(c.key);
      model = pickModel(models, model);
      error = null;
    } on Unauthorized {
      await _forgetKey();
      notice = keyStopped;
    } catch (e) {
      if (!quiet) error = plainError(e);
    }
    notifyListeners();
  }

  Future<void> selectModel(String id) async {
    model = id;
    notifyListeners();
    await secrets.write('model', id);
  }

  void newChat() {
    stop(left: true);
    chat = Chat.create();
    error = null;
    notifyListeners();
    _noteOpen();
  }

  // The open chat is noted at each change, not only when the app leaves the front: the phone can end the app
  // with no warning, and the next start opens this chat with its text.
  void _noteOpen() {
    if (credential == null) return;
    store.saveOpen(chats.contains(chat) ? chat.id : '').catchError((_) {});
  }

  // The name of a chat. An empty name gives the chat its first title again (the start of the first message).
  Future<void> renameChat(Chat c, String name) async {
    final text = name.trim().replaceAll(RegExp(r'\s+'), ' ');
    c.name = text.isEmpty ? null : (text.length > 80 ? text.substring(0, 80) : text);
    notifyListeners();
    if (chats.contains(c)) await _save(c, touch: false);
  }

  Future<void> pinChat(Chat c, bool pinned) async {
    c.pinned = pinned;
    chats.sort(Chat.order);
    notifyListeners();
    if (chats.contains(c)) await _save(c, touch: false);
  }

  // The text of the message box at the last start, and its save.
  String draft = '';
  Future<void> saveDraft(String text) async {
    // Not after Sign Out or a key that stopped: the text must not come back for the next student.
    if (credential == null) return;
    draft = text;
    try {
      await store.saveDraft(text);
    } catch (_) {
      // A draft is not worth an error on the screen.
    }
  }

  // The text in the message box of a chat that the student leaves. It is in the file of the chat, so it is
  // there after the phone ends the app.
  Future<void> setChatDraft(Chat c, String text) async {
    final draft = text.trim().isEmpty ? null : text;
    if (c.draft == draft) return;
    c.draft = draft;
    if (chats.contains(c)) await _save(c, touch: false);
  }

  void openChat(Chat c) {
    stop(left: true);
    chat = c;
    error = null;
    notifyListeners();
    _noteOpen();
  }

  // The chat leaves the list first: _finish saves only a chat that is in the list, so a chat that was
  // answering is not written again after its file is deleted.
  Future<void> deleteChat(Chat c) async {
    chats.remove(c);
    Future<void>? stopped;
    if (identical(c, chat)) {
      stopped = stop();
      chat = Chat.create();
      error = null;
    }
    notifyListeners();
    await stopped;
    await store.delete(c.id);
  }

  // Saves the chat that is open, with the part of the answer that came. The screen calls it when the app
  // goes to the background: the system can end the app there with no warning.
  // touch: false: the chat did not change, so it keeps its date and its place in the list.
  Future<void> saveNow() async {
    if (credential != null) {
      try {
        await store.saveOpen(chats.contains(chat) ? chat.id : '');
      } catch (_) {}
    }
    if (!chats.contains(chat) || chat.messages.isEmpty) return;
    // An answer that still comes is, in the file, an answer that stopped early. If the phone ends the app now,
    // the chat says so at the next start and offers Continue. When the answer ends, the chat is saved again.
    final coming = busy ? _answerMessage : null;
    final before = coming?.cut;
    if (coming != null && coming.text.isNotEmpty) coming.cut ??= 'background';
    final saved = _save(chat, touch: busy);
    coming?.cut = before;
    await saved;
  }

  // At most this number of Continue for one answer.
  static const maxContinues = 3;
  final _continued = <Message, int>{};

  Message? get _lastAnswer => chat.messages.isNotEmpty && chat.messages.last.role == 'assistant' ? chat.messages.last : null;

  // The last answer stopped early, and the app can ask the model to go on.
  bool get canContinue {
    final a = _lastAnswer;
    return !busy &&
        credential != null &&
        model != null &&
        a != null &&
        a.cut != null &&
        a.plan == null &&
        // Not for an answer that used a lookup (demo mode): the request to go on has no tool results, and the
        // model would invent the data.
        a.lookups.isEmpty &&
        a.text.trim().length >= 40 &&
        (_continued[a] ?? 0) < maxContinues;
  }

  // Asks the model to go on with the last answer, and joins the new text to the part that is there.
  // The part that is there stays when the new request fails.
  // Continue was asked and no new text is on the screen yet. The model repeats the end of the old text first,
  // which the app does not show: without a sign, the screen showed only the Stop button for 15 to 20 seconds.
  bool continuing = false;

  bool continueAnswer() {
    final answer = _lastAnswer;
    final c = credential;
    final m = model;
    if (!canContinue || answer == null || c == null || m == null) return false;
    final base = answer.text;
    final messages = <Map<String, dynamic>>[
      {'role': 'system', 'content': demo ? demoSystemPrompt : systemPrompt(DateTime.now())},
      for (final old in chat.messages) old.toJson(),
      {'role': 'user', 'content': continueRequest(base)},
    ];
    _continued[answer] = (_continued[answer] ?? 0) + 1;
    continuing = true;
    error = null;
    _question = null;
    _failed = null;
    _replaced = null;
    _answerMessage = answer;
    _asked = Stopwatch()..start();
    _firstTextMs = null;
    _traces.clear();
    _leftFront = false;
    busy = true;
    notifyListeners();
    final trace = RequestTrace(m);
    _traces.add(trace);
    var more = '';
    _answer = api
        .chat(key: c.key, model: m, messages: messages, trace: trace)
        .listen(
          (event) {
            if (event is! TextEvent) return;
            more += event.text;
            answer.text = joinContinuation(base, more);
            if (answer.text != base) continuing = false;
            _firstTextMs ??= _asked?.elapsedMilliseconds;
            if (_cameBack) _leftFront = false;
            _textCame();
          },
          onError: (Object e) {
            if (more.isNotEmpty) answer.text = joinContinuation(base, more, done: true);
            _finish(e);
          },
          onDone: () {
            if (more.isNotEmpty) answer.text = joinContinuation(base, more, done: true);
            _finish(null);
          },
          cancelOnError: true,
        );
    return true;
  }

  Future<void> _save(Chat c, {bool touch = true}) async {
    try {
      await store.save(c, touch: touch);
    } catch (_) {
      // A full disk must not stop the chat.
    }
  }

  // False: the question was not sent, and the message box keeps its text.
  // spoken: the question comes from the voice conversation, and the answer is read aloud.
  bool send(String text, {bool spoken = false}) {
    final c = credential;
    final m = model;
    text = text.trim();
    if (busy || c == null || text.isEmpty) return false;
    if (m == null) {
      error = 'CatChat has no model list yet. Check your network connection, then try again.';
      notifyListeners();
      refreshModels();
      return false;
    }
    error = null;
    final messages = <Map<String, dynamic>>[
      {'role': 'system', 'content': '${demo ? demoSystemPrompt : systemPrompt(DateTime.now())}${spoken ? spokenNote : ''}'},
      for (final old in chat.messages) old.toJson(),
      {'role': 'user', 'content': text},
    ];
    _replaced = null;
    final question = Message('user', text);
    chat.draft = null;
    chat.messages.add(question);
    _question = question;
    _failed = null;
    final answer = Message('assistant', '', model: m);
    chat.messages.add(answer);
    // A new chat is the first of the list, after the pinned chats.
    if (!chats.contains(chat)) {
      chats.insert(0, chat);
      chats.sort(Chat.order);
      _noteOpen();
    }
    _answerMessage = answer;
    _asked = Stopwatch()..start();
    _firstTextMs = null;
    _traces.clear();
    _leftFront = false;
    busy = true;
    notifyListeners();
    // The question is on the phone at once: if the app ends during the answer, the chat is still there.
    _save(chat);
    _ask(c.key, m, messages, answer, 1);
    return true;
  }

  // One request to CatChat. In demo mode the model can answer with tool calls:
  // then the app runs the mock tools, adds the results to the messages, and asks again.
  void _ask(String key, String model, List<Map<String, dynamic>> messages, Message answer, int round) {
    final tools = demoTools;
    final start = answer.text.length;
    var calls = <ToolCall>[];
    final trace = RequestTrace(model);
    _traces.add(trace);
    _answer = api
        .chat(key: key, model: model, messages: messages, tools: tools == null ? null : DemoTools.specs, trace: trace)
        .listen(
          (event) {
            switch (event) {
              case TextEvent(:final text):
                // No empty lines at the start of an answer.
                final joined = answer.text + text;
                answer.text = joined.trim().isEmpty ? '' : (answer.text.trim().isEmpty ? joined.trimLeft() : joined);
                if (answer.text.isNotEmpty) _firstTextMs ??= _asked?.elapsedMilliseconds;
                if (_cameBack) _leftFront = false;
                _textCame();
              case ToolCallsEvent(calls: final asked):
                calls = asked;
            }
          },
          onError: (Object e) => _finish(e),
          onDone: () async {
            if (calls.isEmpty || tools == null) return _finish(null);
            if (round >= maxToolRounds) return _finish(ApiError('CatChat asked for data too many times. Try the question again.'));
            final said = answer.text.substring(start);
            messages.add({
              'role': 'assistant',
              'content': said.isEmpty ? null : said,
              'tool_calls': [for (final call in calls) call.toJson()],
            });
            for (final call in calls) {
              final ToolResult result;
              if (call.name == DemoTools.planTool) {
                // The plan card: the model gets the result only after the student's tap.
                final plan = await tools.buildPlan(call.args);
                if (!identical(_answerMessage, answer)) return;
                var send = false;
                if (plan['status'] == 'pending') {
                  answer.plan = plan;
                  final waiting = _planAnswer = Completer<bool>();
                  notifyListeners();
                  send = await waiting.future;
                }
                result = tools.planResult(plan, sent: send);
              } else {
                result = await tools.run(call.name, call.args);
              }
              // Stop, a new chat, or sign-out came while the tool ran.
              if (!identical(_answerMessage, answer)) return;
              answer.lookups.add(result.label);
              messages.add({'role': 'tool', 'tool_call_id': call.id, 'content': result.text});
              notifyListeners();
            }
            // Text that the model wrote before the tool call stays, on its own lines.
            if (answer.text.trim().isNotEmpty && !answer.text.endsWith('\n')) answer.text += '\n\n';
            _ask(key, model, messages, answer, round + 1);
          },
          cancelOnError: true,
        );
  }

  // Stop closes the connection. The part of the answer that came stays.
  // [left]: not the Stop button. The student went to another chat while the answer came, so the answer in the
  // chat that they left is marked as stopped early.
  Future<void> stop({bool left = false}) async {
    if (!busy) return;
    _answer?.cancel();
    await _finish(null, stopped: true, left: left);
  }

  // New text of the answer: the screen is told at once, and then at most each 60 ms. A model sends up to 100
  // pieces of text in a second, and each one made the whole chat screen build again (heat, battery, slow scroll).
  static const textEvery = Duration(milliseconds: 60);
  Timer? _textTimer;
  bool _textWaits = false;
  void _textCame() {
    if (_textTimer != null) {
      _textWaits = true;
      return;
    }
    notifyListeners();
    _textTimer = Timer(textEvery, () {
      _textTimer = null;
      if (_textWaits) {
        _textWaits = false;
        _textCame();
      }
    });
  }

  Future<void> _finish(Object? e, {bool stopped = false, bool left = false}) async {
    _textTimer?.cancel();
    _textTimer = null;
    _textWaits = false;
    continuing = false;
    final answer = _answerMessage;
    final finished = chat;
    _logRequest(e, stopped: stopped, empty: answer != null && answer.text.isEmpty && answer.plan == null);
    // An answer with text that did not reach its end: the reason goes in the chat, and the screen offers Continue.
    if (answer != null && answer.text.isNotEmpty) {
      final last = _traces.isEmpty ? null : _traces.last;
      if (stopped) {
        answer.cut = left ? 'left' : null;
      } else if (e != null) {
        answer.cut = last?.timedOut == true ? 'timeout' : (_leftFront ? 'background' : 'error');
      } else {
        // A stream that closed with no end mark is an answer that stopped early, also with no error.
        answer.cut = last?.finishReason == 'length' ? 'length' : (last != null && !last.ended ? 'error' : null);
      }
    }
    _answer = null;
    _answerMessage = null;
    busy = false;
    // A plan card that waits: Stop, a new chat, or an error is "Not sent".
    if (answer?.plan?['status'] == 'pending') answer!.plan!['status'] = 'declined';
    answerPlan(false);
    final question = _question;
    _question = null;
    var failed = false;
    if (answer != null && answer.text.isEmpty && answer.plan == null) {
      finished.messages.remove(answer);
      if (e == null && !stopped) {
        error = 'CatChat gave an empty answer. Try again.';
        failed = true;
      }
    }
    // Regenerate or Edit with no new answer: the old question and answer come back.
    final replaced = _replaced;
    _replaced = null;
    var restored = false;
    if (replaced != null && (answer == null || (answer.text.isEmpty && answer.plan == null)) && replaced.at <= finished.messages.length) {
      finished.messages
        ..removeRange(replaced.at, finished.messages.length)
        ..addAll(replaced.old);
      restored = true;
    }
    if (e is Unauthorized) {
      // The changes in the app come before the first wait, so the screen never shows a state in between.
      final forgot = _forgetKey();
      notice = keyStopped;
      // The question got no answer: it goes back to the message box, and it is there after the new sign-in.
      // In the chat it was a question with no answer and no Try Again. Another student does not get it: a
      // sign-in of another student deletes the file.
      final back = question != null && !restored && finished.messages.isNotEmpty && identical(finished.messages.last, question);
      var empty = false;
      if (back) {
        finished.messages.removeLast();
        draft = question.text;
        empty = finished.messages.isEmpty && chats.remove(finished);
      }
      await forgot;
      if (back) {
        try {
          await store.saveDraft(draft);
          if (empty) await store.delete(finished.id);
        } catch (_) {}
      }
    } else if (e is ApiError && _contextError.hasMatch(e.message)) {
      // The same question again gives the same error: no Try Again.
      error = chatTooLong;
    } else if (e != null) {
      error = plainError(e, leftFront: _leftFront);
      failed = true;
    }
    // After a restore the question that failed is not in the chat: Try Again has nothing to send.
    _failed = failed && !restored ? question : null;
    notifyListeners();
    // Not a chat that was deleted, and not after Sign Out.
    if (chats.contains(finished)) await _save(finished);
    chats.sort(Chat.order);
    notifyListeners();
    // The app started with no network: the answer shows that CatChat is there now, so get the model list.
    if (e == null && !stopped) refreshModelsIfMissing();
  }

  // One line in the request log for the question that ends now.
  void _logRequest(Object? e, {required bool stopped, required bool empty}) {
    final asked = _asked;
    if (asked == null || _traces.isEmpty) return;
    _asked = null;
    final last = _traces.last;
    final first = _firstTextMs;
    final String result;
    if (stopped) {
      result = RequestResult.stopped;
    } else if (last.timedOut) {
      result = RequestResult.timedOut;
    } else if (e != null || empty) {
      result = RequestResult.failed;
    } else {
      result = first != null && first > RequestResult.slowAfter.inMilliseconds ? RequestResult.slow : RequestResult.answered;
    }
    final String? error;
    if (e == null) {
      error = empty && !stopped ? 'empty answer' : null;
    } else if (e is ApiError) {
      // The kind of the error only: the text of the server can repeat the words of the student.
      error = e.status != null ? 'HTTP ${e.status}' : (e.message == CatChat.timeoutMessage ? 'no answer in time' : 'error in the answer');
    } else if (e is Unauthorized) {
      error = 'the key was not accepted';
    } else {
      error = _leftFront ? 'the app left the screen' : 'no connection (${e.runtimeType})';
    }
    requests.add({
      'time': stamp(DateTime.now()),
      'model': last.model,
      'result': result,
      'total_ms': asked.elapsedMilliseconds,
      'first_text_ms': ?first,
      'headers_ms': ?_traces.first.headersMs,
      'status': ?last.status,
      'rounds': _traces.length,
      'call': ?last.callId,
      'error': ?error,
      if (_leftFront) 'background': true,
    });
  }

  // After a start with no network the app has no model list (the saved model still works for the chat).
  void refreshModelsIfMissing() {
    if (models.isEmpty && credential != null) refreshModels(quiet: true);
  }
}
