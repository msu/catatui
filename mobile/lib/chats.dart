// Saved chats: one JSON file for each chat in a folder on the phone.

import 'dart:convert';
import 'dart:io';

class Message {
  Message(this.role, this.text, {List<String>? lookups, this.plan, this.cut, this.model}) : lookups = lookups ?? [];
  final String role; // "user" or "assistant"
  String text;
  // Demo mode: one line for each mock tool that the model called for this answer, for example "catalog (Spring 2027, CSCI)".
  final List<String> lookups;

  // Demo mode: the advising plan that the model asked to send (DemoTools.buildPlan). "status" is pending, sent, or declined.
  Map<String, dynamic>? plan;

  // Not null: the answer stopped before its end, and why: "error", "timeout", "background" (the app was not on
  // the screen, or the phone ended it), or "length" (the model reached its limit). The chat screen offers Continue.
  String? cut;

  // The id of the model that wrote the answer. The chat screen shows its name under the answer.
  String? model;

  // The message for CatChat.
  Map<String, dynamic> toJson() => {'role': role, 'content': text};

  // The message in the chat file.
  Map<String, dynamic> toFile() => {...toJson(), if (lookups.isNotEmpty) 'lookups': lookups, 'plan': ?plan, 'cut': ?cut, 'model': ?model};
}

class Chat {
  Chat({required this.id, List<Message>? messages, DateTime? updated, this.name, this.pinned = false})
    : messages = messages ?? [],
      updated = updated ?? DateTime.now();

  factory Chat.create() => Chat(id: DateTime.now().microsecondsSinceEpoch.toString());

  final String id;
  final List<Message> messages;
  DateTime updated;

  // The name that the student gave the chat (Rename). Null: the title is the start of the first message.
  String? name;

  // A pinned chat stays at the top of the list.
  bool pinned;

  // The text in the message box of this chat that was not sent.
  String? draft;

  // The order of the list: the pinned chats first, then the newest first.
  static int order(Chat a, Chat b) => a.pinned != b.pinned ? (a.pinned ? -1 : 1) : b.updated.compareTo(a.updated);

  // The name, or the start of the first message.
  String get title {
    if (name != null && name!.trim().isNotEmpty) return name!.trim();
    if (messages.isEmpty) return 'New Chat';
    final line = messages.first.text.trim().replaceAll(RegExp(r'\s+'), ' ');
    if (line.length <= 50) return line;
    // Cut at the end of a word, when one ends in the last part.
    final cut = line.lastIndexOf(' ', 50);
    return '${line.substring(0, cut >= 30 ? cut : 50)}...';
  }

  // The chat has each of the words in a message (the title is the start of the first message). Upper and lower case are the same.
  bool matches(String query) {
    final words = query.toLowerCase().split(RegExp(r'\s+')).where((w) => w.isNotEmpty);
    if (words.isEmpty) return true;
    // Each word can be in a different message.
    final text = messages.map((m) => m.text.toLowerCase()).join('\n');
    return words.every(text.contains);
  }

  // The chat as markdown text, for Copy chat.
  String toMarkdown() => [
    '# $title',
    for (final m in messages)
      if (m.text.trim().isNotEmpty) m.role == 'user' ? '**You:** ${m.text.trim()}' : '**CatChat:**\n\n${m.text.trim()}',
  ].join('\n\n');

  // An answer with no text yet (the model has not started) is not in the file.
  // The version of the file format. A file with a higher number is from a newer catai: this catai leaves it alone.
  static const fileVersion = 1;

  String encode() => jsonEncode({
    'v': fileVersion,
    'id': id,
    'updated': updated.toIso8601String(),
    'name': ?name,
    if (draft != null && draft!.trim().isNotEmpty) 'draft': draft,
    if (pinned) 'pinned': true,
    'messages': [
      for (final m in messages)
        if (m.role != 'assistant' || m.text.isNotEmpty || m.plan != null || m.lookups.isNotEmpty) m.toFile(),
    ],
  });

  static Chat decode(String text) {
    final j = jsonDecode(text) as Map<String, dynamic>;
    final version = j['v'];
    if (version is int && version > fileVersion) throw FormatException('This chat is from a newer catai (file version $version).');
    return Chat(
      id: j['id'] as String,
      updated: DateTime.parse(j['updated'] as String),
      name: j['name'] as String?,
      pinned: j['pinned'] == true,
      messages: [
        for (final m in j['messages'] as List<dynamic>)
          Message(
            m['role'] as String,
            m['content'] as String,
            lookups: (m['lookups'] as List<dynamic>?)?.cast<String>(),
            plan: m['plan'] as Map<String, dynamic>?,
            cut: m['cut'] as String?,
            model: m['model'] as String?,
          ),
      ],
    )..draft = j['draft'] as String?;
  }
}

class ChatStore {
  ChatStore(this.dir);
  final Directory dir;

  File _file(String id) => File('${dir.path}/$id.json');

  // All chats, the newest first. A file that cannot be read is ignored.
  Future<List<Chat>> list() async {
    if (!await dir.exists()) return [];
    final chats = <Chat>[];
    await for (final f in dir.list()) {
      if (f is! File || !f.path.endsWith('.json')) continue;
      try {
        chats.add(Chat.decode(await f.readAsString()));
      } catch (_) {}
    }
    chats.sort(Chat.order);
    return chats;
  }

  // One file operation at a time, in the order of the calls: a save that starts before a delete cannot end after it.
  Future<void> _last = Future.value();
  Future<void> _inOrder(Future<void> Function() work) {
    final done = _last.catchError((_) {}).then((_) => work());
    _last = done;
    return done;
  }

  // touch: the chat has something new, so it gets the date of now and goes to the top of the list.
  Future<void> save(Chat chat, {bool touch = true}) {
    if (touch) chat.updated = DateTime.now();
    // The text of the file is made now, not when the write starts: the chat can change while it waits.
    final text = chat.encode();
    return _inOrder(() async {
      await dir.create(recursive: true);
      await _file(chat.id).writeAsString(text);
    });
  }

  Future<void> delete(String id) => _inOrder(() async {
    final f = _file(id);
    if (await f.exists()) await f.delete();
  });

  // The text in the message box that was not sent. One text for the app, in a file next to the chats, so that it
  // is still there when the phone ends the app in the background.
  File get _draft => File('${dir.path}/draft.txt');
  Future<String> readDraft() async {
    try {
      return await _draft.exists() ? await _draft.readAsString() : '';
    } catch (_) {
      return '';
    }
  }

  Future<void> saveDraft(String text) => _inOrder(() async {
    if (text.trim().isEmpty) {
      if (await _draft.exists()) await _draft.delete();
    } else {
      await dir.create(recursive: true);
      await _draft.writeAsString(text);
    }
  });

  // The chat that was open when the app left the front, with the time: a start a short time later opens it again.
  // An empty id is a new chat.
  File get _open => File('${dir.path}/open.txt');
  Future<void> saveOpen(String id) => _inOrder(() async {
    await dir.create(recursive: true);
    await _open.writeAsString('$id\n${DateTime.now().toIso8601String()}');
  });

  Future<({String id, DateTime at})?> readOpen() async {
    try {
      if (!await _open.exists()) return null;
      final lines = (await _open.readAsString()).split('\n');
      return (id: lines.first, at: DateTime.parse(lines[1]));
    } catch (_) {
      return null;
    }
  }

  Future<void> clear() => _inOrder(() async {
    if (await dir.exists()) await dir.delete(recursive: true);
  });
}
