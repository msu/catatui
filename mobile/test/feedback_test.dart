import 'dart:convert';
import 'dart:io';

import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chats.dart';
import 'package:catai/config.dart';
import 'package:catai/feedback.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'app_state_test.dart' show MemorySecrets;

void main() {
  late Directory dir;
  setUp(() => dir = Directory.systemTemp.createTempSync('catai-feedback'));
  tearDown(() => dir.deleteSync(recursive: true));

  AppState newApp({ProblemLog? problems}) => AppState(
    secrets: MemorySecrets(),
    store: ChatStore(Directory('${dir.path}/chats')),
    client: MockClient(
      (_) async => http.Response(
        jsonEncode({
          'data': [
            {'id': 'Qwen3.8-27B'},
          ],
        }),
        200,
      ),
    ),
    problems: problems,
  );

  test('appVersion is the version in pubspec.yaml', () {
    final line = File('pubspec.yaml').readAsLinesSync().firstWhere((l) => l.startsWith('version:'));
    expect(line.split(':').last.trim(), appVersion);
  });

  test('the log keeps the recent errors, one line for the same error in a row', () {
    final log = ProblemLog();
    log.noteError('No network', 'm1', DateTime(2026, 12, 2, 9, 5));
    log.noteError('No network', 'm1');
    log.noteError('Server error', null);
    expect(log.errors.map((e) => e['text']), ['No network', 'Server error']);
    expect(log.errors.first, {'time': '2026-12-02 09:05', 'text': 'No network', 'model': 'm1'});
    expect(log.errors.last['model'], 'no model');
    for (var i = 0; i < 40; i++) {
      log.noteError('Error $i', 'm');
    }
    expect(log.errors.length, ProblemLog.maxErrors);
    expect(log.errors.last['text'], 'Error 39');
  });

  test('saved reports stay on the phone after a restart, and a bad file is not a crash', () async {
    final file = File('${dir.path}/logs/problems.json');
    final log = ProblemLog(file);
    await log.load();
    await log.add('First report', DateTime(2026, 12, 2, 9));
    await log.add('Second report');
    final again = ProblemLog(file);
    await again.load();
    expect(again.reports.map((r) => r['text']), ['First report', 'Second report']);
    expect(again.all(), startsWith('Second report'));
    await again.clear();
    expect(file.existsSync(), isFalse);

    file.writeAsStringSync('{broken');
    final bad = ProblemLog(file);
    await bad.load();
    expect(bad.reports, isEmpty);
  });

  test('an error on the screen goes in the log, and the report has the details but not the key or the name', () async {
    final app = newApp();
    await app.load();
    await app.signIn(Credential(key: 'sk-secret-123', expires: DateTime.now().add(const Duration(days: 100)), user: 'n12a345_catai-mobile'));
    app.error = 'Cannot connect to CatChat.';
    app.error = null;
    final report = problemReport(app: app, note: '  The answer stopped.  ', phone: 'iOS 27.2', now: DateTime(2026, 12, 2, 17, 45));
    expect(report, contains('Time: 2026-12-02 17:45'));
    expect(report, contains('App: $appVersion'));
    expect(report, contains('Phone: iOS 27.2'));
    expect(report, contains('Model: Qwen3.8-27B (1 in the list)'));
    expect(report, contains('Signed in: yes, the key expires in'));
    expect(report, contains('What went wrong:\nThe answer stopped.'));
    expect(report, contains('[Qwen3.8-27B] Cannot connect to CatChat.'));
    expect(report, contains('Error on the screen: none'));
    expect(report, isNot(contains('sk-secret-123')));
    expect(report, isNot(contains('n12a345')));
    expect(report, isNot(contains('The chat:')));
    expect(problemReport(app: app, note: '', phone: 'x'), contains('(no text)'));
  });

  test('the chat is in the report only when the student asks for it, and the email has the report', () async {
    final app = newApp();
    await app.load();
    app.chat.messages.addAll([Message('user', 'Hi & bye'), Message('assistant', 'Hello')]);
    // Not signed in: the person can be another student.
    expect(problemReport(app: app, note: 'x', phone: 'p', withChat: true), isNot(contains('Hi & bye')));
    app.credential = Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100)));
    final report = problemReport(app: app, note: 'x', phone: 'p', withChat: true);
    expect(report, contains('The chat:\n# Hi & bye'));
    final mail = reportEmail(report);
    expect(mail.scheme, 'mailto');
    expect(mail.queryParameters['subject'], 'catai problem report');
    expect(mail.queryParameters['body'], report);
  });

  group('the dialog', () {
    String? copied;
    Future<AppState> open(WidgetTester tester, {Future<bool> Function(Uri)? openEmail, ProblemLog? problems, bool signedIn = true}) async {
      copied = null;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') copied = (call.arguments as Map)['text'] as String;
        return null;
      });
      // The log is in memory here: a test with a real file is above.
      final log = problems ?? ProblemLog();
      final app = newApp(problems: log);
      await tester.runAsync(app.load);
      if (signedIn) app.credential = Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100)));
      app.error = 'CatChat did not answer in time. Try again.';
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showDialog<void>(
                  context: context,
                  builder: (_) => ReportProblemDialog(app: app, openEmail: openEmail),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      return app;
    }

    Future<void> finish(WidgetTester tester, String button) async {
      await tester.tap(find.text(button));
      await tester.pumpAndSettle();
    }

    testWidgets('Copy saves the report on the phone and copies it', (tester) async {
      final app = await open(tester);
      // No chat yet: no switch for it.
      expect(find.text('Include this chat'), findsNothing);
      await tester.enterText(find.byType(TextField), 'The spinner did not stop.');
      await finish(tester, 'Copy');
      expect(find.text('Report a Problem'), findsNothing);
      expect(find.text('The report is saved and copied.'), findsOneWidget);
      expect(copied, contains('The spinner did not stop.'));
      expect(copied, contains('CatChat did not answer in time'));
      expect(app.problems.reports.single['text'], copied);
      await tester.pump(const Duration(seconds: 4));
    });

    testWidgets('Email opens the mail app with the report; with no mail app the report is copied', (tester) async {
      Uri? mail;
      var app = await open(
        tester,
        openEmail: (uri) async {
          mail = uri;
          return true;
        },
      );
      await tester.enterText(find.byType(TextField), 'Sign-in failed.');
      await finish(tester, 'Email');
      expect(mail!.queryParameters['body'], contains('Sign-in failed.'));
      expect(find.text('The report is saved. Send the email to complete it.'), findsOneWidget);
      expect(copied, isNull);
      expect(app.problems.reports, hasLength(1));
      await tester.pump(const Duration(seconds: 4));

      app = await open(tester, openEmail: (_) async => false, problems: app.problems);
      // The report of the first run is on the phone: the dialog offers it.
      expect(find.text('Copy the 1 saved report'), findsOneWidget);
      await finish(tester, 'Email');
      expect(find.text('This phone has no mail app. The report is saved and copied.'), findsOneWidget);
      expect(copied, contains('catai problem report'));
      await tester.pump(const Duration(seconds: 4));
    });
  });
}
