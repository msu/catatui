// What models write and markdown does not show well: found by a test of about 100 odd answers on 2026-12-03.

import 'package:catai/chat_screen.dart';
import 'package:catai/chats.dart';
import 'package:catai/copy_text.dart';
import 'package:catai/markdown.dart';
import 'package:catai/voice.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_math_fork/flutter_math.dart';
import 'package:flutter_test/flutter_test.dart';

// "$$" as text: a "$" before a quote or a brace is hard to read in a Dart string.
const dd = r'$$';

void main() {
  test('the reasoning of a model in <think> is not a part of the answer', () {
    expect(stripThinking('<think>\nThe user asks.\n\nI answer.\n</think>\n\nHelena.'), 'Helena.');
    // The answer still comes: nothing to show yet.
    expect(stripThinking('<think>\nThe user asks'), '');
    // Only the end mark.
    expect(stripThinking('The user asks.\n</think>\nHelena.'), 'Helena.');
    expect(stripThinking('I think that Helena is the capital.'), 'I think that Helena is the capital.');
    expect(toPlainText('<think>secret plan</think>Helena.'), 'Helena.');
    expect(speakable('<think>secret plan</think>Helena.'), 'Helena.');
  });

  test('HTML tags of a model are markdown or go; code does not change', () {
    expect(cleanAnswer('Line one<br>line two<br/>end'), 'Line one  \nline two  \nend');
    expect(cleanAnswer('| a<br>b | c |'), '| a b | c |');
    expect(cleanAnswer('H<sub>2</sub>O and x<sup>2</sup>'), 'H2O and x^2');
    expect(cleanAnswer('A <b>bold</b> and <i>slanted</i> <span style="color:red">word</span>.'), 'A **bold** and *slanted* word.');
    expect(cleanAnswer('<details>\n<summary>More</summary>\nText\n</details>'), '\nMore\nText\n');
    expect(cleanAnswer('Use `<br>` here.\n```html\n<b>x</b><br>\n```'), 'Use `<br>` here.\n```html\n<b>x</b><br>\n```');
    // A type is not a tag.
    expect(cleanAnswer('A Box<B> and List<i>'), 'A Box<B> and List<i>');
  });

  test('one "~" is text; "**Note:**text" is bold; a "|" in code in a table stays in its cell', () {
    expect(cleanAnswer('It takes ~5 minutes to ~10 minutes.'), r'It takes \~5 minutes to \~10 minutes.');
    expect(cleanAnswer('This is ~~wrong~~ right.'), 'This is ~~wrong~~ right.');
    expect(cleanAnswer(r'The length is $5~\text{m}$ or ~6.'), r'The length is $5~\text{m}$ or ~6.');
    expect(cleanAnswer('**Note:**text and **重要：**内容'), '**Note:** text and **重要：** 内容');
    expect(cleanAnswer('**Bold** text stays.'), '**Bold** text stays.');
    expect(cleanAnswer('| `a|b` | c |'), r'| `a\|b` | c |');
  });

  test('a code block ends with a fence of its own kind: the code in it does not change', () {
    const code = '~~~markdown\n| a | b |\n\n|---|\n```\n$dd\nx\n$dd\n~~~';
    expect(fixMath(fixTables(cleanAnswer('$code\n\nAfter<br>it.'))), '$code\n\nAfter  \nit.');
    final fences = FenceTracker();
    expect(
      [
        for (final line in ['````', '```', 'code', '````', 'text']) fences.code(line),
      ],
      [true, true, true, true, false],
    );
  });

  test('a formula block with an empty line, or a line that starts with "+", is one formula', () {
    expect(fixMath('Sum:\n$dd\na\n\n+ b\n- c\n$dd\nEnd.'), 'Sum:\n\n$dd a + b - c $dd\n\nEnd.');
  });

  test('align and equation are drawn as aligned; a label goes', () {
    expect(texForScreen(r'\begin{align*} a &= b \\ c &= d \end{align*}'), r'\begin{aligned} a &= b \\ c &= d \end{aligned}');
    expect(texForScreen(r'\begin{equation} E = mc^2 \label{eq:1} \nonumber \end{equation}').trim(), r'E = mc^2');
  });

  testWidgets('the screen: no raw tags, "arr\\[0\\]" is no formula, a wide formula in a line does not overflow', (tester) async {
    Future<void> show(String text) => tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(children: [MessageView(message: Message('assistant', text))]),
        ),
      ),
    );
    await show('<think>plan</think>Water is H<sub>2</sub>O.<br>**Note:**it is wet.');
    expect(find.textContaining('think', findRichText: true), findsNothing);
    expect(find.textContaining('<', findRichText: true), findsNothing);
    expect(find.textContaining('**', findRichText: true), findsNothing);
    expect(tester.takeException(), isNull);

    await show(r'Use arr\[0\] and arr\[1\] here.');
    expect(find.byType(Math), findsNothing);

    await show(r'The sum is \[ a + b \] here.');
    expect(find.byType(Math), findsOneWidget);

    final wide = List.filled(60, 'x_1 + y_2').join(' + ');
    await show('The value is \$$wide\$ in all.');
    expect(tester.takeException(), isNull);
  });

  testWidgets('a body with less height than the message box needs has no overflow: its bottom stays on the screen', (tester) async {
    Widget body(double height) => MaterialApp(
      home: Scaffold(
        body: Align(
          alignment: Alignment.topCenter,
          child: SizedBox(
            height: height,
            child: ShortBody(
              least: 76,
              child: Column(
                children: [
                  const Expanded(child: SizedBox()),
                  Container(height: 70, color: Colors.blue, child: const Text('Message box')),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpWidget(body(30));
    expect(tester.takeException(), isNull);
    expect(find.text('Message box'), findsOneWidget);
    await tester.pumpWidget(body(300));
    expect(tester.takeException(), isNull);
  });
}
