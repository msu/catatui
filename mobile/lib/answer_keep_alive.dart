// Keeps an answer coming while catai is not on the screen. Without this the phone freezes the app after a few
// seconds, the stream ends, and the answer stops in its middle. See src/md/features/mobile.md, "Background".
//
// Android: a foreground service of the type shortService (AnswerKeepAliveService.kt), started when the app leaves
// the screen while an answer comes. Android gives it about 3 minutes.
// iOS: a background task (AppDelegate.swift), started with each answer, as Apple asks. iOS gives it about 30 seconds.
// After that time the answer stops as before, with the mark "stopped early" and the Continue button.

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

const answerKeepAliveChannel = MethodChannel('catai/answer_keep_alive');

bool get _android => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
bool get _ios => !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

// A failure must not stop the answer: without the keep-alive the answer can still come.
Future<void> _call(String method) async {
  try {
    await answerKeepAliveChannel.invokeMethod<void>(method);
  } catch (_) {}
}

// An answer starts (true) or ends (false).
Future<void> answerKeepAliveBusy(bool busy) async {
  if (busy ? _ios : (_ios || _android)) await _call(busy ? 'start' : 'stop');
}

// The app leaves the screen (true) or comes back (false). [busy]: an answer comes now.
Future<void> answerKeepAliveHidden(bool hidden, {required bool busy}) async {
  if (!_android) return;
  if (hidden && busy) await _call('start');
  if (!hidden) await _call('stop');
}

// The version of Android (the SDK number), or null on another phone or when the phone does not say.
Future<int?> readAndroidSdk() async {
  if (!_android) return null;
  try {
    return await answerKeepAliveChannel.invokeMethod<int>('sdk');
  } catch (_) {
    return null;
  }
}
