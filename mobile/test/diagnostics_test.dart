import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chats.dart';
import 'package:catai/diagnostics.dart';
import 'package:catai/settings_screen.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'app_state_test.dart' show MemorySecrets;

String sse(String text) =>
    'data: ${jsonEncode({
      'choices': [
        {
          'delta': {'content': text},
        },
      ],
    })}\ndata: [DONE]\n';

void main() {
  late Directory dir;
  // What the fake CatChat does. The tests change it.
  late int health;
  late int models;
  late int chatStatus;
  late Stream<List<int>> Function() chatBody;
  late Set<String> unknownHosts;
  late List<String> asked;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('catai-diagnostics');
    health = 200;
    models = 200;
    chatStatus = 200;
    chatBody = () => Stream.value(utf8.encode(sse('OK')));
    unknownHosts = {};
    asked = [];
  });
  tearDown(() => dir.deleteSync(recursive: true));

  Future<List<InternetAddress>> lookup(String host) async {
    if (unknownHosts.contains(host)) throw SocketException('Failed host lookup: $host');
    return [InternetAddress.loopbackIPv4];
  }

  Future<AppState> newApp({bool signIn = true, int keyDays = 100, RequestLog? requests}) async {
    final app = AppState(
      secrets: MemorySecrets(),
      store: ChatStore(Directory('${dir.path}/chats')),
      demo: false,
      requests: requests,
      client: MockClient.streaming((req, body) async {
        if (req.url.path == '/health/liveliness') return http.StreamedResponse(Stream.value(utf8.encode('"I am alive!"')), health);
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
            models,
          );
        }
        final sent = jsonDecode(await body.bytesToString()) as Map<String, dynamic>;
        asked.add('${(sent['messages'] as List).last['content']}');
        return http.StreamedResponse(chatBody(), chatStatus, headers: {'x-litellm-call-id': 'call-123'});
      }),
    );
    await app.load();
    if (signIn) {
      await app.signIn(
        Credential(
          key: 'sk-secret-123',
          expires: DateTime.now().add(Duration(days: keyDays, hours: 1)),
          user: 'n12a345_catai-mobile',
        ),
      );
    }
    return app;
  }

  Future<void> idle(AppState app) async {
    for (var i = 0; i < 300 && app.busy; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    await Future<void>.delayed(const Duration(milliseconds: 30));
  }

  test('seconds and requestLine give short plain text', () {
    expect(seconds(4200), '4.2 s');
    expect(seconds(42000), '42 s');
    expect(seconds(65000), '1 min 5 s');
    expect(seconds(null), 'no time');
    expect(
      requestLine({
        'time': '2026-12-02 18:00',
        'model': 'm',
        'result': 'Failed',
        'total_ms': 1500,
        'status': 500,
        'rounds': 1,
        'error': 'Model is down',
        'call': 'c1',
      }),
      '2026-12-02 18:00 [m] Failed · total 1.5 s · HTTP 500 · Model is down · call c1',
    );
  });

  test('each question gets one line in the request log: answered, failed, stopped', () async {
    final file = File('${dir.path}/requests.json');
    final app = await newApp(requests: RequestLog(file));
    app.send('Hello, this is my question');
    await idle(app);
    var e = app.requests.entries.single;
    expect(e['result'], RequestResult.answered);
    expect(e['model'], 'Qwen3.8-27B');
    expect(e['status'], 200);
    expect(e['call'], 'call-123');
    expect(e['rounds'], 1);
    expect(e['total_ms'], isA<int>());
    expect(e['first_text_ms'], isA<int>());
    expect(e.containsKey('error'), isFalse);
    // No text of the student, and no key, in the log or in its file.
    expect(jsonEncode(app.requests.entries), isNot(contains('my question')));
    expect(file.readAsStringSync(), isNot(contains('sk-secret')));

    chatStatus = 500;
    chatBody = () => Stream.value(utf8.encode('{"error":{"message":"Model is down"}}'));
    app.send('Again');
    await idle(app);
    e = app.requests.entries.last;
    expect([e['result'], e['status'], e['error']], [RequestResult.failed, 500, 'HTTP 500']);

    chatStatus = 200;
    final open = StreamController<List<int>>();
    chatBody = () => open.stream;
    app.send('Slow one');
    await Future<void>.delayed(const Duration(milliseconds: 30));
    app.leftFront();
    await app.stop();
    e = app.requests.entries.last;
    expect([e['result'], e['background']], [RequestResult.stopped, true]);
    expect(app.requests.entries, hasLength(3));

    // The log is on the phone after a restart, and Sign Out removes it.
    final again = RequestLog(file);
    await again.load();
    expect(again.entries, hasLength(3));
    await app.signOut();
    expect(app.requests.entries, isEmpty);
    expect(file.existsSync(), isFalse);
  });

  test('the connection check: all steps pass', () async {
    final app = await newApp();
    final d = Diagnostics(app, lookup: lookup);
    expect(d.verdict.$1, CheckState.waiting);
    await d.run();
    expect(d.checks.map((c) => c.state), everyElement(CheckState.ok));
    expect(d.verdict, (CheckState.ok, 'Your phone can reach CatChat, and you are signed in.'));
    expect(d.checkedAt, isNotNull);
    expect(d.signedIn.detail, contains('HTTP 200'));
    expect(d.signedIn.detail, isNot(contains('sk-secret')));
  });

  test('the connection check: offline, and the steps after it are not checked', () async {
    final app = await newApp();
    unknownHosts = {'montana.edu', 'catchat-api.msu.montana.edu'};
    final d = Diagnostics(app, lookup: lookup, hasNetwork: () async => false);
    await d.run();
    expect(d.checks.map((c) => c.state), [CheckState.fail, CheckState.skipped, CheckState.skipped, CheckState.skipped]);
    expect(d.verdict.$2, startsWith('Your phone is offline.'));

    // A network that finds no names is not "offline".
    final names = Diagnostics(app, lookup: lookup, hasNetwork: () async => true);
    await names.run();
    expect(names.online.state, CheckState.fail);
    expect(names.verdict.$2, startsWith('Your phone has a network, but the network does not find web addresses.'));
    expect(names.online.detail, contains('DNS'));
  });

  test('the connection check: online, but CatChat is not found from this network', () async {
    final app = await newApp();
    unknownHosts = {'catchat-api.msu.montana.edu'};
    final d = Diagnostics(app, lookup: lookup);
    await d.run();
    expect(d.checks.map((c) => c.state), [CheckState.ok, CheckState.fail, CheckState.skipped, CheckState.skipped]);
    expect(d.verdict, (CheckState.fail, 'Your phone cannot find CatChat from this network. ${Diagnostics.useNetwork}'));
    expect(d.reach.detail, contains('catchat-api.msu.montana.edu was not found'));
  });

  test('the connection check: CatChat is down; a closed health address is not a failure', () async {
    final app = await newApp();
    health = 503;
    final d = Diagnostics(app, lookup: lookup);
    await d.run();
    expect(d.service.state, CheckState.fail);
    expect(d.signedIn.state, CheckState.skipped);
    expect(d.verdict.$2, 'CatChat has a problem right now. Try again later.');

    health = 404;
    await d.run();
    expect(d.service.state, CheckState.ok);
    expect(d.signedIn.state, CheckState.ok);
  });

  test('the connection check: a key that is not accepted, a key that ends soon, and no key', () async {
    var app = await newApp();
    models = 401;
    var d = Diagnostics(app, lookup: lookup);
    await d.run();
    expect(d.signedIn.state, CheckState.fail);
    expect(d.verdict.$2, contains('does not accept your key'));

    models = 200;
    app = await newApp(keyDays: 2);
    d = Diagnostics(app, lookup: lookup);
    await d.run();
    expect(d.signedIn.state, CheckState.warn);
    expect(d.verdict.$1, CheckState.warn);
    expect(d.signedIn.text, contains('expires in 2 days'));

    app = await newApp(signIn: false);
    d = Diagnostics(app, lookup: lookup);
    await d.run();
    expect(d.signedIn.state, CheckState.fail);
    expect(d.signedIn.text, startsWith('You are not signed in.'));
  });

  test('the model test sends the fixed words, measures the first text, and waits before the next test', () async {
    final app = await newApp();
    var now = DateTime(2026, 12, 2, 18);
    final d = Diagnostics(app, lookup: lookup, now: () => now);
    await d.run();
    expect(d.canTestModel, isTrue);
    await d.testModel();
    expect(asked, [Diagnostics.testPrompt]);
    expect(d.modelAnswers.state, CheckState.ok);
    expect(d.modelAnswers.text, startsWith('Qwen 3.8 answers'));
    expect(d.modelAnswers.detail, contains('Call call-123'));
    expect(d.verdict, (CheckState.ok, 'CatChat is working.'));
    // The test is not a chat: nothing in the chat, and nothing in the request log.
    expect(app.chat.messages, isEmpty);
    expect(app.requests.entries, isEmpty);

    // The same model again: only after the wait.
    expect(d.canTestModel, isFalse);
    expect(d.coolDown, Diagnostics.modelCoolDown);
    await d.testModel();
    expect(asked, hasLength(1));
    now = now.add(const Duration(seconds: 61));
    expect(d.canTestModel, isTrue);

    chatStatus = 503;
    chatBody = () => Stream.value(utf8.encode('{"error":{"message":"No deployments available"}}'));
    await d.testModel();
    expect(d.modelAnswers.state, CheckState.fail);
    expect(d.modelAnswers.text, 'Qwen 3.8 gave an error. Select another model, or try later.');
    // The text of the server is not in the detail (the detail goes into a report): only the kind of the error.
    expect(d.modelAnswers.detail, isNot(contains('No deployments available')));
    expect(d.modelAnswers.detail, contains('HTTP 503'));
    expect(d.verdict.$1, CheckState.fail);
  });

  test('the report has the steps and the recent chats, and no key or name', () async {
    final app = await newApp();
    app.send('A private question');
    await idle(app);
    unknownHosts = {'catchat-api.msu.montana.edu'};
    final d = Diagnostics(app, lookup: lookup, now: () => DateTime(2026, 12, 2, 18, 5));
    await d.run();
    final report = d.report();
    expect(report, contains('catai diagnostics\nTime: 2026-12-02 18:05'));
    expect(report, contains('- Your phone is online: OK.'));
    expect(report, contains('- Your phone can reach CatChat: FAILED. Your phone cannot find CatChat from this network.'));
    expect(report, contains('- CatChat is running: not checked.'));
    expect(report, contains('[Qwen3.8-27B] Answered'));
    for (final secret in ['sk-secret-123', 'n12a345', 'A private question']) {
      expect(report, isNot(contains(secret)));
    }
  });

  testWidgets('Settings opens Diagnostics; the screen shows the verdict, the steps with their words, and the recent chats', (tester) async {
    late AppState app;
    await tester.runAsync(() async {
      app = await newApp();
      app.send('Hello');
      await idle(app);
      chatStatus = 500;
      chatBody = () => Stream.value(utf8.encode('{"error":{"message":"Model is down"}}'));
      app.send('Again');
      await idle(app);
    });
    unknownHosts = {'catchat-api.msu.montana.edu'};
    final d = Diagnostics(app, lookup: lookup);
    tester.view.physicalSize = const Size(1179, 2556);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(MaterialApp(home: SettingsScreen(app: app)));
    expect(find.text('Version 1.0.0+1'), findsOneWidget);
    expect(find.textContaining('Expires in'), findsOneWidget);
    expect(find.text('Diagnostics'), findsOneWidget);

    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(app: app, diagnostics: d),
      ),
    );
    await tester.pumpAndSettle();
    // The verdict is the first step that failed, in plain words with what to do.
    expect(find.text('Your phone cannot find CatChat from this network. ${Diagnostics.useNetwork}'), findsOneWidget);
    expect(find.text('OK. Your phone is online.'), findsOneWidget);
    expect(find.textContaining('Failed. Your phone cannot find CatChat'), findsOneWidget);
    expect(find.text('Not checked, because the step before it failed.'), findsNWidgets(2));
    // The state is a word and an icon, not a colour only.
    // One stop for a screen reader: the name of the step, then the state word and the text.
    expect(find.bySemanticsLabel(RegExp(r'Your phone can reach CatChat\s+Failed\. Your phone cannot find CatChat')), findsOneWidget);

    // The technical detail opens on a tap.
    await tester.tap(find.text('Your phone can reach CatChat'));
    await tester.pumpAndSettle();
    expect(find.textContaining('catchat-api.msu.montana.edu was not found'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Copy Report'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.textContaining('Answered ·'), findsOneWidget);
    expect(find.textContaining('Failed ·'), findsOneWidget);
    expect(find.textContaining('HTTP 500'), findsWidgets);
    expect(find.textContaining('Model is down'), findsNothing);
    await tester.tap(find.text('Problems only'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Answered ·'), findsNothing);
    expect(find.textContaining('Failed ·'), findsOneWidget);
    expect(find.textContaining('do not keep your messages or your key'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
