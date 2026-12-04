import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chats.dart';
import 'package:catai/voice.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'app_state_test.dart' show MemorySecrets;

// A phone that hears what the test says, and "speaks" until the test lets it end.
class FakeVoice implements Voice {
  String? notReady;
  final spoken = <String>[];
  int listens = 0;
  void Function(String words, bool done)? hear;
  void Function()? nothing;
  void Function(String problem)? fail;
  Completer<void>? speaking;
  bool stoppedSpeaking = false;

  @override
  Future<String?> prepare() async => notReady;
  @override
  Future<void> listen({
    required void Function(String words, bool done) onWords,
    required void Function() heardNothing,
    required void Function(String problem) onProblem,
  }) async {
    listens++;
    hear = onWords;
    nothing = heardNothing;
    fail = onProblem;
  }

  @override
  Future<void> stopListening() async {}
  @override
  Future<void> speak(String text) {
    spoken.add(text);
    return (speaking = Completer<void>()).future;
  }

  @override
  Future<void> stopSpeaking() async {
    stoppedSpeaking = true;
    if (speaking?.isCompleted == false) speaking!.complete();
  }
}

String sse(String text) =>
    'data: ${jsonEncode({
      'choices': [
        {
          'delta': {'content': text},
        },
      ],
    })}\ndata: [DONE]\n';

void main() {
  // No wait before a spoken question goes: the tests of the wait set it.
  setUp(() => VoiceTalk.pause = Duration.zero);

  test('speakable: no web address, no HTML tag and no emoji is read aloud', () {
    expect(speakable('See https://www.montana.edu/library/hours.html for the hours.'), 'See a web address for the hours.');
    expect(speakable('Line one<br>line two 🎉'), 'Line one line two');
    expect(speakable('Read [the guide](https://www.montana.edu/guide).'), 'Read the guide.');
    expect(speakable('It costs 5 > 3 and a < b.'), 'It costs 5 > 3 and a < b.');
    expect(speakable('If a<b and c>d then use List<String>.'), 'If a<b and c>d then use List<String>.');
    expect(speakable('Step 1️⃣ is <b>first</b>.'), 'Step 1 is first.');
    expect(speakable('See <a href="https://www.montana.edu">the page</a> now.'), 'See the page now.');
    expect(speakable('A Functor<A> maps a Box<B> and an Iterator<I>.'), 'A Functor<A> maps a Box<B> and an Iterator<I>.');
  });

  late Directory dir;
  late List<Map<String, dynamic>> requests;
  late String reply;
  late int status;
  late FakeVoice voice;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('catai-voice');
    requests = [];
    reply = sse('The library closes at **midnight**.');
    status = 200;
    voice = FakeVoice();
  });
  tearDown(() => dir.deleteSync(recursive: true));

  Future<AppState> signedIn() async {
    final app = AppState(
      secrets: MemorySecrets(),
      store: ChatStore(dir),
      demo: false,
      newVoice: () => voice,
      client: MockClient.streaming((req, body) async {
        if (req.url.path == '/v1/models') {
          return http.StreamedResponse(
            Stream.value(
              utf8.encode(
                jsonEncode({
                  'data': [
                    {'id': 'Qwen3.8-27B'},
                  ],
                }),
              ),
            ),
            200,
          );
        }
        requests.add(jsonDecode(await body.bytesToString()) as Map<String, dynamic>);
        return http.StreamedResponse(Stream.value(utf8.encode(reply)), status);
      }),
    );
    await app.load();
    await app.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100))));
    return app;
  }

  Future<void> until(bool Function() test) async {
    for (var i = 0; i < 200 && !test(); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(test(), isTrue);
  }

  test('speakable takes the markdown out, and names what only the screen can show', () {
    expect(
      speakable('## Hours\n\nThe library closes at **midnight**, see [the page](https://lib.montana.edu).'),
      'Hours\nThe library closes at midnight, see the page.',
    );
    expect(speakable('Use this:\n\n```python\nprint(1)\n```\nDone.'), 'Use this:\nThe code is on the screen.\nDone.');
    expect(speakable(r'The answer is $x^2$ and $$\frac{a}{b}$$'), contains('a formula'));
    expect(speakable(r'The answer is $x^2$ and $$\frac{a}{b}$$'), contains('The formula is on the screen.'));
    expect(speakable('Here:\n| A | B |\n|---|---|\n| 1 | 2 |\nEnd.'), 'Here:\nEnd. The table is on the screen.');
    expect(speakable('- one\n- two\n1. three'), 'one\ntwo\nthree');
    expect(speakable(r'It costs $5 and $10.'), r'It costs $5 and $10.');
  });

  test('a pause in the speech does not send the question at once: a tap adds more words', () async {
    VoiceTalk.pause = const Duration(milliseconds: 80);
    final app = await signedIn();
    final talk = VoiceTalk(app, voice);
    await talk.start();
    voice.hear!('When does the library', true);
    expect(talk.state, VoiceState.sending);
    expect(requests, isEmpty);
    // The student was not done: a tap, and the phone listens again. The first words stay.
    await talk.tap();
    expect(talk.state, VoiceState.listening);
    expect(talk.heard, 'When does the library');
    await Future<void>.delayed(const Duration(milliseconds: 120));
    expect(requests, isEmpty);
    voice.hear!('close on Sunday?', true);
    expect(talk.heard, 'When does the library close on Sunday?');
    expect(talk.state, VoiceState.sending);
    // No tap: the question goes after the wait.
    await until(() => talk.state == VoiceState.thinking || talk.state == VoiceState.speaking);
    expect(app.chat.messages.first.text, 'When does the library close on Sunday?');

    // End in the wait: nothing is sent.
    await until(() => talk.state == VoiceState.speaking);
    voice.speaking!.complete();
    await until(() => talk.state == VoiceState.listening);
    voice.hear!('One more thing', true);
    final sent = requests.length;
    await talk.end();
    await Future<void>.delayed(const Duration(milliseconds: 120));
    expect(requests.length, sent);
  });

  test('a conversation: the words go to CatChat with the voice note, the answer is read aloud, then the phone listens again', () async {
    final app = await signedIn();
    final talk = VoiceTalk(app, voice);
    await talk.start();
    expect(talk.state, VoiceState.listening);

    voice.hear!('When does the', false);
    expect(talk.heard, 'When does the');
    expect(talk.state, VoiceState.listening);
    voice.hear!('When does the library close?', true);
    expect(talk.state, VoiceState.thinking);
    await until(() => talk.state == VoiceState.speaking);
    expect(voice.spoken, ['The library closes at midnight.']);
    final system = (requests.single['messages'] as List).first['content'] as String;
    expect(system, contains('hears your answer read aloud'));
    expect(app.chat.messages.map((m) => m.text), ['When does the library close?', 'The library closes at **midnight**.']);

    // The voice ends: the phone listens for the next question.
    voice.speaking!.complete();
    await until(() => talk.state == VoiceState.listening && voice.listens == 2);
    expect(talk.heard, '');

    // A typed question has no voice note.
    await talk.end();
    expect(talk.state, VoiceState.off);
    app.send('Typed');
    await until(() => !app.busy);
    expect((requests.last['messages'] as List).first['content'], isNot(contains('read aloud')));
  });

  test('a tap during the answer stops the voice and listens; silence waits for a tap', () async {
    final app = await signedIn();
    final talk = VoiceTalk(app, voice);
    await talk.start();
    voice.hear!('Hello', true);
    await until(() => talk.state == VoiceState.speaking);
    await talk.tap();
    expect(voice.stoppedSpeaking, isTrue);
    expect(talk.state, VoiceState.listening);
    expect(voice.listens, 2);

    voice.nothing!();
    expect(talk.state, VoiceState.waiting);
    expect(talk.problem, isNull);
    await talk.tap();
    expect(talk.state, VoiceState.listening);

    // Words from an older turn are not a new question.
    final old = voice.hear!;
    await talk.tap();
    expect(talk.state, VoiceState.waiting);
    old('Late words', true);
    expect(talk.state, VoiceState.waiting);
    expect(requests, hasLength(1));
  });

  test('problems show and wait: no speech recognition, a listen error, and an error from CatChat', () async {
    final app = await signedIn();
    voice.notReady = 'This phone cannot listen for catai.';
    final talk = VoiceTalk(app, voice);
    await talk.start();
    expect(talk.state, VoiceState.waiting);
    expect(talk.problem, 'This phone cannot listen for catai.');
    expect(voice.listens, 0);

    // The student allows the microphone, then taps: the app tries again.
    voice.notReady = null;
    await talk.tap();
    expect(talk.state, VoiceState.listening);
    expect(talk.problem, isNull);
    voice.fail!('The phone could not listen (error_audio). Try again.');
    expect(talk.state, VoiceState.waiting);
    expect(talk.problem, contains('error_audio'));

    await talk.tap();
    status = 500;
    reply = '{"error":{"message":"Model is down"}}';
    voice.hear!('Hello', true);
    await until(() => talk.state == VoiceState.waiting);
    expect(talk.problem, AppState.serviceProblem);
    expect(voice.spoken, isEmpty);
    talk.dispose();
  });

  testWidgets('the microphone button opens the voice sheet, and End closes it', (tester) async {
    late AppState app;
    await tester.runAsync(() async => app = await signedIn());
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(onPressed: () => showVoiceSheet(context, app), child: const Text('open')),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('Listening...'), findsOneWidget);
    expect(find.text('Ask your question.'), findsOneWidget);
    voice.hear!('What is', false);
    await tester.pump();
    expect(find.text('What is'), findsOneWidget);
    expect(find.byTooltip('Stop listening'), findsOneWidget);
    voice.nothing!();
    await tester.pump();
    expect(find.text('Tap the microphone to talk'), findsOneWidget);
    await tester.tap(find.text('End'));
    await tester.pumpAndSettle();
    expect(find.text('Tap the microphone to talk'), findsNothing);
  });
}
