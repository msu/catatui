import 'package:catai/markdown.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_math_fork/flutter_math.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:markdown/markdown.dart' as md;

void main() {
  test('fixTables does not change a correct table or plain text', () {
    const good = 'Here:\n\n| A | B |\n|---|:-:|\n| 1 | 2 |\n\nEnd.';
    expect(fixTables(good), 'Here:\n\n| A | B |\n| --- | :-: |\n| 1 | 2 |\n\nEnd.');
    expect(fixTables('No table here.\nA | B is only text.'), 'No table here.\nA | B is only text.');
    expect(fixTables('Title | sub\n---'), 'Title | sub\n---');
  });

  test('fixTables gives the divider row the columns of the header', () {
    expect(fixTables('| A | B | C |\n|---|---|\n| 1 | 2 | 3 |'), '| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |');
    expect(fixTables('| A | B |\n|:--|--:|---|---|\n| 1 | 2 |'), '| A | B |\n| :-- | --: |\n| 1 | 2 |');
  });

  test('fixTables removes empty lines between the rows', () {
    expect(fixTables('| A | B |\n\n|---|---|\n\n| 1 | 2 |\n\n| 3 | 4 |\n\nEnd.'), '| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n\nEnd.');
  });

  test('fixTables does not change a code fence', () {
    const code = '```\n| A | B | C |\n|---|---|\n```';
    expect(fixTables(code), code);
  });

  String html(String text) => md.markdownToHtml(text, inlineSyntaxes: [MathSyntax()]);

  test('MathSyntax finds math in a line and on its own lines', () {
    expect(html(r'So $E = mc^2$ holds.'), contains('<math display="false">E = mc^2</math>'));
    expect(html(r'So \(a_1 + a_2\) holds.'), contains('<math display="false">a_1 + a_2</math>'));
    expect(html('\$\$\n\\frac{a}{b}\n\$\$'), contains('<math display="true">\\frac{a}{b}</math>'));
    expect(html(r'\[ x^2 \]'), contains('<math display="true">x^2</math>'));
    // The _ and * in math are not emphasis.
    expect(html(r'$a_b * c_d * e$'), isNot(contains('<em>')));
  });

  test('MathSyntax leaves prices, code, and a single dollar sign', () {
    for (final text in [r'It costs $5 and $10.', r'From $5-$10 a month.', r'Only $20.', r'Use `$x$` in code.', r'$ x $']) {
      expect(html(text), isNot(contains('<math')), reason: text);
    }
  });

  test('fixMath makes each block formula a paragraph', () {
    expect(fixMath('Two:\n\$\$a=1\$\$\n\$\$b=2\$\$\nEnd.'), 'Two:\n\n\$\$a=1\$\$\n\n\$\$b=2\$\$\n\nEnd.');
    expect(fixMath('So\n\$\$\nx = 1\n\$\$\nand\n\\[\ny = 2\n\\]'), 'So\n\n\$\$ x = 1 \$\$\n\nand\n\n\\[ y = 2 \\]');
    // Already paragraphs, math in a line, code, and a block with no end: no change.
    for (final same in ['A\n\n\$\$a=1\$\$\n\nB', r'Inline $a$ and $$b$$ in a line.', '```\n\$\$a\$\$\n\$\$b\$\$\n```', 'Open\n\$\$\na = 1', 'No math here.']) {
      expect(fixMath(same), same, reason: same);
    }
    expect(
      html(fixMath('\$\$a=1\$\$\n\$\$b=2\$\$')),
      allOf(contains('<p><math display="true">a=1</math></p>'), contains('<p><math display="true">b=2</math></p>')),
    );
  });

  test('widestTable counts the columns of the widest table', () {
    expect(widestTable('No table here. A | B is only text.'), 0);
    expect(widestTable('| A | B |\n|---|---|\n| 1 | 2 |'), 2);
    expect(widestTable('A | B | C\n---|---|---\n1 | 2 | 3'), 3);
    expect(widestTable('| A | B |\n|---|---|\n| 1 | 2 |\n\ntext\n\n| A | B | C | D | E |\n|---|---|---|---|---|\n| 1 | 2 | 3 | 4 | 5 |'), 5);
  });

  testWidgets('a formula in a line grows with the text size one time, not two', (tester) async {
    Future<double> height(double scale) async {
      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: MediaQueryData(size: const Size(800, 600), textScaler: TextScaler.linear(scale)),
            child: Scaffold(
              body: Center(child: inlineFormula('x^2', Math.tex('x^2', textStyle: const TextStyle(fontSize: 16)))),
            ),
          ),
        ),
      );
      final box = tester.renderObject<RenderBox>(find.byType(Math));
      return box.localToGlobal(box.size.bottomLeft(Offset.zero)).dy - box.localToGlobal(Offset.zero).dy;
    }

    final normal = await height(1);
    expect(await height(2) / normal, closeTo(2, 0.1));
  });
}
