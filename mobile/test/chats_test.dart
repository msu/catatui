import 'dart:convert';
import 'dart:io';

import 'package:catai/chats.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  late Directory dir;
  late ChatStore store;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('catai-chats-test');
    store = ChatStore(Directory('${dir.path}/chats'));
  });
  tearDown(() => dir.deleteSync(recursive: true));

  Chat chat(String id, String text) => Chat(id: id, messages: [Message('user', text)]);

  test('the title is the start of the first message on one line', () {
    expect(Chat(id: '1').title, 'New Chat');
    expect(chat('1', '  What is\n  due   this week? ').title, 'What is due this week?');
    final long = chat('1', 'a' * 60).title;
    expect(long, '${'a' * 50}...');
  });

  test('toJson is the message for CatChat; toFile adds the other fields only when they are set', () {
    expect(Message('user', 'Hi').toFile(), {'role': 'user', 'content': 'Hi'});
    final answer = Message('assistant', 'Here', cut: 'length', model: 'Qwen3.8-27B');
    expect(answer.toJson(), {'role': 'assistant', 'content': 'Here'});
    expect(answer.toFile(), {'role': 'assistant', 'content': 'Here', 'cut': 'length', 'model': 'Qwen3.8-27B'});
  });

  test('encode then decode gives the same chat', () {
    final first = Chat(
      id: '42',
      updated: DateTime(2026, 12, 2, 9, 30),
      messages: [
        Message('user', 'Plan my spring'),
        Message('assistant', 'Done', cut: 'error', model: 'Qwen3.8-27B'),
      ],
    );
    final second = Chat.decode(first.encode());
    expect(second.id, '42');
    expect(second.updated, DateTime(2026, 12, 2, 9, 30));
    expect([for (final m in second.messages) m.toFile()], [for (final m in first.messages) m.toFile()]);
  });

  test('a chat file of the old demo build opens, without its demo fields', () {
    final c = Chat.decode(
      jsonEncode({
        'id': '1',
        'updated': '2026-12-02T09:30:00.000',
        'messages': [
          {
            'role': 'assistant',
            'content': 'Done',
            'lookups': ['classes'],
            'plan': {'status': 'sent'},
          },
        ],
      }),
    );
    expect(c.messages.single.toFile(), {'role': 'assistant', 'content': 'Done'});
  });

  test('an answer with no text yet is not in the file', () {
    final c = Chat(id: '1', messages: [Message('user', ''), Message('assistant', '')]);
    final saved = (jsonDecode(c.encode()) as Map<String, dynamic>)['messages'] as List;
    expect(saved.single, {'role': 'user', 'content': ''});
  });

  test('matches finds words in the title or in a message, in any case', () {
    final c = Chat(id: '1', messages: [Message('user', 'Plan my Spring classes'), Message('assistant', 'Take CSCI 460.')]);
    expect(c.matches(''), isTrue);
    expect(c.matches('  spring '), isTrue);
    expect(c.matches('csci 460'), isTrue);
    expect(c.matches('biology'), isFalse);
    // Each word can be in a different message, in any order.
    expect(c.matches('460 plan'), isTrue);
    expect(c.matches('plan biology'), isFalse);
  });

  test('toMarkdown gives the chat as text, without empty answers', () {
    final c = Chat(id: '1', messages: [Message('user', 'Hi'), Message('assistant', 'Hello **you**'), Message('user', 'Bye'), Message('assistant', '')]);
    expect(c.toMarkdown(), '# Hi\n\n**You:** Hi\n\n**CatChat:**\n\nHello **you**\n\n**You:** Bye');
  });

  test('list is empty before the first save', () async {
    expect(await store.list(), isEmpty);
  });

  test('save makes the folder and the file, and list gives the newest chat first', () async {
    final old = chat('1', 'old');
    final recent = chat('2', 'new');
    await store.save(old);
    await Future<void>.delayed(const Duration(milliseconds: 5));
    await store.save(recent);
    expect(File('${store.dir.path}/1.json').existsSync(), isTrue);
    expect([for (final c in await store.list()) c.title], ['new', 'old']);

    // A second save of the old chat makes it the newest.
    await Future<void>.delayed(const Duration(milliseconds: 5));
    await store.save(old);
    expect([for (final c in await store.list()) c.id], ['1', '2']);
  });

  test('list ignores a file that cannot be read and a file that is not JSON by name', () async {
    await store.save(chat('1', 'good'));
    File('${store.dir.path}/broken.json').writeAsStringSync('{not json');
    File('${store.dir.path}/notes.txt').writeAsStringSync('hello');
    expect([for (final c in await store.list()) c.id], ['1']);
  });

  test('delete removes one chat, and a chat that is not there is not an error', () async {
    await store.save(chat('1', 'a'));
    await store.save(chat('2', 'b'));
    await store.delete('1');
    await store.delete('gone');
    expect([for (final c in await store.list()) c.id], ['2']);
  });

  test('a save that starts before a delete does not bring the chat back', () async {
    final c = chat('1', 'a');
    final saved = store.save(c);
    final deleted = store.delete('1');
    await Future.wait([saved, deleted]);
    expect(await store.list(), isEmpty);
  });

  test('clear removes all chats, and the store works again after it', () async {
    await store.save(chat('1', 'a'));
    await store.clear();
    await store.clear();
    expect(await store.list(), isEmpty);
    await store.save(chat('2', 'b'));
    expect([for (final c in await store.list()) c.id], ['2']);
  });
}
