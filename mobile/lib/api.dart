// The CatChat API (LiteLLM, OpenAI format): the model list and the chat with streaming.

import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'config.dart';

// CatChat did not accept the key (HTTP 401). The student must sign in again.
class Unauthorized implements Exception {
  @override
  String toString() => 'Your CatChat key does not work. Sign in again.';
}

class ApiError implements Exception {
  ApiError(this.message, {this.status});
  final String message;
  // The HTTP status, when the error is an answer of CatChat.
  final int? status;
  @override
  String toString() => message;
}

final _finishReason = RegExp(r'"finish_reason"\s*:\s*"([a-z_]+)"');

// The times of one chat request, for Diagnostics. It has no text of the student and no key.
class RequestTrace {
  RequestTrace(this.model);
  final String model;
  final _clock = Stopwatch()..start();

  int get elapsedMs => _clock.elapsedMilliseconds;
  // The HTTP status, and the time until the server answered with it.
  int? status;
  int? headersMs;
  // The time until the first text of the answer.
  int? firstTextMs;
  // The number of the request at CatChat (x-litellm-call-id), so that MSU can find it in the server log.
  String? callId;
  int lines = 0;
  // Why the model ended the answer: "stop", or "length" when it reached its limit.
  String? finishReason;
  // The stream said that the answer is complete (a finish reason, or the [DONE] line). False after a stream
  // that only closed: a proxy can close a stream in the middle of an answer with no error.
  bool ended = false;
  bool timedOut = false;
}

class CatChat {
  CatChat(this.client, {this.chatTimeout = const Duration(minutes: 3)});
  final http.Client client;

  // The chat stops with an error when CatChat sends nothing for this time: no start of the answer, or no next line.
  // The model can think for a long time, but CatChat sends lines while it thinks.
  // 3 minutes: when a model is busy, the start of an answer was seen to take 1 minute 40 seconds.
  final Duration chatTimeout;
  static const timeoutMessage = 'CatChat did not answer in time. Try again.';

  Map<String, String> _headers(String key) => {'Authorization': 'Bearer $key', 'Content-Type': 'application/json'};

  Future<List<String>> models(String key) async {
    final res = await client.get(Uri.parse('$catchatApi/v1/models'), headers: _headers(key)).timeout(const Duration(seconds: 15));
    if (res.statusCode == 401) throw Unauthorized();
    if (res.statusCode != 200) throw ApiError('CatChat did not return a model list (HTTP ${res.statusCode}).', status: res.statusCode);
    final data = (jsonDecode(res.body) as Map<String, dynamic>)['data'] as List<dynamic>;
    return visibleModels(data.map((m) => (m as Map<String, dynamic>)['id'] as String));
  }

  // The answer, one part at a time: text parts, and at the end the tool calls of the model (if it made any).
  // To stop, cancel the subscription: this closes the connection at once.
  // The thinking of the model (reasoning_content) is not in the stream.
  Stream<ChatEvent> chat({
    required String key,
    required String model,
    required List<Map<String, dynamic>> messages,
    List<Map<String, dynamic>>? tools,
    RequestTrace? trace,
  }) {
    StreamSubscription<String>? lines;
    var cancelled = false;
    final calls = ToolCallParts();
    late final StreamController<ChatEvent> out;
    // Ends a request that has no response yet. After the response starts, the cancel of [lines] closes the connection.
    final abort = Completer<void>();
    Timer? idle;

    void abortRequest() {
      if (lines == null && !abort.isCompleted) abort.complete();
    }

    // Starts the wait for the next sign of life from CatChat.
    void wait() {
      idle?.cancel();
      idle = Timer(chatTimeout, () {
        if (cancelled || out.isClosed) return;
        trace?.timedOut = true;
        cancelled = true;
        abortRequest();
        lines?.cancel();
        out.addError(ApiError(timeoutMessage));
        out.close();
      });
    }

    void finish() {
      idle?.cancel();
      if (out.isClosed) return;
      if (calls.isNotEmpty) out.add(ToolCallsEvent(calls.take()));
      out.close();
    }

    Future<void> run() async {
      try {
        wait();
        final req = http.AbortableRequest('POST', Uri.parse('$catchatApi/v1/chat/completions'), abortTrigger: abort.future)
          ..headers.addAll(_headers(key))
          ..body = jsonEncode({'model': model, 'messages': messages, 'stream': true, if (tools != null && tools.isNotEmpty) 'tools': tools});
        final res = await client.send(req);
        trace
          ?..status = res.statusCode
          ..headersMs = trace.elapsedMs
          ..callId = res.headers['x-litellm-call-id'];
        if (cancelled) {
          res.stream.listen(null).cancel();
          return;
        }
        if (res.statusCode == 401) throw Unauthorized();
        if (res.statusCode != 200) throw ApiError(errorMessage(res.statusCode, await res.stream.bytesToString()), status: res.statusCode);
        lines = res.stream
            .transform(utf8.decoder)
            .transform(const LineSplitter())
            .listen(
              (line) {
                wait();
                trace?.lines++;
                if (trace != null && line.contains('finish_reason')) trace.finishReason = _finishReason.firstMatch(line)?[1] ?? trace.finishReason;
                if (trace != null && (trace.finishReason != null || line.contains('[DONE]'))) trace.ended = true;
                try {
                  calls.add(line);
                  final part = deltaFrom(line);
                  if (part == null) return;
                  if (part.isEmpty) {
                    lines?.cancel();
                    finish();
                  } else {
                    trace?.firstTextMs ??= trace.elapsedMs;
                    out.add(TextEvent(part));
                  }
                } catch (e, s) {
                  idle?.cancel();
                  lines?.cancel();
                  out.addError(e, s);
                  out.close();
                }
              },
              onError: (Object e, StackTrace s) {
                idle?.cancel();
                if (out.isClosed) return;
                out.addError(e, s);
                out.close();
              },
              onDone: finish,
              cancelOnError: true,
            );
      } catch (e, s) {
        if (cancelled) return;
        idle?.cancel();
        out.addError(e, s);
        out.close();
      }
    }

    out = StreamController<ChatEvent>(
      onListen: run,
      onCancel: () {
        cancelled = true;
        idle?.cancel();
        abortRequest();
        return lines?.cancel();
      },
    );
    return out.stream;
  }
}

// One part of the answer stream.
sealed class ChatEvent {}

class TextEvent extends ChatEvent {
  TextEvent(this.text);
  final String text;
}

// The model asks the app to run tools. This comes one time, at the end of the stream.
class ToolCallsEvent extends ChatEvent {
  ToolCallsEvent(this.calls);
  final List<ToolCall> calls;
}

class ToolCall {
  ToolCall(this.id, this.name, this.arguments);
  final String id;
  final String name;
  // The arguments as JSON text.
  final String arguments;

  // The arguments as a map. Text that is not a JSON object gives an empty map.
  Map<String, dynamic> get args {
    try {
      final j = jsonDecode(arguments.isEmpty ? '{}' : arguments);
      return j is Map<String, dynamic> ? j : {};
    } on FormatException {
      return {};
    }
  }

  // The form of the call in the assistant message that goes back to CatChat.
  Map<String, dynamic> toJson() => {
    'id': id,
    'type': 'function',
    'function': {'name': name, 'arguments': arguments.isEmpty ? '{}' : arguments},
  };
}

// Collects the tool calls from the lines of the stream. OpenAI sends the name first and the arguments in parts,
// with an index for each call. Some servers send the full call in one part, with the arguments as an object and no id.
class ToolCallParts {
  final _ids = <int, String>{};
  final _names = <int, String>{};
  final _arguments = <int, StringBuffer>{};

  bool get isNotEmpty => _names.isNotEmpty;

  void add(String line) {
    if (!line.startsWith('data:')) return;
    final data = line.substring(5).trim();
    if (data == '[DONE]' || !data.contains('tool_calls')) return;
    final Object? j;
    try {
      j = jsonDecode(data);
    } on FormatException {
      return;
    }
    if (j is! Map<String, dynamic>) return;
    final choices = j['choices'];
    if (choices is! List || choices.isEmpty) return;
    final first = choices.first;
    final delta = first is Map<String, dynamic> ? first['delta'] : null;
    final parts = delta is Map<String, dynamic> ? delta['tool_calls'] : null;
    if (parts is! List) return;
    for (var n = 0; n < parts.length; n++) {
      final part = parts[n];
      if (part is! Map<String, dynamic>) continue;
      final index = part['index'] is int ? part['index'] as int : n;
      final id = part['id'];
      if (id is String && id.isNotEmpty) _ids[index] = id;
      final function = part['function'];
      if (function is! Map<String, dynamic>) continue;
      final name = function['name'];
      if (name is String && name.isNotEmpty) _names[index] = name;
      final arguments = function['arguments'];
      final buffer = _arguments.putIfAbsent(index, StringBuffer.new);
      if (arguments is String) {
        buffer.write(arguments);
      } else if (arguments is Map) {
        buffer.write(jsonEncode(arguments));
      }
    }
  }

  // The complete calls, in index order. Then the collector is empty.
  List<ToolCall> take() {
    final indexes = _names.keys.toList()..sort();
    final calls = [for (final i in indexes) ToolCall(_ids[i] ?? 'call_$i', _names[i]!, _arguments[i]?.toString() ?? '')];
    _ids.clear();
    _names.clear();
    _arguments.clear();
    return calls;
  }
}

// One line of the event stream. Null: no text in this line. Empty: the stream is complete.
String? deltaFrom(String line) {
  if (!line.startsWith('data:')) return null;
  final data = line.substring(5).trim();
  if (data == '[DONE]') return '';
  try {
    // A line that is not an object ("data: 1", a ping) has no text. It must not end the answer with an error.
    final j = jsonDecode(data);
    if (j is! Map<String, dynamic>) return null;
    final error = j['error'];
    if (error != null) throw ApiError('CatChat error: ${error is Map ? error['message'] : error}');
    final choices = j['choices'];
    if (choices is! List || choices.isEmpty) return null;
    final first = choices.first;
    final delta = first is Map<String, dynamic> ? first['delta'] : null;
    final content = delta is Map<String, dynamic> ? delta['content'] : null;
    return content is String && content.isNotEmpty ? content : null;
  } on FormatException {
    return null;
  }
}

// The message from a LiteLLM error body, or the start of the body.
String errorMessage(int status, String body) {
  var text = body;
  try {
    final error = (jsonDecode(body) as Map<String, dynamic>)['error'];
    if (error is Map && error['message'] is String) text = error['message'] as String;
  } catch (_) {}
  if (text.length > 300) text = '${text.substring(0, 300)}...';
  return 'CatChat error (HTTP $status): $text';
}
