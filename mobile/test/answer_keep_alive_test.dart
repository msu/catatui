// The keep-alive for an answer while the app is not on the screen: the calls to the phone, for each platform.

import 'package:catai/answer_keep_alive.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final calls = <String>[];
  var fail = false;

  setUp(() {
    calls.clear();
    fail = false;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(answerKeepAliveChannel, (call) async {
      calls.add(call.method);
      if (fail) throw PlatformException(code: 'no');
      return null;
    });
  });
  tearDown(() => debugDefaultTargetPlatformOverride = null);

  test('Android: the service starts when the app leaves the screen while an answer comes', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    // No notification for each question: the start of an answer does nothing.
    await answerKeepAliveBusy(true);
    expect(calls, isEmpty);
    await answerKeepAliveHidden(true, busy: false);
    expect(calls, isEmpty);
    await answerKeepAliveHidden(true, busy: true);
    expect(calls, ['start']);
    // The answer ends off the screen, then the student comes back.
    await answerKeepAliveBusy(false);
    await answerKeepAliveHidden(false, busy: false);
    expect(calls, ['start', 'stop', 'stop']);
  });

  test('iOS: the background task starts with the answer and ends with it', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    await answerKeepAliveBusy(true);
    await answerKeepAliveHidden(true, busy: true);
    await answerKeepAliveHidden(false, busy: true);
    await answerKeepAliveBusy(false);
    expect(calls, ['start', 'stop']);
  });

  test('a failure of the phone does not stop the answer', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    fail = true;
    await answerKeepAliveHidden(true, busy: true);
    await answerKeepAliveBusy(false);
    expect(calls, ['start', 'stop']);
  });
}
