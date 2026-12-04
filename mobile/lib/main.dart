// catai for phones: a CatChat chat client for MSU students. See src/md/features/mobile.md.

import 'dart:io';
import 'dart:ui';

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';

import 'answer_keep_alive.dart';
import 'app_state.dart';
import 'chat_screen.dart';
import 'chats.dart';
import 'diagnostics.dart';
import 'feedback.dart';
import 'markdown.dart' show androidSdk;
import 'sign_in_screen.dart';
import 'theme.dart';

// The Keychain on iOS and the Keystore on Android.
class PhoneSecrets implements Secrets {
  static const _storage = FlutterSecureStorage();

  @override
  Future<String?> read(String name) => _storage.read(key: name);
  @override
  Future<void> write(String name, String value) => _storage.write(key: name, value: value);
  @override
  Future<void> delete(String name) => _storage.delete(key: name);
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  readAndroidSdk().then((sdk) => androidSdk = sdk);
  final Directory documents;
  try {
    documents = await getApplicationDocumentsDirectory().timeout(const Duration(seconds: 10));
  } catch (e) {
    // With no folder for its files the app cannot work. A screen says so: not an empty start screen for ever.
    runApp(StartProblemApp(detail: '${e.runtimeType}', retry: main));
    return;
  }
  final app = AppState(
    secrets: PhoneSecrets(),
    store: ChatStore(Directory('${documents.path}/chats')),
    client: http.Client(),
    problems: ProblemLog(File('${documents.path}/problems.json')),
    requests: RequestLog(File('${documents.path}/requests.json')),
  );
  // An error that the code did not expect goes in the problem log, so that Report a Problem has it.
  // Only the kind of the error: its text can have words of a chat in it.
  final shown = FlutterError.onError;
  FlutterError.onError = (details) {
    app.problems.noteError('App error: ${details.exception.runtimeType} in ${details.library ?? 'the app'}', app.model);
    shown?.call(details);
  };
  PlatformDispatcher.instance.onError = (error, stack) {
    app.problems.noteError('App error: ${error.runtimeType}', app.model);
    return false;
  };
  app.load();
  runApp(CataiApp(app: app));
}

// The app could not start at all. The student can try again.
class StartProblemApp extends StatelessWidget {
  const StartProblemApp({super.key, required this.detail, required this.retry});
  final String detail;
  final VoidCallback retry;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'catai',
      debugShowCheckedModeBanner: false,
      theme: msuTheme(Brightness.light),
      darkTheme: msuTheme(Brightness.dark),
      home: Scaffold(
        body: SafeArea(
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Builder(builder: (context) => Text('catai could not start', style: Theme.of(context).textTheme.headlineSmall)),
                  const SizedBox(height: 12),
                  const Text(
                    'The phone did not give catai a place for its files. Close catai and open it again. If it happens again, restart the phone.',
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 8),
                  Builder(builder: (context) => Text('Detail: $detail', style: Theme.of(context).textTheme.bodySmall)),
                  const SizedBox(height: 16),
                  FilledButton(onPressed: retry, child: const Text('Try Again')),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class CataiApp extends StatelessWidget {
  const CataiApp({super.key, required this.app});
  final AppState app;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'catai',
      debugShowCheckedModeBanner: false,
      theme: msuTheme(Brightness.light),
      darkTheme: msuTheme(Brightness.dark),
      home: ListenableBuilder(
        listenable: app,
        builder: (_, _) {
          if (!app.loaded) {
            return const Scaffold(
              body: Center(child: CircularProgressIndicator(semanticsLabel: 'Loading')),
            );
          }
          return app.credential == null ? SignInScreen(app: app) : ChatScreen(app: app);
        },
      ),
    );
  }
}
