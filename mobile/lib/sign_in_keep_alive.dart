// Android: a foreground service (SignInKeepAliveService.kt) runs while the MSU sign-in tab is open, because Android
// freezes the app behind Chrome and a frozen app cannot answer the App Connect redirect to 127.0.0.1. iOS does not
// freeze the app during the sign-in sheet, so there it does nothing. See src/md/features/mobile.md.

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

const signInKeepAliveChannel = MethodChannel('catai/sign_in_keep_alive');

// A failure must not stop the sign-in: without the service the sign-in can still work on many phones.
Future<void> signInKeepAlive(bool on) async {
  if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
  try {
    await signInKeepAliveChannel.invokeMethod<void>(on ? 'start' : 'stop');
  } catch (_) {}
}
