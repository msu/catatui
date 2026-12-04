// Defects that a review of the code found on 2026-12-02, each with a test so that it stays fixed.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chats.dart';
import 'package:catai/copy_text.dart';
import 'package:catai/diagnostics.dart';
import 'package:catai/feedback.dart';
import 'package:catai/markdown.dart';
import 'package:catai/voice.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'app_state_test.dart' show MemorySecrets;
import 'voice_test.dart' show FakeVoice;

void main() {
  // No wait before a spoken question goes: the tests of the wait set it.
  setUp(() => VoiceTalk.pause = Duration.zero);

  late Directory dir;
  late int chatStatus;
  late Stream<List<int>> Function() chatBody;

  Stream<List<int>> answer(String text) => Stream.value(
    utf8.encode(
      'data: ${jsonEncode({
        'choices': [
          {
            'delta': {'content': text},
          },
        ],
      })}\ndata: [DONE]\n',
    ),
  );

  setUp(() {
    dir = Directory.systemTemp.createTempSync('catai-review');
    chatStatus = 200;
    chatBody = () => answer('Hello');
  });
  tearDown(() => dir.deleteSync(recursive: true));

  AppState newApp({Voice Function()? newVoice}) => AppState(
    secrets: MemorySecrets(),
    store: ChatStore(Directory('${dir.path}/chats')),
    problems: ProblemLog(File('${dir.path}/problems.json')),
    requests: RequestLog(File('${dir.path}/requests.json')),
    demo: false,
    newVoice: newVoice,
    client: MockClient.streaming((req, body) async {
      if (req.url.path == '/v1/models') {
        return http.StreamedResponse(Stream.value(utf8.encode('{"data":[{"id":"Qwen3.8-27B"}]}')), 200);
      }
      await body.drain<void>();
      return http.StreamedResponse(chatBody(), chatStatus);
    }),
  );

  Credential key(String name) => Credential(key: 'sk-$name', expires: DateTime.now().add(const Duration(days: 100)), user: name);

  Future<void> idle(AppState app) async {
    for (var i = 0; i < 300 && app.busy; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    await Future<void>.delayed(const Duration(milliseconds: 30));
  }

  test('a different student gets no saved report, no request log and no model of the student before', () async {
    final app = newApp();
    await app.load();
    await app.signIn(key('n12a345_catai-mobile'));
    app.send('A private question of the first student');
    await idle(app);
    await app.problems.add(problemReport(app: app, note: 'It broke', phone: 'x', withChat: true));
    expect(app.problems.reports.single['text'], contains('A private question'));
    expect(app.requests.entries, hasLength(1));

    await app.signIn(key('z98y765_catai-mobile'));
    expect(app.chats, isEmpty);
    expect(app.problems.reports, isEmpty);
    expect(app.problems.errors, isEmpty);
    expect(app.requests.entries, isEmpty);
    expect(File('${dir.path}/problems.json').existsSync(), isFalse);
    expect(File('${dir.path}/requests.json').existsSync(), isFalse);
  });

  test('Regenerate with CatChat down keeps the old answer, in the chat and in its file', () async {
    final app = newApp();
    await app.load();
    await app.signIn(key('n12a345_catai-mobile'));
    app.send('Hi');
    await idle(app);
    expect(app.chat.messages.map((m) => m.text), ['Hi', 'Hello']);

    chatStatus = 500;
    chatBody = () => Stream.value(utf8.encode('{"error":{"message":"down"}}'));
    expect(app.askAgain(), isTrue);
    await idle(app);
    expect(app.error, AppState.serviceProblem);
    expect(app.chat.messages.map((m) => m.text), ['Hi', 'Hello']);
    expect((await ChatStore(Directory('${dir.path}/chats')).list()).single.messages.map((m) => m.text), ['Hi', 'Hello']);
    // The question that failed is not in the chat, so there is no Try Again for it; Regenerate is there again.
    expect(app.canRetry, isFalse);
    expect(app.canAskAgain, isTrue);

    // Edit with new text, then Stop before the first word: the old question and answer are back.
    final open = StreamController<List<int>>();
    chatStatus = 200;
    chatBody = () => open.stream;
    expect(app.askAgain('A new question'), isTrue);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    await app.stop();
    expect(app.chat.messages.map((m) => m.text), ['Hi', 'Hello']);

    // With a new answer the old one goes, as before.
    chatBody = () => answer('Better');
    expect(app.askAgain(), isTrue);
    await idle(app);
    expect(app.chat.messages.map((m) => m.text), ['Hi', 'Better']);
  });

  test('a chat that did not change keeps its date when the app goes to the background', () async {
    final app = newApp();
    await app.load();
    await app.signIn(key('n12a345_catai-mobile'));
    app.send('Hi');
    await idle(app);
    final before = app.chat.updated;
    await Future<void>.delayed(const Duration(milliseconds: 20));
    await app.saveNow();
    expect(app.chat.updated, before);
  });

  test('the voice conversation does not listen or send after its sheet is closed', () async {
    final voice = FakeVoice();
    final app = newApp(newVoice: () => voice);
    await app.load();
    await app.signIn(key('n12a345_catai-mobile'));
    final talk = VoiceTalk(app, voice);
    await talk.start();
    voice.hear!('Hello', true);
    for (var i = 0; i < 200 && talk.state != VoiceState.speaking; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(talk.state, VoiceState.speaking);
    final listens = voice.listens;
    // A tap on the big button, and End before the voice has stopped.
    final tapped = talk.tap();
    talk.dispose();
    await tapped;
    expect(voice.listens, listens);
    await talk.listen();
    expect(voice.listens, listens);
  });

  test('a model test stops when the Diagnostics screen closes', () async {
    final app = newApp();
    await app.load();
    await app.signIn(key('n12a345_catai-mobile'));
    final open = StreamController<List<int>>();
    chatBody = () => open.stream;
    final d = Diagnostics(app, lookup: (_) async => [InternetAddress.loopbackIPv4]);
    final test = d.testModel();
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(open.hasListener, isTrue);
    d.dispose();
    await test.timeout(const Duration(seconds: 2));
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(open.hasListener, isFalse);
  });

  test('seconds does not round to "60 s" or "1 min 60 s"', () {
    expect(seconds(9940), '9.9 s');
    expect(seconds(9960), '10 s');
    expect(seconds(59400), '59 s');
    expect(seconds(59960), '1 min 0 s');
    expect(seconds(119600), '2 min 0 s');
  });

  test('fixMath: the end mark of a formula that started in a line is not a new formula', () {
    const text = 'The energy is \$\$\nE = mc^2\n\$\$\nand the force is\n\$\$F = ma\$\$';
    expect(fixMath(text), 'The energy is \$\$\nE = mc^2\n\$\$\nand the force is\n\n\$\$F = ma\$\$');
  });

  test('Copy answer does not change code: empty lines and spaces at the end of a line stay', () {
    const code = 'a = 1  \n\n\nb = """two  \n\n\nlines"""';
    expect(toPlainText('Text.\n\n```python\n$code\n```\n\nMore text.  \n\n\n\nEnd.'), 'Text.\n\n$code\n\nMore text.\n\nEnd.');
  });
}
