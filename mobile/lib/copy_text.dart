// An answer as plain text, for Copy and for the Select Text screen: no markdown marks (**, ##, `), lists with
// bullets, tables with a tab between the cells (so they paste into a spreadsheet), and code as it is.
// A review of a similar app gave it two stars for a copy that was full of ** and ##. See src/md/features/mobile.md, "Copy".

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:markdown/markdown.dart' as md;

import 'chats.dart';
import 'markdown.dart';

// The markdown of an answer as plain text.
String toPlainText(String markdown) {
  // The same repairs as the screen (fixTables, fixMath), so the copy has what the student sees.
  final answer = answerForScreen(markdown);
  if (!answer.format) return answer.text.split('\n').map(_safeLine).join('\n');
  final document = md.Document(extensionSet: md.ExtensionSet.gitHubFlavored, inlineSyntaxes: [MathSyntax()], encodeHtml: false);
  final nodes = document.parse(answer.text);
  return _blocks(nodes, 0).trim();
}

// No spaces at the end of a line, and not more than one empty line. Not for code: code stays as it is.
String _tidy(String text) {
  final lines = text.split('\n');
  return [for (final (i, line) in lines.indexed) i < lines.length - 1 ? withoutEnd(line, ' ') : line].join('\n').replaceAll(RegExp(r'\n{3,}'), '\n\n');
}

// The text without the [mark] characters at its end. Not a pattern (r' +$'): on a long run of the mark in the middle
// of the text that takes seconds.
String withoutEnd(String text, String mark) {
  var end = text.length;
  while (end > 0 && text[end - 1] == mark) {
    end--;
  }
  return text.substring(0, end);
}

// A chat as plain text: "You:" and "CatChat:" before the messages.
String chatAsPlainText(Chat chat) => [
  chat.title,
  for (final m in chat.messages)
    if (m.text.trim().isNotEmpty) m.role == 'user' ? 'You: ${m.text.trim()}' : 'CatChat:\n${toPlainText(m.text)}',
].join('\n\n');

const _blockTags = {'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'pre', 'blockquote', 'table', 'hr'};

String _blocks(List<md.Node> nodes, int depth) {
  final parts = <String>[];
  final run = <md.Node>[];
  void endRun() {
    if (run.isEmpty) return;
    final text = _safe(_tidy(_inline(run).trim()));
    if (text.isNotEmpty) parts.add(text);
    run.clear();
  }

  for (final node in nodes) {
    if (node is md.Element && _blockTags.contains(node.tag)) {
      endRun();
      final text = node.tag == 'pre' ? _block(node, depth) : _safe(_tidy(_block(node, depth)));
      if (text.isNotEmpty) parts.add(text);
    } else {
      run.add(node);
    }
  }
  endRun();
  return parts.join('\n\n');
}

String _block(md.Element e, int depth) {
  final children = e.children ?? const <md.Node>[];
  switch (e.tag) {
    case 'pre':
      // The code as it is, with no fence.
      return withoutEnd(e.textContent, '\n');
    case 'blockquote':
      return _blocks(children, depth).split('\n').map((line) => line.isEmpty ? '>' : '> $line').join('\n');
    case 'ul':
    case 'ol':
      return _list(e, depth);
    case 'table':
      return _table(e);
    case 'hr':
      return '———';
    default:
      return _inline(children).trim();
  }
}

String _list(md.Element list, int depth) {
  final indent = '  ' * depth;
  var number = int.tryParse(list.attributes['start'] ?? '') ?? 1;
  final lines = <String>[];
  for (final item in (list.children ?? const <md.Node>[]).whereType<md.Element>()) {
    final mark = list.tag == 'ol' ? '${number++}. ' : '• ';
    final inline = <md.Node>[];
    final nested = <String>[];
    for (final child in item.children ?? const <md.Node>[]) {
      if (child is md.Element && (child.tag == 'ul' || child.tag == 'ol')) {
        nested.add(_list(child, depth + 1));
      } else if (child is md.Element && _blockTags.contains(child.tag)) {
        // A list with empty lines between the items has a paragraph in each item.
        final text = _block(child, depth + 1);
        if (inline.isEmpty && nested.isEmpty && child.tag == 'p') {
          inline.add(md.Text(text));
        } else {
          nested.add(text.split('\n').map((l) => '$indent  $l').join('\n'));
        }
      } else {
        inline.add(child);
      }
    }
    lines.add('$indent$mark${_inline(inline).trim()}');
    lines.addAll(nested);
  }
  return lines.join('\n');
}

final _formulaPart = RegExp(r'[(|!\[=@&]');

// Text that is not code: no line and no part after a tab starts a formula (see _safeCell). A paragraph can have
// tabs too, and each line of a paste is a row of the spreadsheet.
String _safe(String text) => text.split('\n').map(_safeLine).join('\n');

String _safeLine(String line) => line
    .split('\t')
    .map((part) {
      final cell = _safeCell(part);
      // Only a part that changed: the spaces of the others stay.
      return cell.startsWith("'") && !part.trimLeft().startsWith("'") ? "'${part.trimLeft()}" : part;
    })
    .join('\t');

// A spreadsheet runs a cell that starts with "=" (or "+", "-", "@") as a formula, and a formula can send the sheet to
// a web address. The answer is not the student's own text, so such a cell gets a ' before it: the spreadsheet then
// shows it as text. A number ("-5", "+3%") and a mark alone ("-") stay as they are.
String _safeCell(String text) {
  // A tab in the cell would start a new cell.
  final cell = text.replaceAll('\t', ' ').trim();
  if (cell.length < 2) return cell;
  return switch (cell[0]) {
    '=' || '@' || '＝' || '＠' => "'$cell",
    '+' || '-' || '＋' || '－' when _formulaPart.hasMatch(cell) => "'$cell",
    _ => cell,
  };
}

// A row is one line, with a tab between the cells.
String _table(md.Element table) {
  final rows = <String>[];
  void visit(md.Element e) {
    if (e.tag == 'tr') {
      rows.add(
        [
          for (final cell in (e.children ?? const <md.Node>[]).whereType<md.Element>())
            _safeCell(_inline(cell.children ?? const <md.Node>[]).split('\n').map((l) => l.trim()).where((l) => l.isNotEmpty).join(' ')),
        ].join('\t'),
      );
    } else {
      (e.children ?? const <md.Node>[]).whereType<md.Element>().forEach(visit);
    }
  }

  visit(table);
  return rows.join('\n');
}

String _inline(List<md.Node> nodes) {
  final out = StringBuffer();
  for (final node in nodes) {
    if (node is md.Text) {
      out.write(node.text);
      continue;
    }
    if (node is! md.Element) {
      out.write(node.textContent);
      continue;
    }
    final children = node.children ?? const <md.Node>[];
    switch (node.tag) {
      case 'br':
        out.write('\n');
      case 'a':
        final text = _inline(children);
        final href = node.attributes['href'] ?? '';
        out.write(href.isEmpty || href == text || href == 'mailto:$text' ? text : '$text ($href)');
      case 'img':
        // The same words as the link that the screen shows in the place of a picture.
        final alt = (node.attributes['alt'] ?? '').trim();
        final src = node.attributes['src'] ?? '';
        out.write(alt.isEmpty ? 'Picture: $src' : 'Picture: $alt ($src)');
      case 'math':
        // A formula as text that a person can read: no $ marks, and the common TeX commands as their signs.
        out.write(texAsText(node.textContent));
      case 'input':
        out.write(node.attributes.containsKey('checked') ? '[x] ' : '[ ] ');
      default:
        out.write(_blockTags.contains(node.tag) ? _block(node, 0) : _inline(children));
    }
  }
  return out.toString();
}

const _texSigns = {
  r'\cdot': '·',
  r'\times': '×',
  r'\div': '÷',
  r'\pm': '±',
  r'\leq': '≤',
  r'\le': '≤',
  r'\geq': '≥',
  r'\ge': '≥',
  r'\neq': '≠',
  r'\ne': '≠',
  r'\approx': '≈',
  r'\infty': '∞',
  r'\rightarrow': '→',
  r'\Rightarrow': '⇒',
  r'\to': '→',
  r'\sum': 'Σ',
  r'\prod': 'Π',
  r'\int': '∫',
  r'\partial': '∂',
  r'\alpha': 'α',
  r'\beta': 'β',
  r'\gamma': 'γ',
  r'\delta': 'δ',
  r'\Delta': 'Δ',
  r'\epsilon': 'ε',
  r'\theta': 'θ',
  r'\lambda': 'λ',
  r'\mu': 'μ',
  r'\pi': 'π',
  r'\rho': 'ρ',
  r'\sigma': 'σ',
  r'\tau': 'τ',
  r'\phi': 'φ',
  r'\omega': 'ω',
  r'\Omega': 'Ω',
  r'\ldots': '...',
  r'\dots': '...',
  r'\cdots': '...',
  r'\%': '%',
  r'\$': r'$',
  r'\,': ' ',
  r'\;': ' ',
  r'\!': '',
  r'\ ': ' ',
  r'{,}': ',',
};
final _texSign = RegExp(r'\\[A-Za-z]+|\\[%$,;! ]|\{,\}');
final _texFraction = RegExp(r'\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}');
final _texRoot = RegExp(r'\\sqrt\{([^{}]*)\}');
final _texText = RegExp(r'\\(?:text|mathrm|mathbf|mathit|operatorname|boxed)\{([^{}]*)\}');
final _texSize = RegExp(r'\\(?:left|right|displaystyle|quad|qquad)(?![A-Za-z])');

// A formula for a copy: "x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}" gives "x = (-b ± √(b^2 - 4ac))/(2a)".
// A command that this does not know stays as it is: the copy must not lose a part of the formula.
String texAsText(String tex) {
  var text = tex.replaceAll(_texSize, '');
  // The inner parts first: a root in a fraction, text in a root.
  for (var round = 0; round < 6; round++) {
    final next = text
        .replaceAllMapped(_texText, (m) => m[1]!)
        .replaceAllMapped(_texRoot, (m) => '√(${m[1]})')
        .replaceAllMapped(_texFraction, (m) => '(${m[1]})/(${m[2]})');
    if (next == text) break;
    text = next;
  }
  text = text.replaceAllMapped(_texSign, (m) => _texSigns[m[0]] ?? m[0]!);
  return text.replaceAll(RegExp(r'\s+'), ' ').trim();
}

final _speechFraction = RegExp(r'\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}');
final _speechRoot = RegExp(r'\\sqrt\{([^{}]*)\}');
final _speechPower = RegExp(r'\^(?:\{([^{}]*)\}|([A-Za-z0-9]))');
final _speechSub = RegExp(r'_(?:\{([^{}]*)\}|([A-Za-z0-9]))');
const _speechSigns = {
  '±': ' plus or minus ',
  '·': ' times ',
  '×': ' times ',
  '÷': ' divided by ',
  '≤': ' is less than or equal to ',
  '≥': ' is greater than or equal to ',
  '≠': ' is not equal to ',
  '≈': ' is about ',
  '=': ' equals ',
  '→': ' goes to ',
  '∞': ' infinity ',
  'Σ': ' the sum of ',
  '∫': ' the integral of ',
  '√': ' the square root of ',
};

// A formula as words for a screen reader: "x = \frac{a}{b^2}" gives "x equals a over b squared".
// The raw TeX ("backslash frac open brace...") says nothing to a person who hears it.
String texAsSpeech(String tex) {
  var text = tex;
  for (var round = 0; round < 6; round++) {
    final next = text
        .replaceAllMapped(_speechRoot, (m) => ' the square root of ${m[1]} ')
        .replaceAllMapped(_speechFraction, (m) => ' ${m[1]} over ${m[2]} ')
        .replaceAllMapped(_speechPower, (m) {
          final power = m[1] ?? m[2]!;
          return power == '2' ? ' squared ' : (power == '3' ? ' cubed ' : ' to the power $power ');
        })
        .replaceAllMapped(_speechSub, (m) => ' sub ${m[1] ?? m[2]} ');
    if (next == text) break;
    text = next;
  }
  text = texAsText(text);
  _speechSigns.forEach((sign, words) => text = text.replaceAll(sign, words));
  return text.replaceAll(RegExp(r'[{}]'), ' ').replaceAll(RegExp(r'\s+'), ' ').trim();
}

// The Select Text screen: the answer as one plain text that the student can select in parts. In the chat a
// selection over more than one paragraph loses the line breaks (a limit of Flutter); here it does not.
class SelectTextScreen extends StatelessWidget {
  const SelectTextScreen({super.key, required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Select Text'),
        actions: [IconButton(tooltip: 'Copy all', icon: const Icon(Icons.copy), onPressed: () => copyText(context, text))],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: SizedBox(
            width: double.infinity,
            // A tab between the cells of a table is too narrow to see: four spaces show the columns here.
            child: SelectableText(text.replaceAll('\t', '    '), style: theme.textTheme.bodyLarge),
          ),
        ),
      ),
    );
  }
}
