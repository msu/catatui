import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chats.dart';
import 'package:catai/demo_tools.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class MemorySecrets implements Secrets {
  final values = <String, String>{};
  @override
  Future<String?> read(String name) async => values[name];
  @override
  Future<void> write(String name, String value) async => values[name] = value;
  @override
  Future<void> delete(String name) async => values.remove(name);
}

String delta(String text) =>
    'data: ${jsonEncode({
      'choices': [
        {
          'delta': {'content': text},
        },
      ],
    })}\n';

void main() {
  late Directory dir;
  late MemorySecrets secrets;
  // The test sets the chat reply: the status and the stream of the body.
  late int chatStatus;
  late Stream<List<int>> chatBody;
  late List<Map<String, dynamic>> chatRequests;
  // The model list request fails, as with no network.
  var modelsDown = false;

  AppState newApp() => AppState(
    secrets: secrets,
    store: ChatStore(dir),
    client: MockClient.streaming((req, body) async {
      if (req.url.path == '/v1/models') {
        if (modelsDown) throw const SocketException('Network is unreachable');
        return http.StreamedResponse(
          Stream.value(
            utf8.encode(
              jsonEncode({
                'data': [
                  {'id': 'llama3.1:8b'},
                  {'id': 'Qwen3.8-27B'},
                  {'id': 'opus'},
                ],
              }),
            ),
          ),
          200,
        );
      }
      chatRequests.add(jsonDecode(await body.bytesToString()) as Map<String, dynamic>);
      return http.StreamedResponse(chatBody, chatStatus);
    }),
  );

  Future<void> idle(AppState app) async {
    while (app.busy) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }

  setUp(() {
    dir = Directory.systemTemp.createTempSync('catai-test');
    secrets = MemorySecrets();
    chatStatus = 200;
    chatBody = Stream.fromIterable([utf8.encode(delta('Hel')), utf8.encode('${delta('lo')}data: [DONE]\n')]);
    chatRequests = [];
  });
  tearDown(() {
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

  Future<AppState> signedIn() async {
    final app = newApp();
    await app.load();
    await app.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100))));
    return app;
  }

  test('with no key, the app is not signed in', () async {
    final app = newApp();
    await app.load();
    expect(app.loaded, isTrue);
    expect(app.credential, isNull);
  });

  test('sign-in saves the key and selects the preferred model', () async {
    final app = await signedIn();
    expect(app.models, ['llama3.1:8b', 'Qwen3.8-27B']);
    expect(app.model, 'Qwen3.8-27B');
    expect(Credential.decode(secrets.values['catchat'])!.key, 'sk-a');

    await app.selectModel('llama3.1:8b');
    final again = newApp();
    await again.load();
    expect(again.credential!.key, 'sk-a');
    expect(again.model, 'llama3.1:8b');
  });

  test('send adds the answer and saves the chat', () async {
    final app = await signedIn();
    app.send('  Hi there  ');
    expect(app.busy, isTrue);
    await idle(app);
    expect(app.chat.messages.map((m) => '${m.role}:${m.text}'), ['user:Hi there', 'assistant:Hello']);
    expect(app.error, isNull);
    final sent = chatRequests.single;
    expect(sent['model'], 'Qwen3.8-27B');
    expect((sent['messages'] as List).map((m) => m['role']), ['system', 'user']);
    expect((await ChatStore(dir).list()).single.title, 'Hi there');

    // The second message sends the full chat.
    chatBody = Stream.value(utf8.encode(delta('Fine')));
    app.send('And you?');
    await idle(app);
    expect((chatRequests.last['messages'] as List).map((m) => m['content']).skip(1), ['Hi there', 'Hello', 'And you?']);
    expect(app.chats.length, 1);
  });

  test('stop keeps the part of the answer that came', () async {
    final app = await signedIn();
    final body = StreamController<List<int>>();
    chatBody = body.stream;
    app.send('Hi');
    body.add(utf8.encode(delta('Par')));
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(app.chat.messages.last.text, 'Par');
    app.stop();
    await idle(app);
    expect(app.busy, isFalse);
    expect(app.chat.messages.last.text, 'Par');
    expect((await ChatStore(dir).list()).single.messages.length, 2);
    expect(body.hasListener, isFalse);
  });

  test('HTTP 401 removes the key, so the sign-in screen shows', () async {
    final app = await signedIn();
    chatStatus = 401;
    app.send('Hi');
    await idle(app);
    expect(app.credential, isNull);
    expect(secrets.values.containsKey('catchat'), isFalse);
    // The question goes back to the message box: after the new sign-in the student sends it again.
    expect(app.chat.messages, isEmpty);
    expect(app.chats, isEmpty);
    expect(app.draft, 'Hi');
    // The files change a short time after the screen does.
    for (var i = 0; i < 100 && (await ChatStore(dir).list()).isNotEmpty; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
    expect(await ChatStore(dir).list(), isEmpty);
    expect(await ChatStore(dir).readDraft(), 'Hi');
  });

  test('the question is on the phone before the answer comes, and the part answer when the app leaves the front', () async {
    final app = await signedIn();
    final body = StreamController<List<int>>();
    chatBody = body.stream;
    app.send('Hi');
    await Future<void>.delayed(const Duration(milliseconds: 40));
    // Only the question: the answer has no text yet.
    expect((await ChatStore(dir).list()).single.messages.map((m) => m.role), ['user']);
    body.add(utf8.encode(delta('Par')));
    await Future<void>.delayed(const Duration(milliseconds: 30));
    await app.saveNow();
    expect((await ChatStore(dir).list()).single.messages.last.text, 'Par');
    await app.stop();
  });

  test('a chat deleted during its answer does not come back', () async {
    final app = await signedIn();
    final body = StreamController<List<int>>();
    chatBody = body.stream;
    app.send('Hi');
    body.add(utf8.encode(delta('Par')));
    await Future<void>.delayed(const Duration(milliseconds: 30));
    final answering = app.chat;
    await app.deleteChat(answering);
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(app.busy, isFalse);
    expect(app.chats, isEmpty);
    expect(identical(app.chat, answering), isFalse);
    expect(await ChatStore(dir).list(), isEmpty);
  });

  test('sign-out during an answer leaves no chat on the phone', () async {
    final app = await signedIn();
    final body = StreamController<List<int>>();
    chatBody = body.stream;
    app.send('Hi');
    body.add(utf8.encode(delta('Par')));
    await Future<void>.delayed(const Duration(milliseconds: 30));
    await app.signOut();
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(app.credential, isNull);
    expect(await ChatStore(dir).list(), isEmpty);
  });

  test('a network error has no exception text or server address', () async {
    final app = await signedIn();
    chatBody = Stream.error(const SocketException('Connection failed', osError: OSError('Network is unreachable', 7)));
    app.send('Hi');
    await idle(app);
    expect(app.error, startsWith('Cannot connect to CatChat. Check your network connection'));
    expect(app.error, isNot(contains('Exception')));
    expect(app.error, isNot(contains('errno')));
    expect(app.error, isNot(contains('montana.edu')));
  });

  test('an error shows, and the empty answer goes away', () async {
    final app = await signedIn();
    chatStatus = 500;
    chatBody = Stream.value(utf8.encode('{"error":{"message":"Model is down"}}'));
    app.send('Hi');
    await idle(app);
    // Plain words on the screen. The text of the server is in the problem log.
    expect(app.error, AppState.serviceProblem);
    // The log has the kind of the error, not the text of the server: that text can repeat the words of the student.
    expect(app.problems.errors.map((e) => e['text']), contains('CatChat answered with HTTP 500.'));
    expect(app.problems.errors.map((e) => e['text']).join(' '), isNot(contains('Model is down')));
    expect(app.chat.messages.map((m) => m.role), ['user']);
    expect(app.credential, isNotNull);
  });

  test('Try Again sends the failed question again, one time in the chat', () async {
    final app = await signedIn();
    expect(app.canRetry, isFalse);
    chatStatus = 500;
    chatBody = Stream.value(utf8.encode('{"error":{"message":"Model is down"}}'));
    app.send('Hi');
    await idle(app);
    expect(app.canRetry, isTrue);

    chatStatus = 200;
    chatBody = Stream.value(utf8.encode('${delta('Hello')}data: [DONE]\n'));
    await app.retry();
    await idle(app);
    expect(app.error, isNull);
    expect(app.canRetry, isFalse);
    expect(app.chat.messages.map((m) => '${m.role}:${m.text}'), ['user:Hi', 'assistant:Hello']);
    expect((chatRequests.last['messages'] as List).map((m) => m['content']).skip(1), ['Hi']);
    expect(app.chats.length, 1);
  });

  test('Try Again after an answer that stopped in the middle replaces the part that came', () async {
    final app = await signedIn();
    chatBody = Stream.fromIterable([utf8.encode('${delta('Par')}\n')]).asyncExpand((b) async* {
      yield b;
      throw const SocketException('Connection reset');
    });
    app.send('Hi');
    await idle(app);
    expect(app.chat.messages.map((m) => m.text), ['Hi', 'Par']);
    expect(app.canRetry, isTrue);

    chatBody = Stream.value(utf8.encode('${delta('Hello')}data: [DONE]\n'));
    await app.retry();
    await idle(app);
    expect(app.chat.messages.map((m) => m.text), ['Hi', 'Hello']);
  });

  test('no Try Again after Stop, after an answer, or in another chat', () async {
    final app = await signedIn();
    final body = StreamController<List<int>>();
    chatBody = body.stream;
    app.send('Hi');
    await Future<void>.delayed(const Duration(milliseconds: 20));
    await app.stop();
    expect(app.canRetry, isFalse);

    chatStatus = 500;
    chatBody = Stream.value(utf8.encode('{"error":{"message":"Model is down"}}'));
    app.send('Again');
    await idle(app);
    expect(app.canRetry, isTrue);
    app.newChat();
    expect(app.canRetry, isFalse);
    await app.retry();
    expect(app.chat.messages, isEmpty);
    expect(app.busy, isFalse);
  });

  test('send says if the question was sent', () async {
    final app = newApp();
    await app.load();
    expect(app.send('Hi'), isFalse);
    final signed = await signedIn();
    expect(signed.send('  '), isFalse);
    expect(signed.send('Hi'), isTrue);
    expect(signed.send('Again'), isFalse);
    await idle(signed);
    signed.model = null;
    expect(signed.send('No model list'), isFalse);
    expect(signed.error, contains('no model list'));
    expect(signed.chat.messages.length, 2);
  });

  test('a new key for the same student keeps the chats; a different student starts clean', () async {
    Credential key(String name) => Credential(key: 'sk-$name', expires: DateTime.now().add(const Duration(days: 100)), user: name);
    final app = newApp();
    await app.load();
    await app.signIn(key('n12a345_catai-mobile'));
    app.send('Hi');
    await idle(app);
    expect(app.chats.length, 1);

    await app.signIn(key('n12a345_catai-mobile-2'));
    expect(app.credential!.key, 'sk-n12a345_catai-mobile-2');
    expect(app.chats.length, 1);
    expect((await ChatStore(dir).list()).length, 1);

    // The same after a restart of the app.
    final again = newApp();
    await again.load();
    await again.signIn(key('n12a345_catai-mobile-3'));
    expect(again.chats.length, 1);

    await again.signIn(key('z98y765_catai-mobile'));
    expect(again.chats, isEmpty);
    expect(again.chat.messages, isEmpty);
    expect(await ChatStore(dir).list(), isEmpty);
  });

  test('a key that stops working gives the reason for the sign-in screen, and the chats stay', () async {
    final app = await signedIn();
    app.send('Hi');
    await idle(app);
    chatStatus = 401;
    app.send('Again');
    await idle(app);
    expect(app.credential, isNull);
    expect(app.notice, AppState.keyStopped);
    expect(app.chats.length, 1);
    await app.signIn(Credential(key: 'sk-b', expires: DateTime.now().add(const Duration(days: 100))));
    expect(app.notice, isNull);
    expect(app.chats.length, 1);
  });

  test('a chat that is too long for the model says so, with no Try Again', () async {
    final app = await signedIn();
    chatStatus = 400;
    chatBody = Stream.value(utf8.encode('{"error":{"message":"This model\'s maximum context length is 32768 tokens. However, you requested 40000 tokens."}}'));
    app.send('Hi');
    await idle(app);
    expect(app.error, AppState.chatTooLong);
    expect(app.canRetry, isFalse);
  });

  test('Regenerate asks the last question again and replaces the answer', () async {
    final app = await signedIn();
    expect(app.canAskAgain, isFalse);
    expect(app.askAgain(), isFalse);
    app.send('Hi');
    await idle(app);
    app.send('And you?');
    await idle(app);
    expect(app.lastQuestion!.text, 'And you?');

    chatBody = Stream.value(utf8.encode('${delta('Better')}data: [DONE]\n'));
    expect(app.askAgain(), isTrue);
    expect(app.canAskAgain, isFalse);
    await idle(app);
    expect(app.chat.messages.map((m) => m.text), ['Hi', 'Hello', 'And you?', 'Better']);
    expect((chatRequests.last['messages'] as List).map((m) => m['content']).skip(1), ['Hi', 'Hello', 'And you?']);
    expect((await ChatStore(dir).list()).single.messages.length, 4);
  });

  test('Edit asks the last question with new text', () async {
    final app = await signedIn();
    app.send('Hi');
    await idle(app);
    chatBody = Stream.value(utf8.encode('${delta('Fine')}data: [DONE]\n'));
    expect(app.askAgain('   '), isFalse);
    expect(app.askAgain('  How are you?  '), isTrue);
    await idle(app);
    expect(app.chat.messages.map((m) => m.text), ['How are you?', 'Fine']);
    expect(app.chats.single.title, 'How are you?');
  });

  test('with no model list, ask again changes nothing in the chat', () async {
    final app = await signedIn();
    app.send('Hi');
    await idle(app);
    app.model = null;
    expect(app.askAgain('New text'), isFalse);
    expect(app.chat.messages.map((m) => m.text), ['Hi', 'Hello']);
  });

  test('after a start with no network, the model list comes with the first answer', () async {
    final first = await signedIn();
    await first.selectModel('Qwen3.8-27B');
    modelsDown = true;
    addTearDown(() => modelsDown = false);
    final app = newApp();
    await app.load();
    expect(app.models, isEmpty);
    expect(app.model, 'Qwen3.8-27B');
    expect(app.error, startsWith('Cannot connect'));

    // A quiet try that fails shows no new error.
    app.error = null;
    app.refreshModelsIfMissing();
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(app.error, isNull);
    expect(app.models, isEmpty);

    modelsDown = false;
    app.send('Hi');
    await idle(app);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(app.models, isNotEmpty);
    expect(app.model, 'Qwen3.8-27B');
  });

  test('new chat, open chat, and delete chat', () async {
    final app = await signedIn();
    app.send('First');
    await idle(app);
    final first = app.chat;
    app.newChat();
    expect(app.chat.messages, isEmpty);
    expect(app.chats, [first]);
    app.openChat(first);
    expect(app.chat, first);
    await app.deleteChat(first);
    expect(app.chats, isEmpty);
    expect(app.chat.messages, isEmpty);
    expect(await ChatStore(dir).list(), isEmpty);
  });

  test('sign-out removes the key, the model, and the chats', () async {
    final app = await signedIn();
    app.send('First');
    await idle(app);
    await app.signOut();
    expect(app.credential, isNull);
    expect(secrets.values, isEmpty);
    expect(app.chats, isEmpty);
    expect(await ChatStore(dir).list(), isEmpty);
  });

  test('a long first message gives a short chat name', () {
    final chat = Chat.create()..messages.add(Message('user', 'word ' * 30));
    // The name ends at the end of a word.
    expect(chat.title, '${'word ' * 9}word...');
    expect((Chat.create()..messages.add(Message('user', 'x' * 80))).title.length, 53);
    expect(Chat.create().title, 'New Chat');
    final copy = Chat.decode(chat.encode());
    expect([copy.id, copy.messages.single.text], [chat.id, chat.messages.single.text]);
  });

  group('demo mode', () {
    // The replies of CatChat, one for each request. The test reads the requests from chatRequests.
    late List<String> replies;

    AppState demoApp({bool demo = true}) => AppState(
      secrets: secrets,
      store: ChatStore(dir),
      demo: demo,
      assets: (path) => File(path).readAsString(),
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
        chatRequests.add(jsonDecode(await body.bytesToString()) as Map<String, dynamic>);
        return http.StreamedResponse(Stream.value(utf8.encode(replies.removeAt(0))), 200);
      }),
    );

    String toolCall(String name, Map<String, dynamic> args) =>
        'data: ${jsonEncode({
          'choices': [
            {
              'delta': {
                'tool_calls': [
                  {
                    'index': 0,
                    'id': 'call_1',
                    'function': {'name': name, 'arguments': jsonEncode(args)},
                  },
                ],
              },
            },
          ],
        })}\ndata: [DONE]\n';

    Future<AppState> start({bool demo = true}) async {
      final app = demoApp(demo: demo);
      await app.load();
      await app.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100))));
      return app;
    }

    test('the model calls a mock tool, the app runs it, and the answer comes', () async {
      replies = [
        toolCall('catalog_search', {'term': 'Spring 2027', 'subject': 'CSCI'}),
        '${delta('Six classes.')}data: [DONE]\n',
      ];
      final app = await start();
      app.send('What classes in computer science are offered next spring?');
      await idle(app);

      final answer = app.chat.messages.last;
      expect(answer.text, 'Six classes.');
      expect(answer.lookups, ['class catalog (Spring 2027, CSCI)']);
      expect(app.error, isNull);

      // The first request has the tools and the demo prompt.
      expect((chatRequests.first['tools'] as List).length, DemoTools.specs.length);
      expect(chatRequests.first['messages'][0]['content'], contains('DEMO MODE'));
      // The second request has the tool call and the tool result with the mock data.
      final second = chatRequests[1]['messages'] as List;
      expect([for (final m in second) m['role']], ['system', 'user', 'assistant', 'tool']);
      expect(second[2]['tool_calls'][0]['function']['name'], 'catalog_search');
      expect(second[3]['tool_call_id'], 'call_1');
      expect(second[3]['content'], startsWith('MOCK DATA'));
      expect(second[3]['content'], contains('CSCI 468'));

      // The lookup rows are saved with the chat. The tool results are not.
      // The save at the end of the answer is not awaited by the app: wait for it, then read the file.
      await app.saveNow();
      final saved = (await ChatStore(dir).list()).single;
      expect(saved.messages.last.lookups, ['class catalog (Spring 2027, CSCI)']);
      expect(saved.messages.length, 2);
    });

    test('empty lines before a tool call and at the start of the answer go away', () async {
      replies = ['${delta('\n\n')}${toolCall('campus_activities', {})}', '${delta('\n')}${delta('  \nWednesday: trivia.')}data: [DONE]\n'];
      final app = await start();
      app.send('Activities?');
      await idle(app);
      expect(app.chat.messages.last.text, 'Wednesday: trivia.');
    });

    test('text before a tool call stays, and two rounds of tools work', () async {
      replies = [
        '${delta('Let me check.')}${toolCall('campus_activities', {'category': 'Arts'})}',
        toolCall('formal_verification_paths', {}),
        '${delta('Here it is.')}data: [DONE]\n',
      ];
      final app = await start();
      app.send('Activities and verification?');
      await idle(app);
      expect(app.chat.messages.last.text, 'Let me check.\n\nHere it is.');
      expect(app.chat.messages.last.lookups, ['campus activities (Arts)', 'formal verification classes and labs']);
      expect(chatRequests.length, 3);
      expect(chatRequests[1]['messages'][2]['content'], 'Let me check.');
    });

    test('the app stops after too many rounds of tool calls', () async {
      replies = List.filled(10, toolCall('campus_activities', {}), growable: true);
      final app = await start();
      app.send('Activities?');
      await idle(app);
      expect(chatRequests.length, AppState.maxToolRounds);
      expect(app.error, contains('too many times'));
      expect(app.busy, isFalse);
    });

    test('a normal build sends no tools and does not run tool calls', () async {
      replies = ['${delta('Hello')}${toolCall('campus_activities', {})}'];
      final app = await start(demo: false);
      app.send('Hi');
      await idle(app);
      expect(chatRequests.single.containsKey('tools'), isFalse);
      expect(chatRequests.single['messages'][0]['content'], isNot(contains('DEMO')));
      expect(app.chat.messages.last.lookups, isEmpty);
      expect(app.demoTools, isNull);
    });

    final planCall = {
      'terms': [
        {
          'term': 'Spring 2027',
          'courses': ['CSCI 460', 'CSCI 468'],
        },
      ],
    };

    Future<void> untilWaiting(AppState app) async {
      for (var i = 0; i < 200 && !app.waitingForPlan; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
    }

    test('submit_plan waits for the student, then sends the plan', () async {
      replies = [toolCall('submit_plan', planCall), '${delta('The plan is with your advisor.')}data: [DONE]\n'];
      final app = await start();
      app.send('Send it.');
      await untilWaiting(app);
      expect(app.waitingForPlan, isTrue);
      expect(app.busy, isTrue);
      expect(app.chat.messages.last.plan!['status'], 'pending');
      expect(chatRequests.length, 1);

      app.answerPlan(true);
      await idle(app);
      final answer = app.chat.messages.last;
      expect(answer.plan!['status'], 'sent');
      expect(answer.text, 'The plan is with your advisor.');
      expect(answer.lookups, ['plan for the advisor (sent)']);
      final tool = (chatRequests[1]['messages'] as List).last;
      expect(tool['content'], contains('"submitted":true'));
      // The card is saved with the chat.
      // The save at the end of the answer is not awaited by the app: wait for it, then read the file.
      await app.saveNow();
      final saved = (await ChatStore(dir).list()).single.messages.last.plan!;
      expect([saved['status'], saved['confirmation']], ['sent', answer.plan!['confirmation']]);
    });

    test('"Not now" on the plan card tells the model that the plan was not sent', () async {
      replies = [toolCall('submit_plan', planCall), '${delta('What do you want to change?')}data: [DONE]\n'];
      final app = await start();
      app.send('Send it.');
      await untilWaiting(app);
      app.answerPlan(false);
      await idle(app);
      expect(app.chat.messages.last.plan!['status'], 'declined');
      expect((chatRequests[1]['messages'] as List).last['content'], contains('chose not to send the plan yet'));
    });

    test('Stop while the plan card waits gives "Not sent", and the card stays', () async {
      replies = [toolCall('submit_plan', planCall)];
      final app = await start();
      app.send('Send it.');
      await untilWaiting(app);
      app.stop();
      await idle(app);
      expect(app.waitingForPlan, isFalse);
      expect(app.busy, isFalse);
      expect(app.chat.messages.last.plan!['status'], 'declined');
      expect(chatRequests.length, 1);
      expect(app.error, isNull);
    });
  });
}
