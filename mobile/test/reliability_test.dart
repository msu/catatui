// The things that reviews of similar apps name as reasons for one star: a start screen with no end, an error that
// is the text of the server, an answer that stops with the wrong reason, and old files that a new version cannot read.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:catai/api.dart';
import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chat_screen.dart';
import 'package:catai/chats.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'app_state_test.dart' show MemorySecrets;

// The phone cannot read its saved secrets, as after a restore from a backup.
class BrokenSecrets implements Secrets {
  @override
  Future<String?> read(String name) async => throw PlatformException(code: 'Unexpected security result code -25300');
  @override
  Future<void> write(String name, String value) async {}
  @override
  Future<void> delete(String name) async {}
}

// The phone reads its saved secrets, but slowly: no read ends before `release`.
class SlowSecrets implements Secrets {
  final values = <String, String>{};
  final release = Completer<void>();
  @override
  Future<String?> read(String name) async {
    await release.future;
    return values[name];
  }

  @override
  Future<void> write(String name, String value) async => values[name] = value;
  @override
  Future<void> delete(String name) async => values.remove(name);
}

void main() {
  late Directory dir;
  late int chatStatus;
  late String chatBody;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('catai-reliability');
    chatStatus = 200;
    chatBody = 'data: {"choices":[{"delta":{"content":"Hello"}}]}\ndata: [DONE]\n';
  });
  tearDown(() => dir.deleteSync(recursive: true));

  AppState newApp({Secrets? secrets, ChatStore? store}) => AppState(
    secrets: secrets ?? MemorySecrets(),
    store: store ?? ChatStore(Directory('${dir.path}/chats')),
    demo: false,
    client: MockClient.streaming((req, body) async {
      if (req.url.path == '/v1/models') return http.StreamedResponse(Stream.value(utf8.encode('{"data":[{"id":"Qwen3.8-27B"}]}')), 200);
      await body.drain<void>();
      return http.StreamedResponse(Stream.value(utf8.encode(chatBody)), chatStatus);
    }),
  );

  Future<AppState> signedIn() async {
    final app = newApp();
    await app.load();
    await app.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100))));
    return app;
  }

  Future<void> idle(AppState app) async {
    for (var i = 0; i < 300 && app.busy; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    await Future<void>.delayed(const Duration(milliseconds: 30));
  }

  test('a saved sign-in that cannot be read is not a start screen for ever: the app asks for a new sign-in', () async {
    final app = newApp(secrets: BrokenSecrets());
    await app.load();
    expect(app.loaded, isTrue);
    expect(app.credential, isNull);
    expect(app.notice, AppState.savedSignInLost);
    // The reason is in the problem log, as the kind of the error only.
    expect(app.problems.errors.single['text'], 'The saved sign-in could not be read (PlatformException).');
  });

  test('a saved sign-in that is read late (a slow phone) signs the student in when it comes', () async {
    final slow = SlowSecrets();
    slow.values['catchat'] = Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100))).encode();
    final app = newApp(secrets: slow)..secretsWait = const Duration(milliseconds: 50);
    await app.load();
    // The start did not wait for ever: the sign-in screen shows, with the message.
    expect(app.loaded, isTrue);
    expect(app.credential, isNull);
    expect(app.notice, AppState.savedSignInLost);
    // The read ends: the student is signed in, and the message goes.
    slow.release.complete();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(app.credential?.key, 'sk-a');
    expect(app.notice, isNull);
    expect(app.models, isNotEmpty);
  });

  test('a late read does not sign in over a new sign-in of the student', () async {
    final slow = SlowSecrets();
    slow.values['catchat'] = Credential(key: 'sk-old', expires: DateTime.now().add(const Duration(days: 100))).encode();
    final app = newApp(secrets: slow)..secretsWait = const Duration(milliseconds: 50);
    await app.load();
    app.credential = Credential(key: 'sk-new', expires: DateTime.now().add(const Duration(days: 100)));
    slow.release.complete();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(app.credential?.key, 'sk-new');
  });

  test('saved chats that cannot be read are not a start screen for ever', () async {
    // A file in the place of the chat folder: the list of the folder fails.
    final blocked = File('${dir.path}/blocked')..writeAsStringSync('x');
    final app = newApp(store: ChatStore(Directory('${blocked.path}/chats/deeper')));
    await app.load();
    expect(app.loaded, isTrue);
    expect(app.chats, isEmpty);
  });

  test('a chat file has its version, and a file from a newer catai is left alone', () async {
    final store = ChatStore(Directory('${dir.path}/chats'));
    final chat = Chat(id: '1', messages: [Message('user', 'Hi')]);
    await store.save(chat);
    final file = File('${dir.path}/chats/1.json');
    expect((jsonDecode(file.readAsStringSync()) as Map)['v'], Chat.fileVersion);
    // A file with no version (older catai) is read.
    File('${dir.path}/chats/2.json').writeAsStringSync(jsonEncode({'id': '2', 'updated': '2026-11-01T10:00:00.000', 'messages': []}));
    // A file from a newer catai is not shown, and not changed or deleted.
    final newer = File('${dir.path}/chats/3.json')
      ..writeAsStringSync(jsonEncode({'v': 99, 'id': '3', 'updated': '2026-11-01T10:00:00.000', 'messages': [], 'new_field': true}));
    expect((await store.list()).map((c) => c.id), unorderedEquals(['1', '2']));
    expect(newer.readAsStringSync(), contains('new_field'));
  });

  test('errors on the screen are plain words; the text of the server is in no log', () async {
    final app = await signedIn();
    const cases = {
      429: AppState.busyNow,
      503: AppState.busyNow,
      500: AppState.serviceProblem,
      502: AppState.serviceProblem,
      400: 'CatChat could not answer this (error 400). Try again, or report the problem.',
    };
    for (final MapEntry(key: status, value: text) in cases.entries) {
      chatStatus = status;
      chatBody = '<html><body>upstream gateway text $status</body></html>';
      app.send('Hi');
      await idle(app);
      expect(app.error, text, reason: '$status');
      expect(app.error, isNot(contains('html')));
      expect(app.canRetry, isTrue);
      expect(app.problems.errors.map((e) => e['text']).join('\n'), contains('CatChat answered with HTTP $status.'));
      expect(app.problems.errors.map((e) => e['text']).join('\n'), isNot(contains('upstream gateway text')));
      expect(jsonEncode(app.requests.entries), isNot(contains('upstream gateway text')));
    }
    // An error in the middle of the stream.
    chatStatus = 200;
    chatBody = 'data: {"error":{"message":"backend exploded at line 5"}}\n';
    app.send('Hi');
    await idle(app);
    expect(app.error, AppState.serviceProblem);
  });

  test('plainError names the right side: the network, the app off the screen, or the app', () async {
    final app = await signedIn();
    expect(app.plainError(const SocketException('Connection reset')), startsWith('Cannot connect to CatChat.'));
    expect(app.plainError(http.ClientException('Connection closed')), startsWith('Cannot connect to CatChat.'));
    // The same error after the app left the screen has the true reason.
    expect(app.plainError(const SocketException('Connection reset'), leftFront: true), AppState.stoppedOffScreen);
    expect(app.plainError(ApiError(CatChat.timeoutMessage), leftFront: true), AppState.stoppedOffScreen);
    expect(app.plainError(ApiError(CatChat.timeoutMessage)), CatChat.timeoutMessage);
    // A fault of the app is not "check your network", and only its kind is in the log.
    expect(app.plainError(const FormatException('Unexpected character in "my private chat text"')), AppState.appProblem);
    expect(app.problems.errors.last['text'], 'App error: FormatException');
  });

  test('an answer that stops after the app left the screen says so', () async {
    final app = await signedIn();
    final open = StreamController<List<int>>();
    final client = MockClient.streaming((req, body) async {
      if (req.url.path == '/v1/models') return http.StreamedResponse(Stream.value(utf8.encode('{"data":[{"id":"Qwen3.8-27B"}]}')), 200);
      await body.drain<void>();
      return http.StreamedResponse(open.stream, 200);
    });
    final slow = AppState(secrets: MemorySecrets(), store: ChatStore(Directory('${dir.path}/chats2')), demo: false, client: client);
    await slow.load();
    await slow.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100))));
    slow.send('Hi');
    await Future<void>.delayed(const Duration(milliseconds: 30));
    open.add(utf8.encode('data: {"choices":[{"delta":{"content":"Part"}}]}\n'));
    await Future<void>.delayed(const Duration(milliseconds: 30));
    slow.leftFront();
    open.addError(const SocketException('Software caused connection abort'));
    await idle(slow);
    expect(slow.error, AppState.stoppedOffScreen);
    // The part that came stays, and Try Again is there.
    expect(slow.chat.messages.last.text, 'Part');
    expect(slow.canRetry, isTrue);
    expect(app.error, isNull);
  });

  testWidgets('a screen reader hears who wrote a message', (tester) async {
    final handle = tester.ensureSemantics();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(
            children: [
              MessageView(message: Message('user', 'Where is the library?')),
              MessageView(message: Message('assistant', 'In the middle of campus.')),
            ],
          ),
        ),
      ),
    );
    expect(find.bySemanticsLabel(RegExp('You asked')), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('CatChat answered')), findsOneWidget);
    handle.dispose();
  });
}
