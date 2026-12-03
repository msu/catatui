// The state of the app: the sign-in, the models, the chats, and the answer that comes.

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:http/http.dart' as http;

import 'api.dart';
import 'auth.dart';
import 'chats.dart';
import 'config.dart';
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
    'The date is ${now.toIso8601String().substring(0, 10)}.';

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
  List<Chat> chats = [];
  Chat chat = Chat.create();
  bool busy = false;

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
    if (busy) _leftFront = true;
  }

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
    chat.messages.removeRange(chat.messages.indexOf(question), chat.messages.length);
    return send(asked);
  }

  Future<void> load() async {
    credential = Credential.decode(await secrets.read('catchat'));
    model = await secrets.read('model');
    final owner = credential?.owner;
    if (owner != null && await secrets.read('owner') == null) await secrets.write('owner', owner);
    chats = await store.list();
    await problems.load();
    await requests.load();
    loaded = true;
    notifyListeners();
    if (credential != null) await refreshModels();
  }

  // A new key for the same student keeps the chats. The chats of a different student go first.
  Future<void> signIn(Credential c) async {
    final owner = c.owner;
    if (owner != null) {
      final last = await secrets.read('owner');
      if (last != null && last != owner) {
        await stop();
        await store.clear();
        chats = [];
        chat = Chat.create();
      }
      await secrets.write('owner', owner);
    }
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
    await _forgetKey();
    await secrets.delete('model');
    await secrets.delete('owner');
    await store.clear();
    await problems.clear();
    await requests.clear();
    chats = [];
    chat = Chat.create();
    models = [];
    model = null;
    error = null;
    notice = null;
    notifyListeners();
  }

  Future<void> _forgetKey() async {
    credential = null;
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
      if (!quiet) error = e is ApiError ? e.message : noConnection(e).message;
    }
    notifyListeners();
  }

  Future<void> selectModel(String id) async {
    model = id;
    notifyListeners();
    await secrets.write('model', id);
  }

  void newChat() {
    stop();
    chat = Chat.create();
    error = null;
    notifyListeners();
  }

  void openChat(Chat c) {
    stop();
    chat = c;
    error = null;
    notifyListeners();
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
  Future<void> saveNow() async {
    if (chats.contains(chat) && chat.messages.isNotEmpty) await _save(chat);
  }

  Future<void> _save(Chat c) async {
    try {
      await store.save(c);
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
    final question = Message('user', text);
    chat.messages.add(question);
    _question = question;
    _failed = null;
    final answer = Message('assistant', '');
    chat.messages.add(answer);
    if (!chats.contains(chat)) chats.insert(0, chat);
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
                notifyListeners();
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
  Future<void> stop() async {
    if (!busy) return;
    _answer?.cancel();
    await _finish(null, stopped: true);
  }

  Future<void> _finish(Object? e, {bool stopped = false}) async {
    final answer = _answerMessage;
    final finished = chat;
    _logRequest(e, stopped: stopped, empty: answer != null && answer.text.isEmpty && answer.plan == null);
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
    if (e is Unauthorized) {
      await _forgetKey();
      notice = keyStopped;
    } else if (e is ApiError && _contextError.hasMatch(e.message)) {
      // The same question again gives the same error: no Try Again.
      error = chatTooLong;
    } else if (e != null) {
      error = e is ApiError ? e.message : noConnection(e).message;
      failed = true;
    }
    _failed = failed ? question : null;
    notifyListeners();
    // Not a chat that was deleted, and not after Sign Out.
    if (chats.contains(finished)) await _save(finished);
    chats.sort((a, b) => b.updated.compareTo(a.updated));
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
      error = e.message;
    } else {
      error = e is Unauthorized ? 'the key was not accepted' : noConnection(e).message;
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
