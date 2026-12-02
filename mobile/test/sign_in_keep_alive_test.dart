import 'package:catai/sign_in_keep_alive.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final calls = <String>[];

  setUp(() {
    calls.clear();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(signInKeepAliveChannel, (call) async {
      calls.add(call.method);
      return null;
    });
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(signInKeepAliveChannel, null);
    debugDefaultTargetPlatformOverride = null;
  });

  test('on Android, start and stop reach the foreground service', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    await signInKeepAlive(true);
    await signInKeepAlive(false);
    expect(calls, ['start', 'stop']);
  });

  test('on iOS, nothing is called', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    await signInKeepAlive(true);
    await signInKeepAlive(false);
    expect(calls, isEmpty);
  });

  test('a failing service does not stop the sign-in', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      signInKeepAliveChannel,
      (_) async => throw PlatformException(code: 'x'),
    );
    await signInKeepAlive(true);
  });
}
