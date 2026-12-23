// Markdown help for the answers: table repair, the code block with a Copy button, math, and pictures as links.

import 'package:flutter/foundation.dart';
// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:flutter_math_fork/flutter_math.dart';
import 'package:markdown/markdown.dart' as md;

import 'answer_link.dart';
import 'copy_text.dart' show texAsSpeech;

// The monospace font of the phone. Flutter has no "monospace" font on iOS.
String get monoFont => defaultTargetPlatform == TargetPlatform.iOS || defaultTargetPlatform == TargetPlatform.macOS ? 'Menlo' : 'monospace';

final _dividerCell = RegExp(r'^:?-+:?$');

// The line under the header of a table: "|---|:--:|". Not one pattern for the whole line: on a long line of spaces
// that took seconds, at each build of the answer.
bool _isDivider(String line) {
  var t = line.trim();
  if (t.startsWith('|')) t = t.substring(1);
  if (t.endsWith('|')) t = t.substring(0, t.length - 1);
  return t.split('|').every((c) => _dividerCell.hasMatch(c.trim()));
}

final _fence = RegExp(r'^\s*(```|~~~)');
final _pipe = RegExp(r'(?<!\\)\|');

// The cells of one table row.
List<String> _cells(String line) {
  var t = line.trim();
  if (t.startsWith('|')) t = t.substring(1);
  if (t.endsWith('|') && !t.endsWith(r'\|')) t = t.substring(0, t.length - 1);
  return [for (final c in t.split(_pipe)) c.trim()];
}

// Repair tables that the markdown package refuses, so they do not show as raw text with "|":
// a divider row with a different number of columns than the header, and empty lines between the rows.
// Text in a code fence does not change.
String fixTables(String text) {
  final lines = text.split('\n');
  final out = <String>[];
  final fences = FenceTracker();
  bool isDivider(String l) => l.contains('|') && _isDivider(l);
  bool isBlank(String l) => l.trim().isEmpty;

  var i = 0;
  while (i < lines.length) {
    final line = lines[i];
    if (fences.code(line) || !line.contains('|') || isDivider(line)) {
      out.add(line);
      i++;
      continue;
    }
    // A header row: the divider row is the next line, or the line after one empty line.
    var j = i + 1;
    if (j + 1 < lines.length && isBlank(lines[j])) j++;
    if (j >= lines.length || !isDivider(lines[j])) {
      out.add(line);
      i++;
      continue;
    }
    final columns = _cells(line).length;
    final marks = _cells(lines[j]);
    out.add(line);
    out.add('| ${[for (var k = 0; k < columns; k++) k < marks.length && marks[k].isNotEmpty ? marks[k] : '---'].join(' | ')} |');
    i = j + 1;
    // The rows: skip one empty line if a row comes after it.
    while (i < lines.length) {
      if (!isBlank(lines[i]) && lines[i].contains('|') && !_fence.hasMatch(lines[i])) {
        out.add(lines[i]);
        i++;
      } else if (isBlank(lines[i]) && i + 1 < lines.length && lines[i + 1].trimLeft().startsWith('|')) {
        i++;
      } else {
        break;
      }
    }
  }
  return out.join('\n');
}

// The version of Android (33 is Android 13), read at the start of the app. Null: not known, or not Android.
int? androidSdk;

void copyText(BuildContext context, String text) {
  Clipboard.setData(ClipboardData(text: text));
  // Android (13 and later) shows its own message for a copy, over the bottom of the screen. A second message
  // from the app under it covered the message box, and a tap there hit the Share button of Android.
  // Android 12 and earlier has no message of its own: there the app shows one.
  if (defaultTargetPlatform == TargetPlatform.android && (androidSdk ?? 33) >= 33) return;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(const SnackBar(content: Text('Copied'), duration: Duration(seconds: 3)));
}

// A code block: the language name, a Copy button, and the code in a monospace font. A long line scrolls to the side.
class CodeBlockBuilder extends MarkdownElementBuilder {
  @override
  bool isBlockElement() => true;

  @override
  Widget? visitElementAfterWithContext(BuildContext context, md.Element element, TextStyle? preferredStyle, TextStyle? parentStyle) {
    final theme = Theme.of(context);
    var code = element.textContent;
    if (code.endsWith('\n')) code = code.substring(0, code.length - 1);
    final first = element.children == null || element.children!.isEmpty ? null : element.children!.first;
    final cls = first is md.Element ? first.attributes['class'] ?? '' : '';
    final language = cls.startsWith('language-') ? cls.substring(9) : '';
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.symmetric(vertical: 4),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainer,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: theme.dividerColor),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // The language name and the Copy button are not a part of the answer: a selection does not take them.
          SelectionContainer.disabled(
            child: Padding(
              padding: const EdgeInsets.only(left: 12),
              child: Row(
                children: [
                  Expanded(child: Text(language, style: theme.textTheme.labelMedium)),
                  TextButton.icon(
                    onPressed: () => copyText(context, code),
                    icon: const Icon(Icons.copy, size: 16),
                    label: Text('Copy', semanticsLabel: language.isEmpty ? 'Copy code' : 'Copy $language code'),
                  ),
                ],
              ),
            ),
          ),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            // Not SelectableText: it takes the drag, and the long line does not scroll. The SelectionArea of the answer selects this text.
            child: Text(
              code,
              softWrap: false,
              style: TextStyle(fontFamily: monoFont, fontSize: 14, height: 1.35, color: theme.colorScheme.onSurface),
            ),
          ),
        ],
      ),
    );
  }
}

// A picture in an answer, shown as a link. The app does not get it: a request to another server tells that server
// about the student's phone, and the app talks only to CatChat.
class ImageLink extends StatelessWidget {
  const ImageLink({super.key, required this.uri, this.alt});
  final Uri uri;
  final String? alt;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final web = uri.scheme == 'https' || uri.scheme == 'http';
    final name = alt == null || alt!.trim().isEmpty ? uri.toString() : alt!.trim();
    return InkWell(
      onTap: web ? () => openAnswerLink(context, uri, label: name) : null,
      child: Text(
        'Picture: $name',
        style: theme.textTheme.bodyLarge?.copyWith(color: theme.colorScheme.primary, decoration: web ? TextDecoration.underline : null),
      ),
    );
  }
}

final _bareNumber = RegExp(r'^(\s*\d+)\.(\s*)$');

// An answer that is only a number with a point ("51.") is, for markdown, a list item with no text: the screen
// showed an empty item. The point gets a backslash, so the number shows as text. Only when the number is the
// whole answer: in a longer text a number alone in a line is the start of a list item that still comes.
String fixBareNumbers(String text) => text.replaceFirstMapped(_bareNumber, (m) => '${m[1]}\\.${m[2]}');

final _blockStart = RegExp(r'^\s*(\$\$|\\\[)');

// Puts an empty line before and after each block formula ($$...$$ or \[...\] that starts a line), so each one is a
// paragraph. Without this, formulas on lines one after the other are one paragraph and show side by side.
String fixMath(String text) {
  if (!text.contains(r'$$') && !text.contains(r'\[')) return text;
  final lines = text.split('\n');
  final out = <String>[];
  final fences = FenceTracker();
  // Inside a formula that started in the middle of a line ("The energy is $$"): its end mark on a line of its
  // own is the end, not the start of a new formula.
  var open = false;
  for (var i = 0; i < lines.length; i++) {
    final fence = fences.code(lines[i]);
    final marks = fence ? 0 : r'$$'.allMatches(lines[i]).length;
    if (open) {
      out.add(lines[i]);
      if (marks.isOdd) open = false;
      continue;
    }
    final start = fence ? null : _blockStart.firstMatch(lines[i]);
    if (start == null) {
      out.add(lines[i]);
      if (marks.isOdd) open = true;
      continue;
    }
    final close = start[1] == r'$$' ? r'$$' : r'\]';
    // The line of the end mark: this line ("$$x$$"), or a later one.
    var end = -1;
    for (var j = i; j < lines.length && j < i + 40; j++) {
      final line = lines[j].trimRight();
      final rest = j == i ? line.substring(start.end) : line;
      if (rest.endsWith(close)) {
        end = j;
        break;
      }
      // An empty line in the formula does not end it: models write one between the lines of a long formula.
      if (j > i && _fence.hasMatch(line)) break;
    }
    if (end < 0) {
      out.add(lines[i]);
      continue;
    }
    if (out.isNotEmpty && out.last.trim().isNotEmpty) out.add('');
    // The formula is one line for markdown: an empty line in it, or a line that starts with "+ " or "- ", made
    // markdown cut it into paragraphs and list items.
    out.add(lines.sublist(i, end + 1).map((l) => l.trim()).where((l) => l.isNotEmpty).join(' '));
    if (end + 1 < lines.length && lines[end + 1].trim().isNotEmpty) out.add('');
    i = end;
  }
  return out.join('\n');
}

final _tag = RegExp(r'\\tag\*?\{([^{}]*)\}');

// Math in an answer, as the models write it: $x^2$ and \(x^2\) in a line, $$...$$ and \[...\] on lines of their own.
// A price is not math: "$5 and $10" has a space before the second $, and in "$5-$10" a digit comes after it.
class MathSyntax extends md.InlineSyntax {
  // Not "arr\[0\]": a \[ after a letter is an escaped bracket, not a formula.
  MathSyntax() : super(r'\$\$([\s\S]+?)\$\$|(?<![A-Za-z0-9_\]])\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?![\s$])([^$\n]*?[^\s$\\])\$(?!\d)');

  @override
  bool onMatch(md.InlineParser parser, Match match) {
    final display = match[1] ?? match[2];
    final tex = (display ?? match[3] ?? match[4])!.trim();
    // Marks with nothing between them ("$$ $$") are text. Not "return false": the package then looks at the same
    // place again, for ever, and the app stops.
    if (tex.isEmpty) {
      parser.addNode(md.Text(match[0]!));
      return true;
    }
    parser.addNode(md.Element.text('math', tex)..attributes['display'] = '${display != null}');
    return true;
  }
}

// A formula that defines a command (\newcommand, \def) can grow to millions of symbols from some hundred characters:
// each use of the command copies its text. The package limits the count of uses, not the size.
final _texDefinition = RegExp(r'\\(?:(?:re)?newcommand|providecommand|[egx]?def|let|futurelet|global)(?![A-Za-z])');
// A long formula of a textbook is some hundred characters.
const maxFormula = 2000;

// True: the app shows this formula as its TeX text, and does not draw it.
bool formulaAsText(String tex) => tex.length > maxFormula || _texDefinition.hasMatch(tex);

// Draws a math element. TeX that the package cannot read, and a formula that is too much work, shows as its text.
class MathBuilder extends MarkdownElementBuilder {
  @override
  Widget? visitElementAfterWithContext(BuildContext context, md.Element element, TextStyle? preferredStyle, TextStyle? parentStyle) {
    // The package has no \tag: the number of the equation goes at the end of the line.
    final tex = texForScreen(element.textContent).replaceAllMapped(_tag, (m) => '\\qquad\\text{(${m[1]})}');
    final display = element.attributes['display'] == 'true';
    final style = parentStyle ?? preferredStyle ?? Theme.of(context).textTheme.bodyLarge;
    if (formulaAsText(tex)) {
      final text = Text(display ? '\$\$$tex\$\$' : '\$$tex\$', style: style?.copyWith(fontFamily: monoFont));
      return display ? text : inlineFormula(tex, text);
    }
    final math = Math.tex(
      tex,
      mathStyle: display ? MathStyle.display : MathStyle.text,
      textStyle: style,
      onErrorFallback: (_) => Text(display ? '\$\$$tex\$\$' : '\$$tex\$', style: style?.copyWith(fontFamily: monoFont)),
    );
    if (!display) return inlineFormula(tex, math);
    // A long formula on its own line scrolls to the side.
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Semantics(
        label: 'Formula: ${texAsSpeech(tex)}',
        child: ExcludeSemantics(child: math),
      ),
    );
  }
}

// The number of columns of the widest table in the text. A table of up to three columns fits the width of a phone
// with its text wrapped in the cells. A wider table keeps its columns and scrolls to the side.
int widestTable(String text) {
  final lines = text.split('\n');
  var widest = 0;
  for (var i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].contains('|') || !_isDivider(lines[i + 1]) || !lines[i + 1].contains('-')) continue;
    var cells = lines[i].trim().split(_pipe).length;
    if (lines[i].trim().startsWith('|')) cells--;
    if (lines[i].trim().endsWith('|')) cells--;
    if (cells > widest) widest = cells;
  }
  return widest;
}

// A formula in a line of text. It is a part of the text of the paragraph (a Text with one WidgetSpan, which
// flutter_markdown joins with the text before and after it). As a widget of its own, the text after a formula
// started on a new line.
Widget inlineFormula(String tex, Widget math) => Text.rich(
  TextSpan(
    children: [
      WidgetSpan(
        alignment: PlaceholderAlignment.middle,
        child: Semantics(
          label: 'Formula: ${texAsSpeech(tex)}',
          // A formula that is wider than the screen scrolls to the side. It was cut at the edge.
          child: ExcludeSemantics(
            child: Builder(
              builder: (context) => ConstrainedBox(
                constraints: BoxConstraints(maxWidth: (MediaQuery.sizeOf(context).width - 56).clamp(120, 2000).toDouble()),
                // The line of text makes its widgets larger with the text size of the phone. Without this the formula
                // was made larger two times.
                child: MediaQuery.withNoTextScaling(
                  child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: math),
                ),
              ),
            ),
          ),
        ),
      ),
    ],
  ),
);

final _texAlign = RegExp(r'\\(begin|end)\{(?:align|alignat|split|gather|multline|eqnarray|flalign)\*?\}');
final _texDrop = RegExp(r'\\(?:begin|end)\{equation\*?\}|\\label\{[^{}]*\}|\\nonumber|\\notag');

// The math package has no "align", "equation" or \label: a formula with them showed as raw TeX. "aligned" draws
// the same lines.
String texForScreen(String tex) => tex.replaceAllMapped(_texAlign, (m) => '\\${m[1]}{aligned}').replaceAll(_texDrop, '');

final _fenceOpen = RegExp(r'^\s*(`{3,}|~{3,})');

// Says for each line of a text, in order, if it is code (a fence line or a line in a code block). A block ends
// with a fence of the same character and at least the same length: a ``` line in a ~~~ block is code.
class FenceTracker {
  String? _open;
  bool code(String line) {
    final m = _fenceOpen.firstMatch(line);
    if (_open == null) {
      _open = m?[1];
      return _open != null;
    }
    if (m != null && m[1]![0] == _open![0] && m[1]!.length >= _open!.length && line.trim() == m[1]) _open = null;
    return true;
  }
}

final _think = RegExp(r'<think(?:ing)?>[\s\S]*?(?:</think(?:ing)?>\s*|$)', caseSensitive: false);
final _thinkEnd = RegExp(r'</think(?:ing)?>\s*', caseSensitive: false);

// Some open models send their reasoning in <think>...</think> before the answer. It is not a part of the answer.
String stripThinking(String text) {
  if (!text.contains('think')) return text;
  var out = text.replaceAll(_think, '');
  // A model can send only the end mark: the text before it is the reasoning.
  final end = _thinkEnd.allMatches(out).lastOrNull;
  if (end != null) out = out.substring(end.end);
  return out;
}

final _br = RegExp(r'<br\s*/?>', caseSensitive: false);
final _subSup = RegExp(r'<(sub|sup)>([^<>\n]{1,40})</\1>', caseSensitive: false);
final _boldTag = RegExp(r'(?<![A-Za-z0-9])<(?:b|strong)>|</(?:b|strong)>', caseSensitive: false);
final _italicTag = RegExp(r'(?<![A-Za-z0-9])<(?:i|em)>|</(?:i|em)>', caseSensitive: false);
final _plainTag = RegExp(r'</?(?:span|details|summary|mark|small|div|center|font)(?:\s[^<>\n]{0,80})?>|(?<![A-Za-z0-9])<u>|</u>', caseSensitive: false);
final _tilde = RegExp(r'(?<![~\\])~(?!~)');
final _tightBold = RegExp(r'\*\*([^*\n]*[^\w\s*])\*\*(?=[A-Za-z0-9\u00C0-\uFFFF])');
final _barePipe = RegExp(r'(?<!\\)\|');
final _needsClean = RegExp(r'[<~]|\*\*|\|');

// Repairs for what models write and markdown does not show well. Code does not change.
// - <think> blocks go.
// - <br> is a line break (a space in a table), <sub> and <sup> are plain text, <b> and <i> are markdown, and
//   <span>, <details> and the like go: markdown shows HTML tags as text.
// - One "~" is text ("~5 minutes"): markdown struck the text between two of them through.
// - "**Note:**text" gets a space after the bold part: without one, markdown shows the stars.
// - A "|" in code in a table row does not split the cell.
String cleanAnswer(String text) {
  text = stripThinking(text);
  if (!_needsClean.hasMatch(text)) return text;
  final fences = FenceTracker();
  return text
      .split('\n')
      .map((line) {
        if (fences.code(line) || !_needsClean.hasMatch(line)) return line;
        final table = line.contains('|');
        // The parts between ` marks, by turns text and code.
        final parts = line.split('`');
        for (var i = 0; i < parts.length; i++) {
          if (i.isOdd) {
            if (table) parts[i] = parts[i].replaceAll(_barePipe, r'\|');
            continue;
          }
          var part = parts[i]
              .replaceAll(_br, table ? ' ' : '  \n')
              .replaceAllMapped(_subSup, (m) => m[1]!.toLowerCase() == 'sup' ? '^${m[2]}' : m[2]!)
              .replaceAll(_boldTag, '**')
              .replaceAll(_italicTag, '*')
              .replaceAll(_plainTag, '')
              .replaceAllMapped(_tightBold, (m) => '**${m[1]}** ');
          // Not in a line with a formula: "~" is a space in TeX.
          if (!line.contains(r'$') && !line.contains(r'\(')) part = part.replaceAll(_tilde, r'\~');
          parts[i] = part;
        }
        return parts.join('`');
      })
      .join('\n');
}

// ---- Answers that are too much work to format ----

// The longest answer that the app formats. A long answer of a model is about 30,000 characters.
const maxFormatted = 200000;
// The most work for one answer (see _work): about a tenth of a second on a computer, some tenths on a phone.
const _maxWork = 3000000;
// "<!x" with no ">" is an HTML declaration with no end for the package.
final _bracket = RegExp(r'[\[\]]|\\\(|`+|<[!?]');
// No look to the side in the pattern: on a long run of "_" in a word, each look costs the whole run.
final _emphasisMark = RegExp(r'\*+|_+|~+');
final _wordChar = RegExp(r'\w');
final _longWord = RegExp(r'[\w.+@-]{100,}');
final _longLetters = RegExp(r'[A-Za-z0-9]{100,}');
final _space = RegExp(r'\s');
final _addressMark = RegExp(r'[.+@-]');
final _longSpace = RegExp(r' {100,}');
// Thirty quotes or lists in each other: the markdown package calls itself for each one.
final _deep = RegExp(r'^(?:[ \t]*(?:>|[-*+][ \t]|\d{1,9}[.)][ \t])){30}', multiLine: true);

// The time of the markdown package and of MathSyntax grows with the square of these parts: brackets, code marks and
// formula marks with no end (each one looks through the rest of the text), the marks of bold and italic text, long
// words, and long runs of spaces.
int _work(String text) {
  var marks = 0;
  for (final m in _emphasisMark.allMatches(text)) {
    // A "_" in a word (snake_case) is not a mark for markdown.
    final inWord = text[m.start] == '_' && m.start > 0 && m.end < text.length && _wordChar.hasMatch(text[m.start - 1]) && _wordChar.hasMatch(text[m.end]);
    if (!inWord) marks++;
  }
  var work = _bracket.allMatches(text).length * text.length + marks * marks;
  // The package looks for a web or mail address at each mark of an address in a long run, and each look goes to the
  // end of the run.
  for (final m in _longWord.allMatches(text)) {
    work += (m.end - m.start) * _addressMark.allMatches(m[0]!).length;
  }
  // A long run of letters and digits (a DNA sequence, the digits of pi, a key) is quick only with a space after it.
  // Before a full stop, or at the end of the text while the answer comes, the package starts again at each letter.
  for (final m in _longLetters.allMatches(text)) {
    if (m.end < text.length && _space.hasMatch(text[m.end])) continue;
    work += (m.end - m.start) * (m.end - m.start);
  }
  for (final m in _longSpace.allMatches(text)) {
    work += (m.end - m.start) * (m.end - m.start);
  }
  return work;
}

// True: the app shows this answer as plain text. The formatting would stop the app for seconds, and again at each
// open of the saved chat. No normal answer is near the limit. [text] is the text with the repairs.
bool tooMuchToFormat(String text) {
  if (text.length > maxFormatted || _deep.hasMatch(text)) return true;
  if (_work(text) <= _maxWork) return false;
  // A long answer with many brackets: count each paragraph, list item and table cell alone, and no code.
  var work = 0;
  void visit(md.Node node) {
    if (node is md.UnparsedContent) {
      work += _work(node.textContent);
    } else if (node is md.Element) {
      node.children?.forEach(visit);
    }
  }

  final document = md.Document(extensionSet: md.ExtensionSet.gitHubFlavored, encodeHtml: false);
  md.BlockParser(text.split('\n').map(md.Line.new).toList(), document).parseLines().forEach(visit);
  return work > _maxWork;
}

// The text of an answer for the screen and for a copy, with the repairs. format: false for an answer that is too
// much work; the text is then as the model wrote it.
final _screenCache = <String, ({String text, bool format})>{};

({String text, bool format}) answerForScreen(String answer) {
  // Each build of a message and each Copy asks again. The repairs and the estimate cost time on a long answer.
  final cached = _screenCache.remove(answer);
  if (cached != null) return _screenCache[answer] = cached;
  final result = _answerForScreen(answer);
  _screenCache[answer] = result;
  if (_screenCache.length > 40) _screenCache.remove(_screenCache.keys.first);
  return result;
}

({String text, bool format}) _answerForScreen(String answer) {
  if (answer.length <= maxFormatted) {
    final text = fixMath(fixTables(fixBareNumbers(cleanAnswer(answer))));
    if (!tooMuchToFormat(text)) return (text: text, format: true);
  }
  return (text: stripThinking(answer).trim(), format: false);
}
