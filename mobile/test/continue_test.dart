// Continue: an answer that stopped early says so, and the app can ask the model to go on.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chat_screen.dart';
import 'package:catai/chats.dart';
import 'package:catai/continue_text.dart';
import 'package:catai/markdown.dart';
import 'package:flutter/foundation.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'app_state_test.dart' show MemorySecrets;

const long = 'The Renne Library is in the middle of the campus, north of the Strand Union Building';

String sse(String text, {String? finish}) =>
    'data: ${jsonEncode({
      'choices': [
        {
          'delta': {'content': text},
        },
      ],
    })}\n'
    '${finish == null ? '' : 'data: ${jsonEncode({
            'choices': [
              {'delta': <String, dynamic>{}, 'finish_reason': finish},
            ],
          })}\n'}'
    'data: [DONE]\n';

void main() {
  group('the text', () {
    test('the request names the end of the old text, at most 60 characters from the start of a word', () {
      expect(continueAnchor('Short text'), 'Short text');
      final anchor = continueAnchor('$long and it is open');
      expect(anchor.length, lessThanOrEqualTo(60));
      expect('$long and it is open', endsWith(anchor));
      expect(continueRequest(long), contains('"${continueAnchor(long)}"'));
      expect(continueRequest(long), isNot(contains('code block')));
      expect(continueRequest('Here is the code:\n```python\nprint(1)'), contains('inside a code block'));
    });

    test('the repeat of the old end goes, also with quotes around it', () {
      final tail = continueAnchor(long);
      expect(joinContinuation(long, '$tail. It is open until midnight.'), '$long. It is open until midnight.');
      expect(joinContinuation(long, '"$tail" and the doors are on the south side.'), '$long and the doors are on the south side.');
      // The old text stopped in a word.
      expect(joinContinuation('The library is in the middle of the camp', 'the library is in the middle of the campus.'.substring(4)), isNotEmpty);
      expect(joinContinuation('It is in the middle of the camp', 'It is in the middle of the campus.'), 'It is in the middle of the campus.');
    });

    test('a quote of the answer stays; a repeat that is not complete yet shows nothing new', () {
      const old = 'The second floor of the library is called the "Quiet floor';
      final tail = continueAnchor(old);
      expect(joinContinuation(old, '$tail" and the students like it.'), '$old" and the students like it.');
      // The model has sent only the start of the repeat.
      expect(joinContinuation(long, continueAnchor(long).substring(0, 5)), long);
      expect(joinContinuation(long, '"${continueAnchor(long).substring(0, 20)}'), long);
      expect(joinContinuation(long, continueAnchor(long)), long);
    });

    test('joins that a test on the iPhone simulator found with words two times', () {
      // The model repeats from the middle of the old end, and corrects its last character.
      const old = 'Bozeman is a Democratic town in a Republican state. Its delegates to the state legislature,';
      expect(
        joinContinuation(old, 'a Republican state. Its delegates to the state legislature in Helena are often in the minority.'),
        'Bozeman is a Democratic town in a Republican state. Its delegates to the state legislature in Helena are often in the minority.',
      );
      // In a code block the model repeats the last word only.
      const code = 'The data:\n```json\n{\n  "younger": [1, 2],\n  "elder';
      expect(joinContinuation(code, '"elder": [3, 4]\n}\n```'), 'The data:\n```json\n{\n  "younger": [1, 2],\n  "elder": [3, 4]\n}\n```');
      // Text that only looks like the old end at its start is not a repeat.
      expect(
        joinContinuation('The park has wolves and bears.', 'The park has wolves, and it has many more animals.'),
        'The park has wolves and bears. The park has wolves, and it has many more animals.',
      );
    });

    test('text of the answer that looks like a repeat is not deleted (found by a review of the code)', () {
      // After a complete line, the same characters are the next line.
      expect(joinContinuation('```ruby\ndef a\n  if x\n    1\n  end\n', 'end\n```', done: true), '```ruby\ndef a\n  if x\n    1\n  end\nend\n```');
      expect(
        joinContinuation('```html\n<div>\n  <div>a</div>\n</div>\n', '</div>\n</body>', done: true),
        '```html\n<div>\n  <div>a</div>\n</div>\n</div>\n</body>',
      );
      expect(
        joinContinuation('| A | B | Out |\n|---|---|---|\n| 0 | 0 | 0 |\n', '| 0 | 1 | 0 |\n| 1 | 0 | 0 |', done: true),
        '| A | B | Out |\n|---|---|---|\n| 0 | 0 | 0 |\n| 0 | 1 | 0 |\n| 1 | 0 | 0 |',
      );
      expect(
        joinContinuation('```js\nfunction f() {\n  if (a) {\n    b();\n    }\n', '  }\n}', done: true),
        '```js\nfunction f() {\n  if (a) {\n    b();\n    }\n  }\n}',
      );
      // A short last piece is text when the answer has ended; while it comes, it can be the start of a repeat.
      expect(joinContinuation('```js\nfunction f() {\n  g();\n  }\n', '}', done: true), '```js\nfunction f() {\n  g();\n  }\n}');
      // The next row of data is not a corrected repeat of the row before.
      const sql = "```sql\nINSERT INTO pets (name, legs) VALUES ('Anna', 2);";
      expect(
        joinContinuation(sql, "\nINSERT INTO pets (name, legs) VALUES ('Anna', 3);", done: true),
        "$sql\nINSERT INTO pets (name, legs) VALUES ('Anna', 3);",
      );
    });

    test('more joins from the review of the code, 2026-12-03', () {
      // The stream stops with an error in the middle of the repeat: the half repeat is not text of the answer.
      const helena = 'The capital of Montana is Helena, and the legislature meets there every two years';
      expect(joinContinuation(helena, continueAnchor(helena).substring(0, 24), done: true), helena);
      // "```" alone is the end of the code block; "```py" is a second opening.
      expect(joinContinuation('```py\nx = 1\n', '```\nDone.', done: true), '```py\nx = 1\n```\nDone.');
      expect(joinContinuation('```py\nx = 1\n', '```py\ny = 2\n```', done: true), '```py\nx = 1\ny = 2\n```');
      // The new text starts with a line break: the same word is the next line.
      expect(joinContinuation('```ruby\ndef a\n  if x\n    1\n  end', '\nend\n```', done: true), '```ruby\ndef a\n  if x\n    1\n  end\nend\n```');
      expect(joinContinuation('```js\nfoo()\nbar()', '\nbar()\nbaz()', done: true), '```js\nfoo()\nbar()\nbar()\nbaz()');
      // After a complete line, lines that are the same as the lines before are text.
      const json = '```json\n[\n  {\n    "enabled": true\n  },\n  {\n    "enabled": true\n';
      expect(joinContinuation(json, '  },\n  {\n    "enabled": true\n  }\n]', done: true), '$json  },\n  {\n    "enabled": true\n  }\n]');
      expect(
        joinContinuation('| a | b |\n|---|---|\n| 10 | 10 |\n', '| 10 | 10 |\n| 20 | 20 |', done: true),
        '| a | b |\n|---|---|\n| 10 | 10 |\n| 10 | 10 |\n| 20 | 20 |',
      );
      // An empty line is a new paragraph.
      expect(joinContinuation('Paragraph one.', '\n\nParagraph two.', done: true), 'Paragraph one.\n\nParagraph two.');
      expect(joinContinuation('Paragraph one.\n', '\n\nParagraph two.', done: true), 'Paragraph one.\n\nParagraph two.');
      // No space that the model did not send.
      expect(joinContinuation('The capital is Helena', ', and it is small.', done: true), 'The capital is Helena, and it is small.');
      expect(joinContinuation('It is small.', 'The town has a cathedral.', done: true), 'It is small. The town has a cathedral.');
      // "..." before the repeat.
      const end = 'The second floor of the library is the quiet floor';
      expect(joinContinuation(end, '...${continueAnchor(end)} for study.', done: true), '$end for study.');
    });

    test('with no repeat the new text comes after the old text, with one space', () {
      expect(joinContinuation('The library is open', 'until midnight.'), 'The library is open until midnight.');
      expect(joinContinuation('The library is open ', 'until midnight.'), 'The library is open until midnight.');
      expect(joinContinuation('Line one.\n', 'Line two.'), 'Line one.\nLine two.');
      expect(joinContinuation('Old text', '  \n'), 'Old text');
    });

    test('an answer that starts again takes the place of the old one, when it is not much shorter', () {
      final again = '$long. It is open until midnight on most days of the week.';
      expect(startsAgain(long, again), isTrue);
      expect(joinContinuation(long, again), again);
      // A short new start does not delete a long old text.
      final much = '$long. ${'More words here. ' * 20}';
      expect(joinContinuation(much, '$long.'), much);
      expect(startsAgain(long, 'A text that is not the same at all, from its first word to its last word.'), isFalse);
    });

    test('a code block that the model opens again stays one block', () {
      const old = 'The code:\n```python\na = 1\n';
      expect(insideCodeBlock(old), isTrue);
      expect(joinContinuation(old, '```python\nb = 2\n```'), 'The code:\n```python\na = 1\nb = 2\n```');
      expect(insideCodeBlock('```\na\n```\n'), isFalse);
    });
  });

  group('the app', () {
    late Directory dir;
    late List<Stream<List<int>> Function()> bodies;
    late List<int> statuses;
    late List<Map<String, dynamic>> sent;

    setUp(() {
      dir = Directory.systemTemp.createTempSync('catai-continue');
      bodies = [];
      statuses = [];
      sent = [];
    });
    tearDown(() => dir.deleteSync(recursive: true));

    ChatStore store() => ChatStore(Directory('${dir.path}/chats'));

    Future<AppState> signedIn() async {
      final app = AppState(
        secrets: MemorySecrets(),
        store: store(),
        demo: false,
        client: MockClient.streaming((req, body) async {
          if (req.url.path == '/v1/models') return http.StreamedResponse(Stream.value(utf8.encode('{"data":[{"id":"Qwen3.8-27B"}]}')), 200);
          sent.add(jsonDecode(await body.bytesToString()) as Map<String, dynamic>);
          return http.StreamedResponse(bodies.removeAt(0)(), statuses.isEmpty ? 200 : statuses.removeAt(0));
        }),
      );
      await app.load();
      await app.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100))));
      return app;
    }

    Future<void> idle(AppState app) async {
      for (var i = 0; i < 300 && app.busy; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      // The save of the chat ends a short time after the answer. The Mac can be slow when other work runs.
      await Future<void>.delayed(const Duration(milliseconds: 150));
    }

    Stream<List<int>> Function() text(String body) =>
        () => Stream.value(utf8.encode(body));

    test('an answer that reached the length limit is marked, also in its file, and Continue completes it', () async {
      final app = await signedIn();
      bodies.add(text(sse(long, finish: 'length')));
      app.send('Where is the library?');
      await idle(app);
      expect(app.chat.messages.last.cut, 'length');
      expect(app.error, isNull);
      expect(app.canContinue, isTrue);
      expect((await store().list()).single.messages.last.cut, 'length');

      bodies.add(text(sse('${continueAnchor(long)}. It is open until midnight.', finish: 'stop')));
      expect(app.continueAnswer(), isTrue);
      await idle(app);
      expect(app.chat.messages.map((m) => m.text), ['Where is the library?', '$long. It is open until midnight.']);
      expect(app.chat.messages.last.cut, isNull);
      expect(app.canContinue, isFalse);
      // The request has the chat and the question to go on; the question to go on is not in the chat.
      final messages = (sent.last['messages'] as List).cast<Map<String, dynamic>>();
      expect(messages[messages.length - 2], {'role': 'assistant', 'content': long});
      expect(messages.last['content'], continueRequest(long));
      final saved = (await store().list()).single.messages;
      expect(saved, hasLength(2));
      expect(saved.last.cut, isNull);
    });

    test('a stream that closes with no end mark is an answer that stopped early', () async {
      final app = await signedIn();
      // No finish reason and no [DONE]: a proxy closed the stream.
      bodies.add(text('data: {"choices":[{"delta":{"content":"$long"}}]}\n'));
      app.send('Where is the library?');
      await idle(app);
      expect(app.error, isNull);
      expect(app.chat.messages.last.cut, 'error');
      expect(app.canContinue, isTrue);
    });

    test('an answer with a normal end has no mark', () async {
      final app = await signedIn();
      bodies.add(text(sse(long, finish: 'stop')));
      app.send('Hi');
      await idle(app);
      expect(app.chat.messages.last.cut, isNull);
      expect(app.canContinue, isFalse);
    });

    test('Continue that fails keeps the part that is there, and at most three Continue for one answer', () async {
      final app = await signedIn();
      bodies.add(text(sse(long, finish: 'length')));
      app.send('Where is the library?');
      await idle(app);
      for (var i = 0; i < AppState.maxContinues; i++) {
        expect(app.canContinue, isTrue, reason: 'round $i');
        bodies.add(text('{"error":{"message":"down"}}'));
        statuses.add(500);
        expect(app.continueAnswer(), isTrue);
        await idle(app);
        expect(app.error, AppState.serviceProblem);
        expect(app.chat.messages.last.text, long);
        expect(app.chat.messages.last.cut, isNotNull);
        // Try Again is for a question; there is none here.
        expect(app.canRetry, isFalse);
      }
      expect(app.canContinue, isFalse);
      expect(app.continueAnswer(), isFalse);
    });

    test('an answer that stops with an error is marked; Stop by the student is not', () async {
      final app = await signedIn();
      final open = StreamController<List<int>>();
      bodies.add(() => open.stream);
      app.send('Hi');
      await Future<void>.delayed(const Duration(milliseconds: 30));
      open.add(utf8.encode('data: {"choices":[{"delta":{"content":"$long"}}]}\n'));
      await Future<void>.delayed(const Duration(milliseconds: 30));
      open.addError(const SocketException('Connection reset'));
      await idle(app);
      expect(app.chat.messages.last.cut, 'error');
      expect(app.canContinue, isTrue);

      final second = StreamController<List<int>>();
      bodies.add(() => second.stream);
      app.newChat();
      app.send('Hi again');
      await Future<void>.delayed(const Duration(milliseconds: 30));
      second.add(utf8.encode('data: {"choices":[{"delta":{"content":"$long"}}]}\n'));
      await Future<void>.delayed(const Duration(milliseconds: 30));
      await app.stop();
      expect(app.chat.messages.last.text, long);
      expect(app.chat.messages.last.cut, isNull);

      // The student goes to another chat while an answer comes: the answer in the chat that they left is marked.
      final third = StreamController<List<int>>();
      bodies.add(() => third.stream);
      final left = app.chat;
      app.send('And more');
      await Future<void>.delayed(const Duration(milliseconds: 30));
      third.add(utf8.encode('data: {"choices":[{"delta":{"content":"$long"}}]}\n'));
      await Future<void>.delayed(const Duration(milliseconds: 30));
      app.newChat();
      await idle(app);
      expect(left.messages.last.cut, 'left');
      app.openChat(left);
      expect(app.canContinue, isTrue);
    });

    test('the app goes to the background in the middle of an answer: the file says that the answer stopped early', () async {
      final app = await signedIn();
      final open = StreamController<List<int>>();
      bodies.add(() => open.stream);
      app.send('Hi');
      await Future<void>.delayed(const Duration(milliseconds: 30));
      open.add(utf8.encode('data: {"choices":[{"delta":{"content":"$long"}}]}\n'));
      await Future<void>.delayed(const Duration(milliseconds: 30));
      await app.saveNow();
      // The phone ends the app here: the next start reads this file.
      expect((await store().list()).single.messages.last.cut, 'background');
      // The app is still there and the answer ends: no mark.
      expect(app.chat.messages.last.cut, isNull);
      open.add(utf8.encode('data: [DONE]\n'));
      await open.close();
      await idle(app);
      expect((await store().list()).single.messages.last.cut, isNull);
    });
  });

  test('a start a short time after the last use opens the chat that the student was in', () async {
    final dir = Directory.systemTemp.createTempSync('catai-reopen');
    addTearDown(() => dir.deleteSync(recursive: true));
    final secrets = MemorySecrets();
    Future<AppState> start() async {
      final app = AppState(
        secrets: secrets,
        store: ChatStore(Directory('${dir.path}/chats')),
        demo: false,
        client: MockClient((_) async => http.Response('{"data":[{"id":"Qwen3.8-27B"}]}', 200)),
      );
      await app.load();
      return app;
    }

    // The sign-in of an earlier start.
    await (await start()).signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100))));
    final store = ChatStore(Directory('${dir.path}/chats'));
    final chat = Chat(
      id: '1',
      messages: [
        Message('user', 'Hi'),
        Message('assistant', long, cut: 'background'),
      ],
    );
    await store.save(chat);
    final soon = await start();
    expect(soon.chat.id, '1');
    expect(soon.canContinue, isTrue);
    // An hour later: a new chat.
    chat.updated = DateTime.now().subtract(const Duration(hours: 1));
    await store.save(chat, touch: false);
    final later = await start();
    expect(later.chat.messages, isEmpty);
    expect(later.chats.single.id, '1');
  });

  testWidgets('Copy shows "Copied" on an iPhone', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(onPressed: () => copyText(context, 'x'), child: const Text('Go')),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Go'));
    await tester.pump();
    expect(find.text('Copied'), findsOneWidget);
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('an answer that stopped early says so and has a Continue button', (tester) async {
    var taps = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(
            children: [
              MessageView(
                message: Message('assistant', long, cut: 'background'),
                onContinue: () => taps++,
              ),
              MessageView(message: Message('assistant', 'A whole answer.')),
            ],
          ),
        ),
      ),
    );
    expect(find.text('This answer stopped early.'), findsOneWidget);
    await tester.tap(find.text('Continue'));
    expect(taps, 1);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MessageView(message: Message('assistant', long, cut: 'length')),
        ),
      ),
    );
    expect(find.text('This answer reached the length limit.'), findsOneWidget);
    expect(find.text('Continue'), findsNothing);
  });
}
