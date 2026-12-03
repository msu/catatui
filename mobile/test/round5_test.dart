// Round 5 of the review complaints: rename and pin a chat, the text that was not sent, the model under an answer,
// and a system prompt that says what CatChat cannot know.

import 'dart:convert';
import 'dart:io';

import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chat_screen.dart';
import 'package:catai/chats.dart';
import 'package:catai/config.dart';
import 'package:catai/markdown.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'app_state_test.dart' show MemorySecrets;

void main() {
  late Directory dir;
  setUp(() => dir = Directory.systemTemp.createTempSync('catai-round5'));
  tearDown(() => dir.deleteSync(recursive: true));

  ChatStore store() => ChatStore(Directory('${dir.path}/chats'));

  AppState newApp(Secrets secrets) => AppState(
    secrets: secrets,
    store: store(),
    demo: false,
    client: MockClient.streaming((req, body) async {
      if (req.url.path == '/v1/models') return http.StreamedResponse(Stream.value(utf8.encode('{"data":[{"id":"Qwen3.8-27B"}]}')), 200);
      await body.drain<void>();
      return http.StreamedResponse(Stream.value(utf8.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\ndata: [DONE]\n')), 200);
    }),
  );

  Future<AppState> signedIn([Secrets? secrets]) async {
    final app = newApp(secrets ?? MemorySecrets());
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

  test('a chat keeps its name and its pin in the file; a pinned chat is first in the list', () async {
    final old = Chat(id: '1', messages: [Message('user', 'An old question')], updated: DateTime(2026, 11, 1));
    final recent = Chat(id: '2', messages: [Message('user', 'A new question')], updated: DateTime(2026, 12, 1));
    old
      ..name = 'M 221 homework'
      ..pinned = true;
    await store().save(old, touch: false);
    await store().save(recent, touch: false);
    final list = await store().list();
    expect(list.map((c) => c.id), ['1', '2']);
    expect(list.first.title, 'M 221 homework');
    expect(list.first.pinned, isTrue);
    expect(list.last.title, 'A new question');
    // A file with no name and no pin (older catai) is read.
    expect(Chat.decode('{"id":"3","updated":"2026-11-01T10:00:00.000","messages":[]}').pinned, isFalse);
  });

  test('Rename and Pin in the app: saved, with the date of the chat as before', () async {
    final app = await signedIn();
    app.send('First question');
    await idle(app);
    final first = app.chat;
    app.newChat();
    app.send('Second question');
    await idle(app);
    expect(app.chats.first.title, 'Second question');
    final date = first.updated;

    await app.pinChat(first, true);
    expect(app.chats.first, same(first));
    await app.renameChat(first, '  Library   hours ');
    expect(first.title, 'Library hours');
    expect(first.updated, date);
    final saved = (await store().list()).first;
    expect([saved.title, saved.pinned], ['Library hours', true]);

    // An empty name: the first title again.
    await app.renameChat(first, ' ');
    expect(first.title, 'First question');
    await app.pinChat(first, false);
    expect(app.chats.first.title, 'Second question');
  });

  test('the answer has the model that wrote it, also in the file', () async {
    final app = await signedIn();
    app.send('Hi');
    await idle(app);
    expect(app.chat.messages.last.model, 'Qwen3.8-27B');
    expect((await store().list()).single.messages.last.model, 'Qwen3.8-27B');
  });

  test('a text that was not sent is there at the next start, and not after Sign Out', () async {
    final secrets = MemorySecrets();
    final app = await signedIn(secrets);
    await app.saveDraft('Half a quest');
    final next = newApp(secrets);
    await next.load();
    expect(next.draft, 'Half a quest');
    // The file of the draft is not a chat.
    expect(next.chats, isEmpty);
    await next.saveDraft('');
    expect(File('${dir.path}/chats/draft.txt').existsSync(), isFalse);

    await next.saveDraft('Private text');
    await next.signOut();
    expect(next.draft, '');
    final after = newApp(secrets);
    await after.load();
    expect(after.draft, '');
  });

  test('the text of one student does not go to the next student', () async {
    final secrets = MemorySecrets();
    final app = newApp(secrets);
    await app.load();
    await app.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100)), user: 'n12a345_catai-mobile'));
    await app.saveDraft('Private text of the first student');
    // The other student signs in on the same phone.
    await app.signIn(Credential(key: 'sk-b', expires: DateTime.now().add(const Duration(days: 100)), user: 'z98y765_catai-mobile'));
    expect(app.draft, '');
    expect(File('${dir.path}/chats/draft.txt').existsSync(), isFalse);
    // After Sign Out a late save from the screen does not bring a text back.
    await app.saveDraft('Text of the second student');
    await app.signOut();
    await app.saveDraft('Text of the second student');
    expect(app.draft, '');
    // The same student signs in again after a sign-out of the key only: the text of the file is there.
    await app.signIn(Credential(key: 'sk-b', expires: DateTime.now().add(const Duration(days: 100)), user: 'z98y765_catai-mobile'));
    await app.saveDraft('Mine');
    await app.signIn(Credential(key: 'sk-c', expires: DateTime.now().add(const Duration(days: 100)), user: 'z98y765_catai-mobile'));
    expect(app.draft, 'Mine');
  });

  test('the start opens the newest chat, also with an old pinned chat first in the list', () async {
    final secrets = MemorySecrets();
    await (await signedIn(secrets)).signOut();
    final first = await signedIn(secrets);
    first.send('Old question');
    await idle(first);
    final old = first.chat;
    first.newChat();
    first.send('New question');
    await idle(first);
    old.updated = DateTime.now().subtract(const Duration(days: 3));
    await first.pinChat(old, true);
    final next = newApp(secrets);
    await next.load();
    expect(next.chats.first.title, 'Old question');
    expect(next.chat.title, 'New question');
  });

  test('the start opens the chat that was open when the app left the front, also with no new message in it', () async {
    final secrets = MemorySecrets();
    final app = await signedIn(secrets);
    app.send('First question');
    await idle(app);
    final first = app.chat;
    app.newChat();
    app.send('Second question');
    await idle(app);
    // The student opens the older chat and reads it; the app leaves the front; the phone ends the app.
    app.openChat(first);
    await app.saveNow();
    final next = newApp(secrets);
    await next.load();
    expect(next.chat.title, 'First question');
    // The app left the front with a new chat open: the start is a new chat, not the newest chat.
    app.newChat();
    await app.saveNow();
    final other = newApp(secrets);
    await other.load();
    expect(other.chat.messages, isEmpty);
    // The note of the open chat is not a chat.
    expect(other.chats, hasLength(2));
  });

  test('a question with no answer (the student left the chat while CatChat was thinking) can be asked again', () async {
    final app = await signedIn();
    app.chat.messages.add(Message('user', 'A question with no answer'));
    expect(app.canAskAgain, isTrue);
    expect(app.askAgain(), isTrue);
    await idle(app);
    expect(app.chat.messages.map((m) => m.text), ['A question with no answer', 'Hello']);
  });

  testWidgets('a last question with no answer has an Ask again button', (tester) async {
    var taps = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MessageView(message: Message('user', 'A question'), onRegenerate: () => taps++),
        ),
      ),
    );
    await tester.tap(find.byTooltip('Ask again'));
    expect(taps, 1);
  });

  test('the text that was not sent in a chat that is not open is in its file; a sent question clears it', () async {
    final app = await signedIn();
    app.send('First question');
    await idle(app);
    final first = app.chat;
    await app.setChatDraft(first, 'Half a follow-up');
    expect((await store().list()).single.draft, 'Half a follow-up');
    expect(first.updated, (await store().list()).single.updated);
    app.send('The follow-up');
    await idle(app);
    expect(first.draft, isNull);
    expect((await store().list()).single.draft, isNull);
  });

  test('a new chat is under the pinned chats in the list', () async {
    final app = await signedIn();
    app.send('Pinned question');
    await idle(app);
    await app.pinChat(app.chat, true);
    app.newChat();
    app.send('New question');
    expect(app.chats.map((c) => c.title), ['Pinned question', 'New question']);
    await idle(app);
  });

  test('an answer that is only a number with a point is not an empty list item', () {
    expect(fixBareNumbers('51.'), r'51\.');
    expect(fixBareNumbers('1. one\n2. two'), '1. one\n2. two');
    // A number alone in a line of a longer text is a list item that still comes.
    expect(fixBareNumbers('1. First item\n2.'), '1. First item\n2.');
    expect(fixBareNumbers('1.\n   Text'), '1.\n   Text');
  });

  test('the system prompt has the weekday and says what CatChat cannot know', () {
    final prompt = systemPrompt(DateTime(2026, 12, 3));
    expect(prompt, contains('Today is Thursday, 2026-12-03.'));
    expect(prompt, contains('cannot search the web'));
    expect(prompt, contains('Do not invent sources'));
  });

  testWidgets('an answer shows the name of its model', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MessageView(message: Message('assistant', 'An answer.', model: 'Qwen3.8-27B')),
        ),
      ),
    );
    expect(find.text(modelName('Qwen3.8-27B')), findsOneWidget);
  });

  testWidgets('the Rename dialog gives the new name', (tester) async {
    String? name;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () async => name = await showDialog<String>(
              context: context,
              builder: (_) => const RenameChatDialog(name: 'Old name'),
            ),
            child: const Text('Go'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Go'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'New name');
    await tester.tap(find.text('Rename'));
    await tester.pumpAndSettle();
    expect(name, 'New name');
  });
}
