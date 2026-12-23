import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:catai/answer_link.dart';
import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chat_screen.dart';
import 'package:catai/chats.dart';
import 'package:catai/config.dart';
import 'package:catai/copy_text.dart';
import 'package:catai/diagnostics.dart';
import 'package:catai/main.dart';
import 'package:catai/sign_in_keep_alive.dart';
import 'package:catai/sign_in_screen.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_math_fork/flutter_math.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'app_state_test.dart' show MemorySecrets, delta;

// CATAI_SHOTS=<folder> saves a picture of each screen there (with real fonts).
final shots = Platform.environment['CATAI_SHOTS'];

Future<void> loadFonts() async {
  final fonts = Directory('${File(Platform.resolvedExecutable).parent.parent.parent.path}/material_fonts');
  for (final family in ['Roboto', 'MaterialIcons']) {
    final loader = FontLoader(family);
    for (final f in fonts.listSync().whereType<File>()) {
      final name = f.uri.pathSegments.last;
      if (name == '$family-Regular.ttf' || name == '$family-Medium.ttf' || name == '$family-Bold.ttf' || name == '$family-Regular.otf') {
        loader.addFont(f.readAsBytes().then((b) => ByteData.sublistView(b)));
      }
    }
    await loader.load();
  }
}

void main() {
  late Directory dir;
  late AppState app;
  // The next chat request gets an error from CatChat.
  var failNext = false;

  setUp(() async {
    failNext = false;
    dir = Directory.systemTemp.createTempSync('catai-screens');
    app = AppState(
      secrets: MemorySecrets(),
      store: ChatStore(dir),
      client: MockClient.streaming((req, body) async {
        if (req.url.path == '/v1/models') {
          return http.StreamedResponse(
            Stream.value(
              utf8.encode(
                jsonEncode({
                  'data': [
                    {'id': 'Qwen3.8-27B'},
                    {'id': 'gpt-oss:120b'},
                  ],
                }),
              ),
            ),
            200,
          );
        }
        if (failNext) {
          failNext = false;
          return http.StreamedResponse(Stream.value(utf8.encode('{"error":{"message":"Model is down"}}')), 500);
        }
        return http.StreamedResponse(
          Stream.value(
            utf8.encode(
              '${delta('# Bobcats\n\nThe mascot is **Champ**.\n\n```python\nprint("Go Cats")\n```\n\n| Sport | Season | Place |\n|---|---|\n| Football | Fall | Bobcat Stadium |\n\n<b>not bold</b>')}data: [DONE]\n',
            ),
          ),
          200,
        );
      }),
    );
    if (shots != null) await loadFonts();
  });
  tearDown(() {
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

  Future<void> start(WidgetTester tester, {Brightness brightness = Brightness.light, bool signedIn = true}) async {
    // No real name lookup from the Diagnostics screen.
    Diagnostics.defaultLookup = (_) async => [InternetAddress.loopbackIPv4];
    Diagnostics.defaultHasNetwork = () async => true;
    tester.view.physicalSize = const Size(1179, 2556);
    tester.view.devicePixelRatio = 3;
    tester.platformDispatcher.platformBrightnessTestValue = brightness;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
    await tester.runAsync(() async {
      await app.load();
      if (signedIn) await app.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 100)), user: 'jane_catai-mobile'));
    });
    await tester.pumpWidget(CataiApp(app: app));
    await tester.runAsync(() => precacheImage(const AssetImage('assets/logo.png'), tester.element(find.byType(MaterialApp))));
    await tester.pumpAndSettle();
  }

  Future<void> shot(WidgetTester tester, String name) async {
    if (shots == null) return;
    await expectLater(find.byType(MaterialApp), matchesGoldenFile('$shots/$name.png'));
  }

  Future<void> ask(WidgetTester tester, String text) async {
    await tester.enterText(find.byType(TextField), text);
    await tester.tap(find.byTooltip('Send'));
    await tester.runAsync(() async {
      while (app.busy) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
    });
    await tester.pumpAndSettle();
  }

  testWidgets('with no key, the sign-in screen shows', (tester) async {
    await start(tester, signedIn: false);
    expect(find.text('Sign in with your MSU account'), findsOneWidget);
    expect(find.text('Paste a key'), findsOneWidget);
    await shot(tester, 'sign-in');

    await tester.tap(find.text('Paste a key'));
    // The spinner behind the dialog turns, so pumpAndSettle does not end.
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    // The key page and its steps after the move to MindRouter (2026-12-21).
    expect(find.text('Open the CatChat key page'), findsOneWidget);
    expect(find.textContaining('+ Create New Key'), findsOneWidget);
    expect(keyPage, 'https://catchat-api.msu.montana.edu/dashboard');
    await shot(tester, 'paste-key');
  });

  testWidgets('a question gets an answer as markdown, and HTML shows as text', (tester) async {
    await start(tester);
    expect(find.text('GPT-OSS 120B'), findsOneWidget);
    expect(find.text('Quiz me'), findsOneWidget);
    expect(find.text('Ask CatChat a question.'), findsOneWidget);
    await shot(tester, 'chat-empty');

    await ask(tester, 'Who is the MSU mascot?');
    expect(find.text('Who is the MSU mascot?'), findsOneWidget);
    expect(find.text('Bobcats', findRichText: true), findsOneWidget);
    // The tag of a model is not on the screen as text: <b> is bold, as the model meant it.
    expect(find.textContaining('not bold', findRichText: true), findsOneWidget);
    expect(find.textContaining('<b>', findRichText: true), findsNothing);
    // The table shows as a table, and the code block has its language and a Copy button.
    expect(find.byType(Table), findsOneWidget);
    expect(find.text('Bobcat Stadium', findRichText: true), findsOneWidget);
    expect(find.text('python'), findsOneWidget);
    expect(find.text('print("Go Cats")'), findsOneWidget);
    expect(find.byTooltip('Copy answer'), findsOneWidget);
    expect(find.byTooltip('Send'), findsOneWidget);
    await shot(tester, 'chat');
  });

  testWidgets('an error has a Try Again button that sends the question again', (tester) async {
    await start(tester);
    expect(find.text('Try Again'), findsNothing);
    failNext = true;
    await ask(tester, 'Who is the MSU mascot?');
    expect(find.text(AppState.serviceProblem), findsOneWidget);
    expect(find.text('Try Again'), findsOneWidget);
    await shot(tester, 'chat-error');

    await tester.tap(find.text('Try Again'));
    await tester.runAsync(() async {
      while (app.busy) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
    });
    await tester.pumpAndSettle();
    expect(find.text('Try Again'), findsNothing);
    expect(find.text('Who is the MSU mascot?'), findsOneWidget);
    expect(find.text('Bobcats', findRichText: true), findsOneWidget);
  });

  testWidgets('the expiry banner gets a new key and keeps the chats', (tester) async {
    await start(tester);
    await ask(tester, 'Who is the MSU mascot?');
    await tester.runAsync(() => app.signIn(Credential(key: 'sk-a', expires: DateTime.now().add(const Duration(days: 1, hours: 2)), user: 'jane_catai-mobile')));
    await tester.pumpAndSettle();
    expect(find.text('Your CatChat key expires tomorrow.'), findsOneWidget);
    expect(find.textContaining('Sign out'), findsNothing);

    await tester.tap(find.text('Get a New Key'));
    await tester.pumpAndSettle();
    expect(find.text(SignInScreen.renewNote), findsOneWidget);
    expect(find.text('Sign in with your MSU account'), findsOneWidget);
    // The old key is still there, and Back goes to the chat.
    expect(app.credential!.key, 'sk-a');
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('Who is the MSU mascot?'), findsOneWidget);
    expect(app.chats.length, 1);
  });

  testWidgets('the sign-in screen says why, when the key stopped working', (tester) async {
    await start(tester, signedIn: false);
    expect(find.text(AppState.keyStopped), findsNothing);
    app.notice = AppState.keyStopped;
    await tester.pumpWidget(MaterialApp(home: SignInScreen(app: app)));
    expect(find.text(AppState.keyStopped), findsOneWidget);
  });

  testWidgets('math in an answer shows as a formula, and a price stays text', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: MessageView(
              message: Message('assistant', 'Energy is \$E = mc^2\$.\n\n\$\$\n\\frac{a}{b}\n\$\$\n\nIt costs \$5 and \$10. Bad: \$\\notacommand{x}\$'),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(Math), findsNWidgets(3));
    // The formula is a part of the line of text now: the text after it does not start a new line.
    // A screen reader gets the formula as words, not as TeX.
    expect(find.bySemanticsLabel(RegExp('Formula: E equals mc squared')), findsOneWidget);
    expect(find.textContaining('It costs \$5 and \$10.', findRichText: true), findsOneWidget);
    // TeX that cannot be read shows as text, not as an error box.
    expect(find.textContaining('notacommand'), findsOneWidget);
    expect(tester.takeException(), isNull);

    // An equation number (\tag) is drawn, and two block formulas on lines one after the other are two paragraphs.
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(child: MessageView(message: Message('assistant', '\$\$x^2 = 1 \\tag{1}\$\$\n\$\$y = 2\$\$'))),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('tag'), findsNothing);
    final formulas = tester.widgetList<Math>(find.byType(Math)).toList();
    expect(formulas, hasLength(2));
    expect(tester.getTopLeft(find.byType(Math).last).dy, greaterThan(tester.getBottomLeft(find.byType(Math).first).dy - 1));
  });

  testWidgets('a picture in an answer is a link: the app does not load it', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: MessageView(message: Message('assistant', 'Look:\n\n![a cat](https://example.com/cat.png)'))),
      ),
    );
    expect(find.byType(Image), findsNothing);
    expect(find.text('Picture: a cat'), findsOneWidget);
  });

  testWidgets('dark theme', (tester) async {
    await start(tester, brightness: Brightness.dark);
    await ask(tester, 'Who is the MSU mascot?');
    expect(Theme.of(tester.element(find.byType(Scaffold))).brightness, Brightness.dark);
    await shot(tester, 'chat-dark');
  });

  testWidgets('the model menu has Try Again when there is no list, and shows a list that comes late', (tester) async {
    await start(tester);
    final models = app.models;
    app.models = [];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: ModelSheet(app: app)),
      ),
    );
    expect(find.textContaining('gave no model list'), findsOneWidget);
    expect(find.text('Try Again'), findsOneWidget);
    app.models = models;
    // ignore: invalid_use_of_protected_member, invalid_use_of_visible_for_testing_member
    app.notifyListeners();
    await tester.pump();
    expect(find.textContaining('gave no model list'), findsNothing);
    expect(find.text('GPT-OSS 120B'), findsOneWidget);
  });

  testWidgets('the model menu selects a model', (tester) async {
    await start(tester);
    await tester.tap(find.text('GPT-OSS 120B'));
    await tester.pumpAndSettle();
    expect(find.textContaining('OpenAI open-weight'), findsOneWidget);
    await shot(tester, 'models');
    // The current model has a check mark. Each row has the name, the note, and the id.
    expect(find.descendant(of: find.widgetWithText(ListTile, 'GPT-OSS 120B'), matching: find.byIcon(Icons.check_circle)), findsOneWidget);
    expect(find.byIcon(Icons.check_circle), findsOneWidget);
    // The menu has the name and the note of a model, not its technical id.
    expect(find.text('Qwen 3.8'), findsOneWidget);
    expect(find.textContaining('Qwen3.8-27B'), findsNothing);
    expect(find.textContaining('can start with its thinking'), findsOneWidget);
    await tester.tap(find.text('Qwen 3.8'));
    await tester.pumpAndSettle();
    expect(app.model, 'Qwen3.8-27B');
    expect(find.text('Qwen 3.8'), findsOneWidget);
  });

  testWidgets('the drawer lists the saved chats, and sign-out asks first', (tester) async {
    await start(tester);
    await ask(tester, 'Who is the MSU mascot?');
    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    expect(find.text('jane_catai-mobile'), findsOneWidget);
    expect(find.widgetWithText(ListTile, 'Who is the MSU mascot?'), findsOneWidget);
    await shot(tester, 'drawer');

    await tester.tap(find.text('Sign Out'));
    await tester.pumpAndSettle();
    expect(find.textContaining('all chats'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Sign Out'));
    // Sign-out has some file steps. Each step needs real time, then a pump.
    // The model list goes last: then the sign-out is complete.
    for (var i = 0; i < 60 && (app.credential != null || app.chats.isNotEmpty || app.models.isNotEmpty) || i < 5; i++) {
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    }
    await tester.pumpAndSettle();
    expect(find.text('Sign in with your MSU account'), findsOneWidget);
  });

  testWidgets('Copy on a code block puts the code on the clipboard', (tester) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') copied = (call.arguments as Map)['text'] as String;
      return null;
    });
    await start(tester);
    await ask(tester, 'Who is the MSU mascot?');
    await tester.tap(find.text('Copy'));
    await tester.pump();
    expect(copied, 'print("Go Cats")');
    // The tests run as Android, and Android shows its own message for a copy.
    expect(find.text('Copied'), findsNothing);
    await tester.tap(find.byTooltip('Copy answer'));
    await tester.pump();
    // The answer is copied as plain text: no # and no ** in it.
    expect(copied, startsWith('Bobcats\n\nThe mascot is Champ.'));
    expect(copied, isNot(contains('**')));
    expect(copied, contains('Sport\tSeason\tPlace'));
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();
  });

  testWidgets('a starter prompt puts the start of a question in the message box', (tester) async {
    await start(tester);
    await tester.tap(find.text('Quiz me'));
    await tester.pump();
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, startsWith('Quiz me on this subject'));
    expect(app.chat.messages, isEmpty);
  });

  testWidgets('on iOS, Return on a hardware keyboard sends, and Shift+Return does not', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    await start(tester);
    await tester.enterText(find.byType(TextField), 'Hi');
    await tester.tap(find.byType(TextField));
    await tester.pump();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    expect(app.chat.messages, isEmpty);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    expect(app.chat.messages.first.text, 'Hi');
    await tester.runAsync(() async {
      while (app.busy) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
    });
    await tester.pumpAndSettle();
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('Regenerate and Edit are on the last answer and the last question', (tester) async {
    await start(tester);
    expect(find.byTooltip('Regenerate answer'), findsNothing);
    await ask(tester, 'Who is the MSU mascot?');
    await ask(tester, 'And the colors?');
    expect(find.byTooltip('Regenerate answer'), findsOneWidget);
    expect(find.byTooltip('Edit question'), findsOneWidget);

    await tester.tap(find.byTooltip('Regenerate answer'));
    await tester.runAsync(() async {
      while (app.busy) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
    });
    await tester.pumpAndSettle();
    expect(app.chat.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);

    await tester.tap(find.byTooltip('Edit question'));
    await tester.pumpAndSettle();
    expect(find.text('Edit question'), findsOneWidget);
    await tester.enterText(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), 'And the fight song?');
    await tester.tap(find.text('Ask Again'));
    await tester.runAsync(() async {
      while (app.busy) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
    });
    await tester.pumpAndSettle();
    expect(app.chat.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
    expect(app.chat.messages[2].text, 'And the fight song?');
    expect(find.text('And the colors?'), findsNothing);
  });

  testWidgets('the drawer finds chats by their words, and Copy Chat copies a chat', (tester) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') copied = (call.arguments as Map)['text'] as String;
      return null;
    });
    await start(tester);
    await ask(tester, 'Who is the MSU mascot?');
    await tester.runAsync(() async => app.newChat());
    await tester.pumpAndSettle();
    await ask(tester, 'Explain closures');
    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    final drawer = find.byType(ChatDrawer);
    Finder row(String text) => find.descendant(of: drawer, matching: find.text(text));
    expect(row('Who is the MSU mascot?'), findsOneWidget);
    expect(row('Explain closures'), findsOneWidget);

    await tester.enterText(find.descendant(of: drawer, matching: find.byType(TextField)), 'CLOSURES');
    await tester.pumpAndSettle();
    expect(row('Who is the MSU mascot?'), findsNothing);
    expect(row('Explain closures'), findsOneWidget);
    // The words of an answer count too. Both mock answers have "Champ".
    await tester.enterText(find.descendant(of: drawer, matching: find.byType(TextField)), 'champ');
    await tester.pumpAndSettle();
    expect(row('Who is the MSU mascot?'), findsOneWidget);
    await tester.enterText(find.descendant(of: drawer, matching: find.byType(TextField)), 'zebra');
    await tester.pumpAndSettle();
    expect(find.text('No chat has these words'), findsOneWidget);
    await tester.tap(find.byTooltip('Clear search'));
    await tester.pumpAndSettle();
    expect(row('Explain closures'), findsOneWidget);

    await tester.tap(find.byTooltip('Chat menu').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Copy Chat'));
    await tester.pump();
    expect(copied, startsWith('Explain closures\n\nYou: Explain closures\n\nCatChat:\nBobcats'));
    expect(copied, isNot(contains('**')));
    // The drawer closes, so the "Copied" message on the chat screen shows.
    await tester.pump(const Duration(milliseconds: 500));
    // The tests run as Android, and Android shows its own message for a copy.
    expect(find.text('Copied'), findsNothing);
    expect(find.byType(ChatDrawer), findsNothing);
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();
  });

  testWidgets('Report a Problem is in the drawer, next to an error, and on the sign-in screen', (tester) async {
    await start(tester);
    failNext = true;
    await ask(tester, 'Who is the MSU mascot?');
    await tester.tap(find.widgetWithText(TextButton, 'Report'));
    await tester.pumpAndSettle();
    expect(find.text('What went wrong?'), findsOneWidget);
    expect(find.text('Include this chat'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Report a Problem'));
    await tester.pumpAndSettle();
    // The drawer closes, and the dialog is on the chat screen.
    expect(find.byType(ChatDrawer), findsNothing);
    expect(find.text('What went wrong?'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();

    await tester.pumpWidget(MaterialApp(home: SignInScreen(app: app)));
    await tester.ensureVisible(find.text('Report a Problem'));
    await tester.tap(find.text('Report a Problem'));
    await tester.pumpAndSettle();
    expect(find.text('What went wrong?'), findsOneWidget);
  });

  testWidgets('the chat screen has a Talk to CatChat button, and not while an answer comes', (tester) async {
    await start(tester);
    expect(find.byTooltip('Talk to CatChat'), findsOneWidget);
    app.busy = true;
    // ignore: invalid_use_of_protected_member, invalid_use_of_visible_for_testing_member
    app.notifyListeners();
    await tester.pump();
    expect(find.byTooltip('Talk to CatChat'), findsNothing);
    app.busy = false;
  });

  testWidgets('the drawer has Settings, with About and Diagnostics', (tester) async {
    await start(tester);
    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Settings'));
    await tester.pumpAndSettle();
    expect(find.byType(ChatDrawer), findsNothing);
    expect(find.text('About'), findsOneWidget);
    expect(find.text('Advanced'), findsOneWidget);
    expect(find.text('See why CatChat does not answer'), findsOneWidget);
  });

  testWidgets('a wide window has the chat list next to the chat, and no drawer button', (tester) async {
    await start(tester);
    await ask(tester, 'Who is the MSU mascot?');
    expect(find.byTooltip('Open navigation menu'), findsOneWidget);
    expect(find.text('Sign Out'), findsNothing);

    // A phone on its side: 874 x 402 points.
    tester.view.physicalSize = const Size(2622, 1206);
    await tester.pumpAndSettle();
    expect(find.byTooltip('Open navigation menu'), findsNothing);
    expect(find.text('New Chat'), findsOneWidget);
    expect(find.text('Search chats'), findsOneWidget);
    expect(tester.getSize(find.byType(ChatDrawer)).width, ChatLayout.panelWidth);
    // Settings and Sign Out are the end of the list here, not three fixed rows: the screen is low.
    await tester.scrollUntilVisible(
      find.text('Sign Out'),
      200,
      scrollable: find.descendant(of: find.byType(ChatDrawer), matching: find.byType(Scrollable)).first,
    );
    expect(find.text('Sign Out'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('New Chat'),
      -200,
      scrollable: find.descendant(of: find.byType(ChatDrawer), matching: find.byType(Scrollable)).first,
    );
    // The chat is still there, to the right of the list.
    expect(find.text('Bobcats', findRichText: true), findsOneWidget);
    expect(tester.getTopLeft(find.byType(TextField).last).dx, greaterThan(ChatLayout.panelWidth));
    expect(tester.takeException(), isNull);

    // A tap on New Chat in the list starts a chat, and the list stays.
    await tester.tap(find.text('New Chat'));
    await tester.pumpAndSettle();
    expect(app.chat.messages, isEmpty);
    expect(find.text('Search chats'), findsOneWidget);

    // The keyboard is up on the low screen: the list is still there, with no overflow.
    tester.view.viewInsets = const FakeViewPadding(bottom: 600);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    tester.view.resetViewInsets();
    await tester.pumpAndSettle();

    // A tablet: the text of the chat has a limit on its width.
    tester.view.physicalSize = const Size(3540, 2460);
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byType(TextField).last).width, lessThan(ChatLayout.chatWidth));
    expect(tester.takeException(), isNull);

    tester.view.physicalSize = const Size(1179, 2556);
    await tester.pumpAndSettle();
    expect(find.byTooltip('Open navigation menu'), findsOneWidget);
    expect(find.text('Sign Out'), findsNothing);
  });

  testWidgets('an answer is selectable when it is complete, and the menu has Select Text and Copy as Markdown', (tester) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') copied = (call.arguments as Map)['text'] as String;
      return null;
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: MessageView(message: Message('assistant', 'Part of an **answer**'), complete: false)),
      ),
    );
    expect(find.byType(SelectionArea), findsNothing);

    await start(tester);
    await ask(tester, 'Who is the MSU mascot?');
    // The question and the complete answer.
    expect(find.byType(SelectionArea), findsNWidgets(2));
    await tester.tap(find.byTooltip('More for this answer'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Copy as Markdown'));
    await tester.pump();
    expect(copied, startsWith('# Bobcats'));
    await tester.pump(const Duration(seconds: 2));

    await tester.tap(find.byTooltip('More for this answer'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Select Text'));
    await tester.pumpAndSettle();
    expect(find.byType(SelectTextScreen), findsOneWidget);
    expect(find.textContaining('Bobcats\n\nThe mascot is Champ.'), findsOneWidget);
  });

  testWidgets('the chat menu in the drawer deletes a chat', (tester) async {
    await start(tester);
    await ask(tester, 'Who is the MSU mascot?');
    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Chat menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete'));
    await tester.pumpAndSettle();
    // The delete asks first. Cancel keeps the chat.
    expect(find.text('Delete this chat?'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(app.chats, hasLength(1));

    await tester.tap(find.byTooltip('Chat menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
    for (var i = 0; i < 40 && app.chats.isNotEmpty || i < 5; i++) {
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    }
    await tester.pumpAndSettle();
    expect(app.chats, isEmpty);
    expect(find.text('No saved chats'), findsOneWidget);
  });

  testWidgets('Back with the drawer open closes the drawer, not the app', (tester) async {
    await start(tester);
    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    expect(find.text('Sign Out'), findsOneWidget);
    // The system asks the app first: with the drawer open the app must not let the route pop.
    final handled = await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(handled, isTrue);
    expect(find.text('Sign Out'), findsNothing);
    expect(find.byTooltip('Open navigation menu'), findsOneWidget);
  });

  testWidgets('the drawer fits a short screen (landscape) with no overflow', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await start(tester);
    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('Sign Out'), findsOneWidget);
  });

  testWidgets('a long code line and a wide table scroll to the side', (tester) async {
    tester.view.physicalSize = const Size(1179, 2556);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final message = Message(
      'assistant',
      '```python\nprint("a very long line of code that is much wider than the phone screen and must scroll to the side")\n```\n\n'
          '| Algorithm | Best case | Average case | Worst case | Space |\n|---|---|---|---|---|\n'
          '| Radix sort | O(d·(n + k)) | O(d·(n + k)) | O(d·(n + k)) | O(n + k) |\n',
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(reverse: true, shrinkWrap: true, children: [MessageView(message: message)]),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final views = find.byWidgetPredicate((w) => w is SingleChildScrollView && w.scrollDirection == Axis.horizontal);
    expect(views, findsNWidgets(2));
    for (final view in views.evaluate().map((e) => e.widget)) {
      final position = tester.state<ScrollableState>(find.descendant(of: find.byWidget(view), matching: find.byType(Scrollable)).first).position;
      expect(position.maxScrollExtent, greaterThan(100));
      // The drag starts on the text. Selectable text took this drag, and the view did not scroll.
      // The text is wider than the screen, so the drag starts near its left side, not at its center.
      final text = find.descendant(of: find.byWidget(view), matching: find.byType(RichText)).first;
      await tester.dragFrom(tester.getTopLeft(text) + const Offset(250, 6), const Offset(-200, 0));
      await tester.pumpAndSettle();
      expect(position.pixels, greaterThan(100));
    }
  });

  testWidgets('a drag up on the handle makes the model sheet taller', (tester) async {
    await start(tester);
    await tester.tap(find.text('GPT-OSS 120B'));
    await tester.pumpAndSettle();
    final handle = find.byKey(const ValueKey('sheet-handle'));
    final before = tester.getTopLeft(handle).dy;
    await tester.drag(handle, const Offset(0, -300));
    await tester.pumpAndSettle();
    expect(find.text('Model'), findsOneWidget);
    expect(tester.getTopLeft(handle).dy, lessThan(before - 100));
    // A drag down closes the sheet.
    await tester.drag(handle, const Offset(0, 900));
    await tester.pumpAndSettle();
    expect(find.text('Model'), findsNothing);
  });

  testWidgets('a new chat shows the logo and the starter prompts; the drawer has no demo screens', (tester) async {
    await start(tester);
    expect(find.bySemanticsLabel('catai logo'), findsOneWidget);
    expect(find.byType(ActionChip), findsNWidgets(4));
    await tester.tap(find.text('Quiz me'));
    await tester.pump();
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, startsWith('Quiz me on this subject'));
    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    expect(find.text('New Chat'), findsWidgets);
    for (final text in ['DEMO', 'Classes', 'Advising']) {
      expect(find.text(text), findsNothing);
    }
  });

  // Flutter's checks of the WCAG and platform rules: tap targets (48x48 on Android, 44x44 on iOS), a label on each
  // control, and text contrast (4.5:1, 3:1 for large text). See src/md/features/mobile.md, "Accessibility".
  group('MSU sign-in', () {
    // The app with a CatChat server that allows, or refuses, the app.
    Future<(AppState, List<Uri>, Completer<void>)> open(WidgetTester tester, {int allowed = 200, String state = 'approved'}) async {
      final pages = <Uri>[];
      final page = Completer<void>();
      final before = openSignInPage;
      openSignInPage = (url) {
        pages.add(url);
        return page.future;
      };
      addTearDown(() => openSignInPage = before);
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(signInKeepAliveChannel, (_) async => null);
      addTearDown(() => messenger.setMockMethodCallHandler(signInKeepAliveChannel, null));
      final client = MockClient((req) async {
        final path = req.url.path;
        if (path.endsWith('/request')) {
          return http.Response(
            jsonEncode({'approval_url': '$catchatApi/link', 'approval_token': 't', 'device_code': 'd', 'expires_at': '2099-01-01T00:00:00Z'}),
            allowed,
          );
        }
        if (path.endsWith('/status')) return http.Response(jsonEncode({'status': state}), 200);
        if (path.endsWith('/claim')) return http.Response(jsonEncode({'apikey': 'mr-key', 'expires_at': '2099-01-01T00:00:00Z'}), 200);
        return http.Response(jsonEncode({'data': <Object>[]}), 200);
      });
      final dir = Directory.systemTemp.createTempSync('catai_sign_in');
      addTearDown(() => dir.deleteSync(recursive: true));
      final app = AppState(secrets: MemorySecrets(), store: ChatStore(dir), client: client);
      await tester.pumpWidget(MaterialApp(home: SignInScreen(app: app)));
      await tester.tap(find.text('Sign in with your MSU account'));
      for (var i = 0; i < 20; i++) {
        await tester.pump(const Duration(milliseconds: 5));
      }
      return (app, pages, page);
    }

    testWidgets('the approval signs the student in', (tester) async {
      final (app, pages, _) = await open(tester);
      expect(pages, [Uri.parse('$catchatApi/link')]);
      await tester.runAsync(() async {
        await tester.pump(const Duration(seconds: 4));
        for (var i = 0; i < 40 && app.credential == null; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 25));
          await tester.pump();
        }
      });
      expect(app.credential?.key, 'mr-key');
    });

    testWidgets('a closed page is a cancel: no error, and the buttons work again', (tester) async {
      final (app, _, page) = await open(tester, state: 'pending');
      expect(tester.widget<FilledButton>(find.byType(FilledButton)).onPressed, isNull);
      page.completeError(PlatformException(code: 'CANCELED'));
      await tester.pumpAndSettle();
      expect(app.credential, isNull);
      expect(tester.widget<FilledButton>(find.byType(FilledButton)).onPressed, isNotNull);
      expect(find.textContaining('did not'), findsNothing);
    });

    testWidgets('CatChat does not allow the app yet: no page opens, and the screen names Paste a key', (tester) async {
      final (_, pages, _) = await open(tester, allowed: 403);
      await tester.pumpAndSettle();
      expect(pages, isEmpty);
      expect(find.textContaining('does not allow the MSU sign-in from this app yet'), findsOneWidget);
    });
  });

  for (final (platform, address) in [(TargetPlatform.iOS, vpnAppIos), (TargetPlatform.android, vpnAppAndroid)]) {
    testWidgets('the sign-in screen opens the VPN app in the store: ${platform.name}', (tester) async {
      debugDefaultTargetPlatformOverride = platform;
      final before = openOutside;
      final opened = <String>[];
      var works = true;
      openOutside = (uri) async {
        opened.add('$uri');
        return works;
      };
      try {
        await start(tester, signedIn: false);
        final link = find.text('Get the VPN App (Cisco Secure Client)');
        await tester.ensureVisible(link);
        await tester.tap(link);
        await tester.pumpAndSettle();
        expect(opened, [address]);
        expect(find.textContaining(vpnAddress), findsOneWidget);
        expect(find.textContaining('The store did not open'), findsNothing);
        // No store on the phone: the screen says what to search for.
        works = false;
        await tester.ensureVisible(link);
        await tester.tap(link);
        await tester.pumpAndSettle();
        expect(find.textContaining('Search for "Cisco Secure Client"'), findsOneWidget);
      } finally {
        openOutside = before;
        debugDefaultTargetPlatformOverride = null;
      }
    });
  }

  group('accessibility', () {
    // Large text with the keyboard up, and a phone on its side: the message box takes fewer lines, and Send stays
    // over the keyboard.
    for (final (name, size, keyboard, scale) in [
      ('iPhone SE at the largest text', const Size(375, 667), 260.0, 3.1),
      ('iPhone at the largest text', const Size(393, 852), 336.0, 3.1),
      ('small phone at 200%', const Size(320, 568), 253.0, 2.0),
      ('Android at 200%', const Size(360, 640), 280.0, 2.0),
      ('phone on its side', const Size(667, 375), 200.0, 1.0),
    ]) {
      testWidgets('Send stays on the screen with a long draft: $name', (tester) async {
        await start(tester);
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = size;
        tester.view.viewInsets = FakeViewPadding(bottom: keyboard);
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.platformDispatcher.clearAllTestValues);
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField), 'How do I find the limit of this function as x goes to zero? ' * 7);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final send = tester.getRect(find.byTooltip('Send'));
        expect(send.bottom, lessThanOrEqualTo(size.height - keyboard), reason: 'Send is under the keyboard');
        expect(send.top, greaterThanOrEqualTo(0));
      });
    }

    Future<void> check(WidgetTester tester, String screen) async {
      final handle = tester.ensureSemantics();
      final problems = <String>[];
      for (final (name, guideline) in [
        ('Android tap targets', androidTapTargetGuideline),
        ('iOS tap targets', iOSTapTargetGuideline),
        ('labels', labeledTapTargetGuideline),
        ('text contrast', textContrastGuideline),
      ]) {
        try {
          await expectLater(tester, meetsGuideline(guideline));
        } on TestFailure catch (e) {
          problems.add('$screen, $name:\n${e.message}');
        }
      }
      handle.dispose();
      if (problems.isNotEmpty) fail(problems.join('\n\n'));
    }

    for (final brightness in Brightness.values) {
      group(brightness.name, () {
        testWidgets('sign-in screen and Paste a key', (tester) async {
          await start(tester, signedIn: false, brightness: brightness);
          await check(tester, 'sign-in');
          // A row that opens more text is a button for a screen reader, not plain text.
          final handle = tester.ensureSemantics();
          expect(
            tester.getSemantics(find.text('The sign-in page does not load?')),
            isSemantics(
              isButton: true,
              hasTapAction: true,
              label: 'The sign-in page does not load?',
              isEnabled: true,
              hasEnabledState: true,
              isFocusable: true,
            ),
          );
          handle.dispose();
          await tester.tap(find.text('Paste a key'));
          await tester.pump();
          await tester.pump(const Duration(seconds: 1));
          await check(tester, 'paste key');
        });

        testWidgets('new chat', (tester) async {
          await start(tester, brightness: brightness);
          await check(tester, 'new chat');
        });

        testWidgets('chat with an answer, and an error', (tester) async {
          await start(tester, brightness: brightness);
          await ask(tester, 'Who is the MSU mascot?');
          await check(tester, 'answer');
          failNext = true;
          await ask(tester, 'And the colors?');
          await check(tester, 'error');
        });

        testWidgets('drawer, model menu, settings, diagnostics', (tester) async {
          await start(tester, brightness: brightness);
          await ask(tester, 'Who is the MSU mascot?');
          await tester.tap(find.byTooltip('Open navigation menu'));
          await tester.pumpAndSettle();
          await check(tester, 'drawer');
          await tester.tap(find.text('Settings'));
          await tester.pumpAndSettle();
          await check(tester, 'settings');
          await tester.tap(find.text('See why CatChat does not answer'));
          // To the end of the connection check: the rows have their results, and no button changes its colour.
          await tester.pumpAndSettle();
          await check(tester, 'diagnostics');
          // The section titles are headings: VoiceOver and TalkBack can jump from one to the next.
          final handle = tester.ensureSemantics();
          for (final title in ['Connection check', 'Recent chats']) {
            await tester.scrollUntilVisible(find.text(title), 200, scrollable: find.byType(Scrollable).last);
            expect(tester.getSemantics(find.text(title)), isSemantics(isHeader: true, label: title), reason: title);
          }
          handle.dispose();
          await tester.pageBack();
          await tester.pumpAndSettle();
          await tester.pageBack();
          await tester.pumpAndSettle();
          // The drawer can still be open here: the model button is the one with "Change model".
          await tester.tap(find.byWidgetPredicate((w) => w is Text && w.semanticsLabel == 'Model: GPT-OSS 120B. Change model'));
          await tester.pumpAndSettle();
          await check(tester, 'model menu');
        });

        testWidgets('Report a Problem and Select Text', (tester) async {
          await start(tester, brightness: brightness);
          await ask(tester, 'Who is the MSU mascot?');
          await tester.tap(find.byTooltip('Open navigation menu'));
          await tester.pumpAndSettle();
          await tester.tap(find.text('Report a Problem'));
          await tester.pumpAndSettle();
          await check(tester, 'report a problem');
          await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
          await tester.pumpAndSettle();
          await tester.tap(find.byTooltip('More for this answer'));
          await tester.pumpAndSettle();
          await check(tester, 'answer menu');
          await tester.tap(find.text('Select Text'));
          await tester.pumpAndSettle();
          await check(tester, 'select text');
        });
      });
    }
  });
}
