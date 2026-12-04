package edu.montana.catai

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        // lib/sign_in_keep_alive.dart
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "catai/sign_in_keep_alive").setMethodCallHandler { call, result ->
            when (call.method) {
                "start" -> {
                    SignInKeepAliveService.start(applicationContext)
                    result.success(null)
                }
                "stop" -> {
                    SignInKeepAliveService.stop(applicationContext)
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
        // lib/answer_keep_alive.dart
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "catai/answer_keep_alive").setMethodCallHandler { call, result ->
            when (call.method) {
                "start" -> {
                    AnswerKeepAliveService.start(applicationContext)
                    result.success(null)
                }
                "stop" -> {
                    AnswerKeepAliveService.stop(applicationContext)
                    result.success(null)
                }
                "sdk" -> result.success(android.os.Build.VERSION.SDK_INT)
                else -> result.notImplemented()
            }
        }
    }
}
