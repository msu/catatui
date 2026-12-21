// Diagnostics: why a chat does not answer. A list of the last chat requests (times and results, no message text),
// and a connection check from the phone outward: online, CatChat reachable, CatChat running, signed in, the model
// answers. See src/md/features/mobile.md, "Diagnostics".

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'api.dart';
import 'app_state.dart';
import 'config.dart';
import 'feedback.dart';

// The last chat requests. Each one: time, model, result, and times. No text of the student, and no key.
class RequestLog {
  RequestLog([this.file]);
  final File? file;
  static const max = 50;

  // The newest is last.
  var entries = <Map<String, dynamic>>[];

  Future<void> load() async {
    final f = file;
    if (f == null || !await f.exists()) return;
    try {
      entries = [for (final e in jsonDecode(await f.readAsString()) as List<dynamic>) (e as Map<String, dynamic>)];
    } catch (_) {
      // A file that cannot be read: start again.
    }
  }

  Future<void> add(Map<String, dynamic> entry) async {
    entries.add(entry);
    if (entries.length > max) entries.removeRange(0, entries.length - max);
    try {
      await file?.parent.create(recursive: true);
      await file?.writeAsString(jsonEncode(entries));
    } catch (_) {
      // A full disk must not stop the chat.
    }
  }

  Future<void> clear() async {
    entries = [];
    try {
      final f = file;
      if (f != null && await f.exists()) await f.delete();
    } catch (_) {}
  }
}

// The results of one chat request, for the list.
abstract final class RequestResult {
  static const answered = 'Answered';
  static const slow = 'Slow';
  static const stopped = 'Stopped';
  static const failed = 'Failed';
  static const timedOut = 'Timed out';
  // The first text came after this time: the answer is "Slow", but it is an answer.
  static const slowAfter = Duration(seconds: 30);
}

// "4.2 s", "1 min 5 s".
String seconds(num? ms) {
  if (ms == null) return 'no time';
  if (ms < 9950) return '${(ms / 1000).toStringAsFixed(1)} s';
  final s = (ms / 1000).round();
  return s < 60 ? '$s s' : '${s ~/ 60} min ${s % 60} s';
}

// One line for a request in a report.
String requestLine(Map<String, dynamic> e) => [
  '${e['time']} [${e['model']}] ${e['result']}',
  'total ${seconds(e['total_ms'] as num?)}',
  if (e['first_text_ms'] != null) 'first text ${seconds(e['first_text_ms'] as num)}',
  if (e['status'] != null) 'HTTP ${e['status']}',
  if (e['rounds'] != null && e['rounds'] != 1) '${e['rounds']} requests',
  if (e['background'] == true) 'the app left the front',
  if (e['error'] != null) '${e['error']}',
  if (e['call'] != null) 'call ${e['call']}',
].join(' · ');

enum CheckState { waiting, running, ok, warn, fail, skipped }

// One row of the connection check.
class Check {
  Check(this.title);
  final String title;
  CheckState state = CheckState.waiting;
  // One plain sentence: what the app found, and what the student can do.
  String text = 'It did not run yet.';
  // The technical part: host, times, HTTP status.
  String detail = '';

  void set(CheckState s, String sentence, [String more = '']) {
    state = s;
    text = sentence;
    detail = more;
  }
}

typedef HostLookup = Future<List<InternetAddress>> Function(String host);

// True when the phone has a network address (Wi-Fi or mobile data), with or without a working name lookup.
Future<bool> phoneHasNetwork() async {
  try {
    return (await NetworkInterface.list()).isNotEmpty;
  } catch (_) {
    return false;
  }
}

class Diagnostics extends ChangeNotifier {
  Diagnostics(this.app, {HostLookup? lookup, Future<bool> Function()? hasNetwork, DateTime Function()? now})
    : _lookup = lookup ?? defaultLookup,
      _hasNetwork = hasNetwork ?? defaultHasNetwork,
      _now = now ?? DateTime.now;
  // The lookups of a Diagnostics that gets none. A screen test sets fake ones: a real name lookup in a test takes
  // real time, depends on the network of the computer, and left a timer behind in some runs.
  @visibleForTesting
  static HostLookup defaultLookup = InternetAddress.lookup;
  @visibleForTesting
  static Future<bool> Function() defaultHasNetwork = phoneHasNetwork;

  final AppState app;
  final HostLookup _lookup;
  final Future<bool> Function() _hasNetwork;
  final DateTime Function() _now;

  static const useNetwork = 'Connect to MSU-Secure Wi-Fi or the MSU VPN, then check again.';
  // A model test waits this long for the first text, and the next test of the same model waits this long.
  static const modelWait = Duration(seconds: 60);
  static const modelCoolDown = Duration(seconds: 60);
  static const modelOk = Duration(seconds: 10);
  // The fixed text of a model test. It is never the text of the student.
  static const testPrompt = 'Say OK';

  final online = Check('Your phone is online');
  final reach = Check('Your phone can reach CatChat');
  final service = Check('CatChat is running');
  final signedIn = Check('You are signed in');
  final modelAnswers = Check('The model answers');
  List<Check> get checks => [online, reach, service, signedIn];

  bool running = false;
  bool testing = false;
  DateTime? checkedAt;
  final _tested = <String, DateTime>{};
  bool _disposed = false;

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    // A model test that runs: close its connection, so the model stops its work.
    _test?.cancel();
    if (_testDone?.isCompleted == false) _testDone!.complete();
    _coolTimer?.cancel();
    super.dispose();
  }

  // The four checks that make no model work. They run when the screen opens.
  Future<void> run() async {
    if (running) return;
    running = true;
    for (final c in checks) {
      c.set(CheckState.waiting, 'Waiting...');
    }
    _changed();
    await _run();
    checkedAt = _now();
    running = false;
    _changed();
  }

  void _skipFrom(int index) {
    for (final c in checks.skip(index)) {
      c.set(CheckState.skipped, 'Not checked, because the step before it failed.');
    }
  }

  Future<void> _run() async {
    final host = Uri.parse(catchatApi).host;

    online.set(CheckState.running, 'Checking...');
    _changed();
    try {
      await _lookup('montana.edu').timeout(const Duration(seconds: 6));
      online.set(CheckState.ok, 'Your phone is online.', 'The name montana.edu was found.');
    } catch (e) {
      // A phone with a network that finds no name at all is not offline: the name lookup (DNS) of the network fails.
      if (await _hasNetwork()) {
        online.set(
          CheckState.fail,
          'Your phone has a network, but the network does not find web addresses. Turn Wi-Fi off and on, or use another network, then check again.',
          'The phone has a network address, but the name montana.edu was not found (DNS): $e',
        );
      } else {
        online.set(
          CheckState.fail,
          'Your phone is offline. Turn on Wi-Fi or mobile data, then check again.',
          'The phone has no network address. The name montana.edu was not found: $e',
        );
      }
      return _skipFrom(1);
    }

    reach.set(CheckState.running, 'Checking...');
    _changed();
    final clock = Stopwatch()..start();
    try {
      await _lookup(host).timeout(const Duration(seconds: 6));
    } catch (e) {
      reach.set(CheckState.fail, 'Your phone cannot find CatChat from this network. $useNetwork', 'The name $host was not found: $e');
      return _skipFrom(2);
    }
    final int status;
    try {
      final res = await app.client.get(Uri.parse('$catchatApi/health/liveliness')).timeout(const Duration(seconds: 12));
      status = res.statusCode;
    } catch (e) {
      reach.set(
        CheckState.fail,
        'Your phone cannot reach CatChat from this network. $useNetwork',
        '$host was found, but it did not answer in ${seconds(clock.elapsedMilliseconds)}: $e',
      );
      return _skipFrom(2);
    }
    final ms = clock.elapsedMilliseconds;
    reach.set(
      ms > 2000 ? CheckState.warn : CheckState.ok,
      ms > 2000 ? 'The connection to CatChat is slow, but it works.' : 'Your phone can reach CatChat.',
      '$host answered in ${seconds(ms)}.',
    );
    if (status >= 500) {
      service.set(CheckState.fail, 'CatChat has a problem right now. Try again later.', 'GET /health/liveliness gave HTTP $status.');
      return _skipFrom(3);
    }
    // A 404 or a 401 is an answer of the service too: this address may be closed at MSU.
    service.set(CheckState.ok, 'CatChat is running.', 'GET /health/liveliness gave HTTP $status.');

    signedIn.set(CheckState.running, 'Checking...');
    _changed();
    final key = app.credential;
    if (key == null) return signedIn.set(CheckState.fail, 'You are not signed in. Sign in, then check again.');
    try {
      final watch = Stopwatch()..start();
      final res = await app.client
          .get(Uri.parse('$catchatApi/v1/models'), headers: {'Authorization': 'Bearer ${key.key}'})
          .timeout(const Duration(seconds: 15));
      final detail = 'GET /v1/models gave HTTP ${res.statusCode} in ${seconds(watch.elapsedMilliseconds)}. The key expires ${key.expiresIn}.';
      if (res.statusCode == 401) {
        signedIn.set(CheckState.fail, 'CatChat does not accept your key any more. Sign out, then sign in again.', detail);
      } else if (res.statusCode != 200) {
        signedIn.set(CheckState.warn, 'CatChat gave no model list. Try again later.', detail);
      } else if (key.daysLeft <= 3) {
        signedIn.set(CheckState.warn, 'You are signed in, but your key expires ${key.expiresIn}. Get a new key on the chat screen.', detail);
      } else {
        signedIn.set(CheckState.ok, 'You are signed in.', detail);
      }
    } catch (e) {
      signedIn.set(CheckState.warn, 'CatChat did not answer the sign-in check. Try again.', '$e');
    }
  }

  // When the model can be tested again. Null: now.
  Duration? get coolDown {
    final last = _tested[app.model];
    if (last == null) return null;
    final left = modelCoolDown - _now().difference(last);
    return left > Duration.zero ? left : null;
  }

  bool get canTestModel => !testing && !app.busy && app.credential != null && app.model != null && coolDown == null;

  // Asks the model for one short answer, and measures the time to the first text. Only on a tap: it is work for
  // the model, and the models are shared.
  Future<void> testModel() async {
    final key = app.credential;
    final model = app.model;
    if (!canTestModel || key == null || model == null) return;
    testing = true;
    _tested[model] = _now();
    final name = modelName(model);
    modelAnswers.set(CheckState.running, 'Asking $name...');
    _changed();
    final trace = RequestTrace(model);
    final done = Completer<void>();
    late final StreamSubscription<ChatEvent> answer;
    final giveUp = Timer(modelWait, () {
      if (done.isCompleted) return;
      answer.cancel();
      modelAnswers.set(
        CheckState.fail,
        '$name did not answer in ${seconds(modelWait.inMilliseconds)}. Select another model, or try later.',
        _traceDetail(trace),
      );
      done.complete();
    });
    answer = app.api
        .chat(
          key: key.key,
          model: model,
          messages: [
            {'role': 'user', 'content': testPrompt},
          ],
          trace: trace,
        )
        .listen(
          (event) {
            if (event is! TextEvent || done.isCompleted) return;
            // The first text is the answer of the test: close the connection, so the model stops.
            answer.cancel();
            final ms = trace.firstTextMs ?? trace.elapsedMs;
            if (ms > modelOk.inMilliseconds) {
              modelAnswers.set(
                CheckState.warn,
                '$name is slow right now: the first words came after ${seconds(ms)}. It works. Wait, or select another model.',
                _traceDetail(trace),
              );
            } else {
              modelAnswers.set(CheckState.ok, '$name answers: the first words came after ${seconds(ms)}.', _traceDetail(trace));
            }
            done.complete();
          },
          onError: (Object e) {
            if (done.isCompleted) return;
            final text = e is Unauthorized
                ? 'CatChat does not accept your key any more. Sign out, then sign in again.'
                : '$name gave an error. Select another model, or try later.';
            // The kind of the error only: the text of the server can have the name of the key in it, and this
            // detail goes into the report.
            modelAnswers.set(
              CheckState.fail,
              text,
              '${e is ApiError ? 'CatChat answered with an error${e.status == null ? '' : ' (HTTP ${e.status})'}.' : e.runtimeType}\n${_traceDetail(trace)}',
            );
            done.complete();
          },
          onDone: () {
            if (done.isCompleted) return;
            modelAnswers.set(CheckState.warn, '$name gave an empty answer. Try again.', _traceDetail(trace));
            done.complete();
          },
          cancelOnError: true,
        );
    _test = answer;
    _testDone = done;
    await done.future;
    giveUp.cancel();
    _test = null;
    _testDone = null;
    testing = false;
    // The button says "Wait N s": show it as ready again when the wait is over.
    _coolTimer?.cancel();
    _coolTimer = Timer(modelCoolDown + const Duration(seconds: 1), _changed);
    _changed();
  }

  StreamSubscription<ChatEvent>? _test;
  Completer<void>? _testDone;
  Timer? _coolTimer;

  static String _traceDetail(RequestTrace t) => [
    'Model ${t.model}.',
    if (t.status != null) 'HTTP ${t.status} after ${seconds(t.headersMs)}.',
    if (t.status == null) 'No answer of the server after ${seconds(t.elapsedMs)}.',
    if (t.firstTextMs != null) 'First text after ${seconds(t.firstTextMs)}.',
    if (t.callId != null) 'Call ${t.callId}.',
  ].join(' ');

  // The one sentence at the top: the first step that failed, else the first warning.
  (CheckState, String) get verdict {
    final all = [...checks, modelAnswers];
    for (final wanted in [CheckState.fail, CheckState.warn]) {
      for (final c in all) {
        if (c.state == wanted) return (wanted, c.text);
      }
    }
    if (checkedAt == null) return (CheckState.waiting, running ? 'Checking...' : 'Not checked yet.');
    return (CheckState.ok, modelAnswers.state == CheckState.ok ? 'CatChat is working.' : 'Your phone can reach CatChat, and you are signed in.');
  }

  static const _mark = {
    CheckState.ok: 'OK',
    CheckState.warn: 'WARNING',
    CheckState.fail: 'FAILED',
    CheckState.skipped: 'not checked',
    CheckState.waiting: 'not checked',
    CheckState.running: 'checking',
  };

  // The text of Copy Report. It has no key, no name, and no message text.
  String report() => [
    'catai diagnostics',
    'Time: ${stamp(_now())}',
    'App: $appVersion',
    'Phone: ${phoneDetails()}',
    'Model: ${app.model ?? 'no model'}',
    'Result: ${verdict.$2}',
    '',
    'Connection check${checkedAt == null ? ' (not run)' : ' at ${stamp(checkedAt!)}'}:',
    for (final c in [...checks, modelAnswers]) '- ${c.title}: ${_mark[c.state]}. ${c.text}${c.detail.isEmpty ? '' : ' [${c.detail}]'}',
    '',
    'Recent chats (newest first):',
    if (app.requests.entries.isEmpty) 'none',
    for (final e in app.requests.entries.reversed.take(20)) requestLine(e),
  ].join('\n');
}
