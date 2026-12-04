// The plain text of an answer, for Copy and for the Select Text screen. A review of a similar app gave it two
// stars for a copy that was full of ** and ##.

import 'package:catai/chats.dart';
import 'package:catai/copy_text.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('no markdown marks: headings, bold, italic, inline code, strike', () {
    expect(
      toPlainText('## Hours\n\nThe library is **open** until *midnight*, see `hours.txt`. ~~Old~~'),
      'Hours\n\nThe library is open until midnight, see hours.txt. Old',
    );
    expect(toPlainText('# One\n## Two\ntext'), 'One\n\nTwo\n\ntext');
  });

  test('paragraphs keep an empty line between them', () {
    expect(toPlainText('First paragraph.\n\nSecond paragraph.\n\n\n\nThird.'), 'First paragraph.\n\nSecond paragraph.\n\nThird.');
  });

  test('lists: bullets, numbers, and lists inside lists', () {
    expect(toPlainText('- one\n- two\n- three'), '• one\n• two\n• three');
    expect(toPlainText('1. first\n2. second'), '1. first\n2. second');
    expect(toPlainText('3. third\n4. fourth'), '3. third\n4. fourth');
    expect(toPlainText('1. a\n   - b\n   - c\n2. d'), '1. a\n  • b\n  • c\n2. d');
    // A list with empty lines between the items is still one line for each item.
    expect(toPlainText('- one\n\n- two'), '• one\n• two');
    expect(toPlainText('- [ ] open\n- [x] done'), '• [ ] open\n• [x] done');
  });

  test('a table has a tab between the cells, so it pastes into a spreadsheet', () {
    expect(toPlainText('| Sport | Season |\n|---|---|\n| Football | Fall |\n| Skiing | Winter |'), 'Sport\tSeason\nFootball\tFall\nSkiing\tWinter');
    // A table that the model wrote wrong is repaired first, as on the screen.
    expect(toPlainText('| A | B | C |\n|---|---|\n| 1 | 2 | 3 |'), 'A\tB\tC\n1\t2\t3');
    expect(toPlainText('| A | B |\n|---|---|\n| **x** | |'), 'A\tB\nx');
    // An empty cell in the middle keeps its tab.
    expect(toPlainText('| A | B | C |\n|---|---|---|\n| 1 | | 3 |'), 'A\tB\tC\n1\t\t3');
  });

  test('code is as it is, with no fence, and its marks are not markdown', () {
    expect(
      toPlainText('Use this:\n\n```python\ndef f(x):\n    return x ** 2  # **not bold**\n```\n\nDone.'),
      'Use this:\n\ndef f(x):\n    return x ** 2  # **not bold**\n\nDone.',
    );
    // An answer that stopped inside a code block.
    expect(toPlainText('```\nprint(1)'), 'print(1)');
  });

  test('links and pictures', () {
    expect(toPlainText('See [the page](https://www.montana.edu/x) now.'), 'See the page (https://www.montana.edu/x) now.');
    expect(toPlainText('<https://www.montana.edu>'), 'https://www.montana.edu');
    expect(toPlainText('![a cat](https://example.com/cat.png)'), 'Picture: a cat (https://example.com/cat.png)');
  });

  test('a formula is text that a person can read, and a price stays a price', () {
    expect(toPlainText(r'Energy is $E = mc^2$.'), 'Energy is E = mc^2.');
    expect(texAsText(r'x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}'), 'x = (-b ± √(b^2 - 4ac))/(2a)');
    expect(texAsText(r'P(t) = P_0 \cdot e^{rt}'), 'P(t) = P_0 · e^{rt}');
    expect(texAsText(r'P_0 = 52{,}000 \text{ people}'), 'P_0 = 52,000 people');
    expect(texAsText(r'\alpha \leq \beta \times 2'), 'α ≤ β × 2');
    // A command that the app does not know stays: no part of the formula is lost.
    expect(texAsText(r'\mathbb{R}^n \oint f'), r'\mathbb{R}^n \oint f');
    expect(toPlainText('So:\n\$\$\n\\frac{a}{b}\n\$\$\nEnd.'), 'So:\n\n(a)/(b)\n\nEnd.');
    expect(toPlainText(r'It costs $5 and $10.'), r'It costs $5 and $10.');
  });

  test('quotes, rules, line breaks, and HTML as text', () {
    expect(toPlainText('> a quote\n> of two lines'), '> a quote\n> of two lines');
    expect(toPlainText('above\n\n---\n\nbelow'), 'above\n\n———\n\nbelow');
    expect(toPlainText('one  \ntwo'), 'one\ntwo');
    expect(toPlainText('a <b>tag</b> stays'), contains('tag'));
    expect(toPlainText(''), '');
    expect(toPlainText('plain text'), 'plain text');
  });

  test('a full answer has no ** or ## and no table bars', () {
    const answer =
        '# Bozeman\n\nBozeman is a **small city**.\n\n- Fishing\n- Hiking\n\n| Feature | Detail |\n|---|---|\n| Elevation | ~5,300 ft |\n\n```python\nprint("hi")\n```\n';
    final text = toPlainText(answer);
    expect(text, 'Bozeman\n\nBozeman is a small city.\n\n• Fishing\n• Hiking\n\nFeature\tDetail\nElevation\t~5,300 ft\n\nprint("hi")');
    for (final mark in ['**', '##', '|', '```']) {
      expect(text, isNot(contains(mark)), reason: mark);
    }
  });

  test('a chat as plain text has You and CatChat, and no marks', () {
    final chat = Chat(
      id: '1',
      messages: [Message('user', 'Tell me about **Bozeman**'), Message('assistant', '## Bozeman\n\nA *city*.'), Message('assistant', '')],
    );
    expect(chatAsPlainText(chat), 'Tell me about **Bozeman**\n\nYou: Tell me about **Bozeman**\n\nCatChat:\nBozeman\n\nA city.');
  });

  testWidgets('the Select Text screen shows the plain text, and Copy all copies it', (tester) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') copied = (call.arguments as Map)['text'] as String;
      return null;
    });
    final text = toPlainText('## Title\n\nOne **bold** line.');
    await tester.pumpWidget(MaterialApp(home: SelectTextScreen(text: text)));
    expect(find.text('Select Text'), findsOneWidget);
    expect(find.text('Title\n\nOne bold line.'), findsOneWidget);
    expect(find.byType(SelectableText), findsOneWidget);
    await tester.tap(find.byTooltip('Copy all'));
    await tester.pump();
    expect(copied, 'Title\n\nOne bold line.');
    await tester.pump(const Duration(seconds: 2));
  });

  test('a formula as words for a screen reader', () {
    expect(texAsSpeech('E = mc^2'), 'E equals mc squared');
    expect(texAsSpeech(r'x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}'), 'x equals -b plus or minus the square root of b squared - 4ac over 2a');
    expect(texAsSpeech(r'P_0 \cdot e^{rt}'), 'P sub 0 times e to the power rt');
    expect(texAsSpeech(r'a \leq b'), 'a is less than or equal to b');
    // No TeX marks are left for the reader to spell.
    for (final tex in [r'\frac{a}{b}', r'x^{n+1}', r'\sqrt{x_i}']) {
      expect(texAsSpeech(tex), isNot(matches(RegExp(r'[\\{}^_]'))), reason: tex);
    }
  });
}
