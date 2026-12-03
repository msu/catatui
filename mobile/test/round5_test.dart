// Round 5 of the review complaints: rename and pin a chat, the text that was not sent, the model under an answer,
// and a system prompt that says what CatChat cannot know.

import 'dart:convert';
import 'dart:io';

import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chat_screen.dart';
import 'package:catai/chats.dart';
import 'package:catai/config.dart';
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
