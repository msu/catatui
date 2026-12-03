import 'dart:async';
import 'dart:convert';

import 'package:catai/api.dart';
import 'package:catai/config.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

http.StreamedResponse sse(List<String> lines, [int status = 200]) => http.StreamedResponse(Stream.value(utf8.encode(lines.join('\n'))), status);

String delta(Map<String, dynamic> d) =>
    'data: ${jsonEncode({
      'choices': [
        {'delta': d},
      ],
    })}';

void main() {
  test('a line of the stream that is not an object has no text and is no error', () {
    for (final line in ['data: 1', 'data: "ping"', 'data: null', 'data: {"choices":[1]}', 'data: {"choices":[{"delta":7}]}', ': keep-alive']) {
      expect(deltaFrom(line), isNull, reason: line);
    }
    expect(deltaFrom('data: {"choices":[{"delta":{"content":"Hi"}}]}'), 'Hi');
  });

  test('deltaFrom reads one line of the stream', () {
    expect(deltaFrom(delta({'content': 'Hi'})), 'Hi');
    expect(deltaFrom(delta({'role': 'assistant'})), isNull);
    expect(deltaFrom(delta({'reasoning_content': 'hmm'})), isNull);
    expect(deltaFrom('data: [DONE]'), '');
    expect(deltaFrom(''), isNull);
    expect(deltaFrom(': keep-alive'), isNull);
    expect(deltaFrom('data: {broken'), isNull);
    expect(() => deltaFrom('data: {"error":{"message":"overloaded"}}'), throwsA(isA<ApiError>()));
  });

  test('models sends the key and hides models', () async {
    final api = CatChat(
      MockClient((req) async {
        expect(req.headers['Authorization'], 'Bearer sk-a');
        return http.Response(
          jsonEncode({
            'data': [
              {'id': 'Qwen3.8-27B'},
              {'id': 'haiku'},
            ],
          }),
          200,
        );
      }),
    );
    expect(await api.models('sk-a'), ['Qwen3.8-27B']);
  });

  test('models: 401 is Unauthorized', () {
    final api = CatChat(MockClient((_) async => http.Response('', 401)));
    expect(() => api.models('sk-a'), throwsA(isA<Unauthorized>()));
  });

  test('chat sends the request and gives the answer parts', () async {
    late Map<String, dynamic> sent;
    final api = CatChat(
      MockClient.streaming((req, body) async {
        expect(req.url.toString(), '$catchatApi/v1/chat/completions');
        expect(req.headers['Authorization'], 'Bearer sk-a');
        sent = jsonDecode(await body.bytesToString()) as Map<String, dynamic>;
        return sse([
          delta({'role': 'assistant'}),
          '',
          delta({'reasoning_content': 'think'}),
          delta({'content': 'Hel'}),
          delta({'content': 'lo'}),
          'data: [DONE]',
          delta({'content': 'late'}),
        ]);
      }),
    );
    final parts = await api
        .chat(
          key: 'sk-a',
          model: 'm',
          messages: [
            {'role': 'user', 'content': 'Hi'},
          ],
        )
        .toList();
    expect([for (final p in parts) (p as TextEvent).text], ['Hel', 'lo']);
    expect(sent, {
      'model': 'm',
      'messages': [
        {'role': 'user', 'content': 'Hi'},
      ],
      'stream': true,
    });
  });

  test('chat: 401 is Unauthorized, and other errors give the LiteLLM message', () {
    final denied = CatChat(MockClient.streaming((_, _) async => sse([], 401)));
    expect(denied.chat(key: 'k', model: 'm', messages: []).toList(), throwsA(isA<Unauthorized>()));
    final failed = CatChat(MockClient.streaming((_, _) async => sse(['{"error":{"message":"Budget exceeded"}}'], 429)));
    expect(
      failed.chat(key: 'k', model: 'm', messages: []).toList(),
      throwsA(isA<ApiError>().having((e) => e.message, 'message', 'CatChat error (HTTP 429): Budget exceeded')),
    );
  });

  String toolDelta(List<Map<String, dynamic>> calls) =>
      'data: ${jsonEncode({
        'choices': [
          {
            'delta': {'tool_calls': calls},
          },
        ],
      })}';

  test('ToolCallParts joins the parts of a call, as OpenAI sends them', () {
    final parts = ToolCallParts()
      ..add(
        toolDelta([
          {
            'index': 0,
            'id': 'call_a',
            'type': 'function',
            'function': {'name': 'catalog_search', 'arguments': ''},
          },
        ]),
      )
      ..add(
        toolDelta([
          {
            'index': 0,
            'function': {'arguments': '{"term":"Spring'},
          },
        ]),
      )
      ..add(
        toolDelta([
          {
            'index': 0,
            'function': {'arguments': ' 2027"}'},
          },
          {
            'index': 1,
            'id': 'call_b',
            'function': {'name': 'campus_activities', 'arguments': '{}'},
          },
        ]),
      )
      ..add('data: [DONE]')
      ..add(delta({'content': 'no tool_calls here'}));
    expect(parts.isNotEmpty, isTrue);
    final calls = parts.take();
    expect([for (final c in calls) '${c.id} ${c.name} ${c.args}'], ['call_a catalog_search {term: Spring 2027}', 'call_b campus_activities {}']);
    expect(parts.isNotEmpty, isFalse);
  });

  test('ToolCallParts accepts a full call in one part, with an object as arguments and no id', () {
    final parts = ToolCallParts()
      ..add(
        toolDelta([
          {
            'function': {
              'name': 'campus_activities',
              'arguments': {'category': 'Arts'},
            },
          },
        ]),
      );
    final call = parts.take().single;
    expect(
      [call.id, call.name, call.args],
      [
        'call_0',
        'campus_activities',
        {'category': 'Arts'},
      ],
    );
    expect(ToolCall('x', 'y', 'not json').args, isEmpty);
    expect(ToolCall('x', 'y', '').toJson()['function'], {'name': 'y', 'arguments': '{}'});
  });

  test('chat sends the tools and gives the tool calls at the end', () async {
    late Map<String, dynamic> sent;
    final api = CatChat(
      MockClient.streaming((req, body) async {
        sent = jsonDecode(await body.bytesToString()) as Map<String, dynamic>;
        return sse([
          delta({'content': 'One moment.'}),
          toolDelta([
            {
              'index': 0,
              'id': 'call_a',
              'function': {'name': 'campus_activities', 'arguments': '{}'},
            },
          ]),
          'data: [DONE]',
        ]);
      }),
    );
    final tools = [
      {
        'type': 'function',
        'function': {'name': 'campus_activities'},
      },
    ];
    final events = await api.chat(key: 'k', model: 'm', messages: [], tools: tools).toList();
    expect(sent['tools'], tools);
    expect((events.first as TextEvent).text, 'One moment.');
    expect((events.last as ToolCallsEvent).calls.single.name, 'campus_activities');

    // With no tools, the request has no "tools" field.
    await api.chat(key: 'k', model: 'm', messages: []).toList();
    expect(sent.containsKey('tools'), isFalse);
  });

  test('chat stops with an error when CatChat does not start to answer in time', () async {
    final never = Completer<http.StreamedResponse>();
    final api = CatChat(MockClient.streaming((_, _) => never.future), chatTimeout: const Duration(milliseconds: 40));
    await expectLater(
      api.chat(key: 'k', model: 'm', messages: []).toList(),
      throwsA(isA<ApiError>().having((e) => e.message, 'message', CatChat.timeoutMessage)),
    );
  });

  test('chat stops with an error when the answer stops in the middle, and the part that came stays', () async {
    final body = StreamController<List<int>>();
    addTearDown(body.close);
    final api = CatChat(MockClient.streaming((_, _) async => http.StreamedResponse(body.stream, 200)), chatTimeout: const Duration(milliseconds: 60));
    final parts = <String>[];
    Object? error;
    final done = Completer<void>();
    api.chat(key: 'k', model: 'm', messages: []).listen((e) => parts.add((e as TextEvent).text), onError: (Object e) => error = e, onDone: done.complete);
    body.add(utf8.encode('${delta({'content': 'Par'})}\n'));
    await done.future;
    expect(parts, ['Par']);
    expect(error, isA<ApiError>().having((e) => e.message, 'message', CatChat.timeoutMessage));
    // The connection is closed.
    expect(body.hasListener, isFalse);
  });

  test('chat: lines that come in time keep a slow answer alive, also lines with no text', () async {
    final body = StreamController<List<int>>();
    final api = CatChat(MockClient.streaming((_, _) async => http.StreamedResponse(body.stream, 200)), chatTimeout: const Duration(milliseconds: 80));
    final answer = api.chat(key: 'k', model: 'm', messages: []).toList();
    for (final line in [
      ': keep-alive',
      delta({'reasoning_content': 'hmm'}),
      delta({'content': 'Hi'}),
      ': keep-alive',
      'data: [DONE]',
    ]) {
      await Future<void>.delayed(const Duration(milliseconds: 40));
      body.add(utf8.encode('$line\n'));
    }
    expect((await answer).map((e) => (e as TextEvent).text), ['Hi']);
    await body.close();
  });

  test('chat: no timeout error after Stop', () async {
    final never = Completer<http.StreamedResponse>();
    final api = CatChat(MockClient.streaming((_, _) => never.future), chatTimeout: const Duration(milliseconds: 30));
    Object? error;
    final listening = api.chat(key: 'k', model: 'm', messages: []).listen(null, onError: (Object e) => error = e);
    await listening.cancel();
    await Future<void>.delayed(const Duration(milliseconds: 80));
    expect(error, isNull);
  });
}
