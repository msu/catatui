// The fixes of the security audit of 2026-12-16. See src/md/features/mobile.md, "Security".

import 'dart:convert';
import 'dart:io';

import 'package:catai/answer_link.dart';
import 'package:catai/app_state.dart';
import 'package:catai/auth.dart';
import 'package:catai/chat_screen.dart';
import 'package:catai/chats.dart';
import 'package:catai/continue_text.dart';
import 'package:catai/copy_text.dart';
import 'package:catai/feedback.dart';
import 'package:catai/markdown.dart';
import 'package:catai/private_files.dart';
import 'package:catai/sign_in_screen.dart';
import 'package:catai/voice.dart';
import 'package:flutter/foundation.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_math_fork/flutter_math.dart';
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

void main() {
  late Directory dir;
  late MemorySecrets secrets;
  // The reply of /key/info. Null: CatChat does not say.
  Map<String, Object?>? info;

  http.Client client() => MockClient((req) async {
    if (req.url.path == '/v1/models') return http.Response('{"data":[{"id":"Qwen3.8-27B"}]}', 200);
    if (req.url.path == '/key/info' && info != null) return http.Response(jsonEncode({'info': info}), 200);
    return http.Response('{}', 404);
  });
  AppState newApp() =>
      AppState(secrets: secrets, store: ChatStore(Directory('${dir.path}/chats')), client: client(), problems: ProblemLog(File('${dir.path}/problems.json')));
  Credential key(String k, {String? user, String? netId}) =>
      Credential(key: k, expires: DateTime.now().add(const Duration(days: 100)), user: user, netId: netId);

  // A phone with one chat of a student, and no key any more (the key stopped).
  Future<AppState> withChat({String? owner}) async {
    await ChatStore(Directory('${dir.path}/chats')).save(Chat.create()..messages.add(Message('user', 'A private question')));
    if (owner != null) secrets.values['owner'] = owner;
    final app = newApp();
    await app.load();
    expect(app.chats, hasLength(1));
    return app;
  }

  setUp(() {
    dir = Directory.systemTemp.createTempSync('catai-security');
    secrets = MemorySecrets();
    info = null;
  });
  tearDown(() => dir.deleteSync(recursive: true));

  group('whose chats', () {
    test('a pasted key gets its owner from CatChat, and only when the name and the id agree', () async {
      info = {'key_alias': 'N12a345_my key', 'user_id': 'n12a345'};
      final c = await pastedKey(client(), 'sk-a');
      expect(c.owner, 'n12a345');
      expect(Credential.decode(c.encode())!.owner, 'n12a345');
      for (final bad in <Map<String, Object?>>[
        {'key_alias': 'n12a345_x', 'user_id': 'z98y765'},
        {'key_alias': 'n12a345_x'},
        {'user_id': 'default_user_id'},
        {'key_alias': 5, 'user_id': 'a'},
      ]) {
        info = bad;
        expect((await pastedKey(client(), 'sk-a')).owner, isNull, reason: '$bad');
      }
      // A NetID with a "_" in it.
      info = {'key_alias': 'jane_doe_x', 'user_id': 'jane_doe'};
      expect((await pastedKey(client(), 'sk-a')).owner, 'jane_doe');
    });

    test('a pasted key of another student removes the chats; of the same student it keeps them', () async {
      var app = await withChat(owner: 'n12a345');
      await app.signIn(key('sk-b', user: 'n12a345_x', netId: 'n12a345'));
      expect(app.chats, hasLength(1));
      await app.signIn(key('sk-c', user: 'z98y765_x', netId: 'z98y765'));
      expect(app.chats, isEmpty);
      expect(await ChatStore(Directory('${dir.path}/chats')).list(), isEmpty);
      expect(secrets.values['owner'], 'z98y765');
    });

    test('with an owner that is not known, the student is asked; Cancel changes nothing', () async {
      final app = await withChat(owner: 'n12a345');
      bool? known;
      Future<bool> answer(bool ownerKnown, bool yes) async {
        known = ownerKnown;
        return yes;
      }

      expect(await app.signIn(key('sk-b'), confirmRemove: (k) => answer(k, false)), isFalse);
      expect(known, isTrue);
      expect(app.credential, isNull);
      expect(app.chats, hasLength(1));
      expect(secrets.values['owner'], 'n12a345');

      expect(await app.signIn(key('sk-b'), confirmRemove: (k) => answer(k, true)), isTrue);
      expect(app.chats, isEmpty);
      expect(secrets.values.containsKey('owner'), isFalse);
    });

    test('the MSU sign-in after a key with no owner does not show the chats of that key', () async {
      final app = await withChat();
      await app.signIn(key('sk-b', user: 'z98y765_catai-mobile'));
      expect(app.chats, isEmpty);
    });

    test('a new key while signed in keeps the chats, also with an owner that is not known', () async {
      // Signed in with a pasted key whose owner CatChat did not say.
      secrets.values['catchat'] = key('sk-a').encode();
      final app = await withChat();
      expect(app.credential!.owner, isNull);
      await app.signIn(key('sk-b'), confirmRemove: (_) async => fail('asked'));
      expect(app.chats, hasLength(1));
      await app.signIn(key('sk-c', user: 'n12a345_catai-mobile'), confirmRemove: (_) async => fail('asked'));
      expect(app.chats, hasLength(1));
    });

    test('a first sign-in does not ask', () async {
      final app = newApp();
      await app.load();
      expect(await app.signIn(key('sk-a'), confirmRemove: (_) async => fail('asked')), isTrue);
    });

    test('a key that was pasted before gets its owner at the start, and the chats stay', () async {
      secrets.values['catchat'] = key('sk-a').encode();
      info = {'key_alias': 'n12a345_x', 'user_id': 'n12a345'};
      final app = await withChat();
      expect(app.credential!.owner, 'n12a345');
      expect(secrets.values['owner'], 'n12a345');
      await app.signIn(key('sk-b', user: 'n12a345_catai-mobile'));
      expect(app.chats, hasLength(1));
    });

    testWidgets('the sign-in screen asks before it removes chats', (tester) async {
      final app = (await tester.runAsync(() => withChat(owner: 'n12a345')))!;
      await tester.pumpWidget(MaterialApp(home: SignInScreen(app: app)));
      await tester.tap(find.text('Paste a key'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 500));
      await tester.enterText(find.byType(TextField), 'sk-b');
      await tester.tap(find.text('Sign In'));
      for (var i = 0; i < 10; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(find.text('Remove the saved chats?'), findsOneWidget);
      expect(find.textContaining('sign in with your MSU account to keep them'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      // The wheel turns behind the dialog, so pumpAndSettle has no end here.
      for (var i = 0; i < 10; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(app.credential, isNull);
      expect(app.chats, hasLength(1));
      expect(find.byType(CircularProgressIndicator), findsNothing);
    });
  });

  testWidgets('Report a Problem on the sign-in screen gives no chat and no saved report', (tester) async {
    final app = newApp();
    await tester.runAsync(app.load);
    app.chat.messages.add(Message('user', 'A private question'));
    app.problems.reports.add({'time': 't', 'text': 'A private question'});
    Future<void> open() async {
      await tester.pumpWidget(
        MaterialApp(
          key: UniqueKey(),
          home: ReportProblemDialog(app: app),
        ),
      );
      await tester.pump();
    }

    await open();
    expect(find.text('Include this chat'), findsNothing);
    expect(find.textContaining('saved report'), findsNothing);
    app.credential = key('sk-a');
    await open();
    expect(find.text('Include this chat'), findsOneWidget);
    expect(find.text('Copy the 1 saved report'), findsOneWidget);
  });

  group('no freeze', () {
    // Each text stopped the app for seconds, or for ever. The limit is wide: the test computers are slow.
    void quick(String name, void Function() work) {
      final w = Stopwatch()..start();
      work();
      expect(w.elapsedMilliseconds, lessThan(1500), reason: name);
    }

    const n = 60000;
    String times(String unit) => unit * (n ~/ unit.length);
    final texts = {
      for (final unit in [
        '[a](',
        '[',
        '![',
        '[]',
        r'\(',
        r' \[',
        r'$$ ',
        r'$a ',
        '*a ',
        ' _a',
        '**a ',
        '**.',
        '`a ',
        '~a ',
        '<a ',
        '<',
        '&a',
        'a',
        'a.',
        'a+',
        'a@',
        'a-b',
        '\\',
        '<br',
        '<!a ',
        'use <!important here, ',
        '<?a ',
        'a.b-c+',
        '<br ',
        '<think>',
        '</think>',
        '<sub>',
        '|',
        '| a ',
        '|-',
        '- ',
        '> ',
        '>',
        '1. ',
        '#',
        '# ',
        '```\n',
        '\n',
        ' \n',
        '\t',
        'a\n',
        '- a\n',
        '|a\n',
        '[a]: ',
        '[^a]: b\n',
        '<div>\n',
        ' x="a"',
        'http://a',
        'é',
        '​',
      ])
        unit: 'a ${times(unit)} b',
      'spaces': 'a${' ' * n}b',
      'divider spaces': '| a |\n|-${' ' * n}x',
      'divider lines': '| a |\n|${'-' * n}x',
      'words': List.filled(n ~/ 1400, 'a' * 1400).join(' '),
      'mix': ' _a' * (n ~/ 6) + 'a* ' * (n ~/ 6),
      'nest': '[' * (n ~/ 2) + ']' * (n ~/ 2),
      'ticks': [for (var i = 1; i < 340; i++) '${'`' * i}a'].join(),
      'brackets after a wrong fence': 'x\n    ```\n${times('[a](')}',
      'brackets in HTML': '<table>\n```\n\n${times('[a](')}',
      'long': '[a] *b* ' * 40000,
    };

    // The markdown package looked at the same place again, for ever: one short answer stopped the app, and again at
    // each open of its chat.
    test('formula marks with nothing between them are text', () {
      for (final empty in [r'$$ $$', r'\( \)', r'\[ \]']) {
        expect(toPlainText('a $empty b'), allOf(startsWith('a'), endsWith('b')), reason: empty);
      }
      expect(toPlainText(r'a $x$ b'), 'a x b');
    });

    test('on the screen and in a copy', () {
      for (final MapEntry(key: name, value: text) in texts.entries) {
        quick('screen $name', () => answerForScreen(text));
        quick('copy $name', () => toPlainText(text));
      }
    });

    test('in the voice', () {
      quick('tag', () => speakable('<a${' x="a"' * 60}'));
      for (final MapEntry(key: name, value: text) in texts.entries) {
        quick('voice $name', () => speakable(text));
      }
    });

    test('at Continue', () {
      for (final MapEntry(key: name, value: text) in texts.entries) {
        quick('continue $name', () => joinContinuation(text, 'and the next part of it', done: true));
        quick('continue with $name', () => joinContinuation('The first part', text, done: true));
      }
    });

    testWidgets('a heavy answer shows as plain text, with a note', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(child: MessageView(message: Message('assistant', '[a](' * 3000))),
          ),
        ),
      );
      expect(find.textContaining('too large to format'), findsOneWidget);
    });

    // Each of these stopped the app for seconds to minutes (review of 2026-12-20).
    test('a long run of "_" in a word does not stop the estimate', () {
      final watch = Stopwatch()..start();
      expect(answerForScreen('a${'_' * 100000}a').format, isTrue);
      expect(answerForScreen('snake_case and __init__ and a_____b').format, isTrue);
      expect(watch.elapsed, lessThan(const Duration(seconds: 2)));
    });

    test('a long run of letters or digits with no space after it shows as plain text', () {
      final watch = Stopwatch()..start();
      // Before a full stop, at the end of the text (an answer that still comes), and after "3.".
      expect(answerForScreen('The sequence: ${'ACGT' * 5000}.').format, isFalse);
      expect(answerForScreen('The sequence: ${'ACGT' * 5000}').format, isFalse);
      expect(answerForScreen('Pi is 3.${'1415926535' * 500}').format, isFalse);
      // With a space after it the package is quick.
      expect(answerForScreen('The sequence: ${'ACGT' * 5000} is long.').format, isTrue);
      expect(watch.elapsed, lessThan(const Duration(seconds: 2)));
    });

    test('a formula that defines a command, or a very long one, shows as its text', () {
      expect(formulaAsText(r'\newcommand{\a}[1]{#1#1#1#1}\a{\a{x}}'), isTrue);
      for (final command in [r'\renewcommand', r'\providecommand', r'\def', r'\gdef', r'\edef', r'\xdef', r'\let', r'\global']) {
        expect(formulaAsText('$command{x}{y}'), isTrue, reason: command);
      }
      expect(formulaAsText('x' * 2001), isTrue);
      // Commands that only start with the same letters.
      expect(formulaAsText(r'\left( \frac{a}{b} \right) \le \delta \leq \lett'), isFalse);
      expect(formulaAsText(r'\int_0^1 x^2 \, dx = \frac{1}{3}'), isFalse);
    });

    testWidgets('a formula that defines a command is not drawn', (tester) async {
      final body = List.filled(100, '#1').join();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(child: MessageView(message: Message('assistant', 'See:\n\n\$\$\\newcommand{\\a}[1]{$body}\\a{\\a{${'x' * 100}}}\$\$'))),
          ),
        ),
      );
      expect(find.byType(Math), findsNothing);
      expect(find.textContaining(r'\newcommand'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    test('a long word of letters is formatted', () {
      expect(answerForScreen('The sequence: ${'ACGT' * 300}.').format, isTrue);
      expect(answerForScreen(List.filled(1800, 'foo_bar').join(' ')).format, isTrue);
    });

    test('normal long answers are still formatted', () {
      final prose = 'The **Bobcats** play at [the stadium](https://msubobcats.com), and \\(x^2\\) is math. ' * 8;
      final answer = [
        for (var i = 1; i <= 40; i++) '## Part $i\n\n$prose\n\n- one [x]\n- two `a[0]`\n\n| a | b |\n|---|---|\n| $i | [c] |',
        '```python\n${'a[i][j] = b[i][j] + c[(i)][(j)]\n' * 900}```',
        '```\n${'iVBORw0KGgo' * 900}\n```',
      ].join('\n\n');
      expect(answer.length, greaterThan(60000));
      expect(answerForScreen(answer).format, isTrue);
    });
  });

  test('the voice still drops tags, and says when it stops before the end', () {
    expect(speakable('<a href="https://x.org/a b">Go</a> <img src=x.png> now'), 'Go now');
    expect(speakable("<span class='a' id=b>Hi</span>"), 'Hi');
    final long = speakable('Go Cats. ' * 2000);
    expect(long, endsWith('The rest of the answer is on the screen.'));
    expect(long.length, lessThan(maxSpoken + 100));
  });

  test('divider rows are the same as before', () {
    for (final ok in ['|---|', '|---|---|', '---|---', ':-: | -', ' | --- | :--: | ', '|-']) {
      expect(fixTables('| a | b |\n$ok\n| 1 | 2 |'), contains('| ${ok.contains(':') ? '' : '-'}'), reason: ok);
      expect(widestTable('| a | b |\n$ok'), 2, reason: ok);
    }
    for (final no in ['||', '|', '| a |', '|---|x|', '|---||', '|-- -|', '| |---|']) {
      expect(widestTable('| a | b |\n$no'), 0, reason: no);
    }
  });

  test('a copied table cell cannot be a formula of a spreadsheet', () {
    String cell(String text) => toPlainText('| h |\n|---|\n| $text |').split('\n').last;
    expect(cell('=HYPERLINK("http://x.org","a")'), startsWith("'="));
    expect(cell('=1+1'), "'=1+1");
    expect(cell('@SUM(A1)'), "'@SUM(A1)");
    expect(cell('+cmd\\|x'), startsWith("'+"));
    expect(cell('-SUM(A1)'), "'-SUM(A1)");
    expect(cell('**=SUM(A1)**'), "'=SUM(A1)");
    // Not only in a table: a paragraph with a tab, or a line that starts a formula.
    final copy = toPlainText('Sum\t=HYPERLINK("https://e.example/?"&A1,"x")\n\n=WEBSERVICE("https://e.example")');
    expect(copy, 'Sum\t\'=HYPERLINK("https://e.example/?"&A1,"x")\n\n\'=WEBSERVICE("https://e.example")');
    expect(toPlainText('```\n=SUM(A1)\n```'), '=SUM(A1)');
    expect(toPlainText('${'[a](' * 3000}\n=SUM(A1)').split('\n').last, "'=SUM(A1)");
    for (final same in ['-5', '+3.2%', '-', '=', '- 40 °F', 'a = b', '-5 to +5', '(406) 994-0211']) {
      expect(cell(same), same);
    }
    expect(toPlainText('| h |\n|---|\n| a\t=SUM(A1) |'), isNot(contains('\t')));
  });

  group('links', () {
    test('the address shows as the link only when it is the address', () {
      bool shows(String label, String href) => showsAddress(label, answerUri(href)!);
      expect(shows('https://www.montana.edu/', 'https://www.montana.edu'), isTrue);
      expect(shows('montana.edu/registrar', 'https://montana.edu/registrar'), isTrue);
      expect(shows('help@montana.edu', 'mailto:help@montana.edu'), isTrue);
      expect(shows('montana.edu', 'https://evil.example'), isFalse);
      expect(shows('https://montana.edu', 'http://montana.edu'), isFalse);
      expect(shows('HTTPS://montana.edu', 'https://montana.edu'), isTrue);
      expect(shows('https://montana.edu@evil.example', 'https://montana.edu@evil.example'), isFalse);
      expect(shows('MSU sign-in', 'https://evil.example'), isFalse);
      for (final no in ['javascript:alert(1)', 'file:///etc/passwd', 'tel:911', 'https:///x', null]) {
        expect(answerUri(no), isNull, reason: '$no');
      }
    });

    testWidgets('a link and a picture show the real address first', (tester) async {
      final opened = <String>[];
      final before = openOutside;
      openOutside = (uri) async {
        opened.add('$uri');
        return true;
      };
      addTearDown(() => openOutside = before);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: MessageView(message: Message('assistant', '[MSU sign-in](https://evil.example/login)\n\n![Map](https://pics.example/a.png)'))),
        ),
      );
      await tester.tapOnText(find.textRange.ofSubstring('MSU sign-in'));
      await tester.pumpAndSettle();
      expect(find.text('evil.example'), findsOneWidget);
      expect(find.text('https://evil.example/login'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(opened, isEmpty);

      await tester.tap(find.text('Picture: Map'));
      await tester.pumpAndSettle();
      expect(find.text('pics.example'), findsOneWidget);
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(opened, ['https://pics.example/a.png']);
    });
  });

  group('iPhone backup', () {
    late List<Object?> marked;
    var works = true;
    setUp(() {
      TestWidgetsFlutterBinding.ensureInitialized();
      marked = [];
      works = true;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(privateFilesChannel, (call) async {
        marked.add(call.arguments);
        return works;
      });
    });
    tearDown(() => debugDefaultTargetPlatformOverride = null);

    test('the files of an older version move to the folder with the mark, and no chat is lost', () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      await ChatStore(Directory('${dir.path}/chats')).save(Chat.create()..messages.add(Message('user', 'Old')));
      File('${dir.path}/problems.json').writeAsStringSync('[]');
      for (var start = 0; start < 2; start++) {
        final files = await PrivateFiles.open(dir);
        expect(files.excluded, isTrue);
        expect(files.path('chats'), '${dir.path}/private/chats');
        expect((await ChatStore(Directory(files.path('chats'))).list()).single.messages.single.text, 'Old');
        expect(files.path('problems.json'), '${dir.path}/private/problems.json');
        expect(files.path('requests.json'), '${dir.path}/private/requests.json');
      }
      expect(marked, ['${dir.path}/private', '${dir.path}/private']);
      expect(Directory('${dir.path}/chats').existsSync(), isFalse);
    });

    test('a mark that fails is known; Android stays as it was', () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      works = false;
      expect((await PrivateFiles.open(dir)).excluded, isFalse);
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      marked.clear();
      expect((await PrivateFiles.open(dir)).path('chats'), '${dir.path}/chats');
      expect(marked, isEmpty);
    });
  });
}
