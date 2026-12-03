// Markdown help for the answers: table repair, the code block with a Copy button, math, and pictures as links.

import 'package:flutter/foundation.dart';
// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:flutter_math_fork/flutter_math.dart';
import 'package:markdown/markdown.dart' as md;
import 'package:url_launcher/url_launcher.dart';

import 'copy_text.dart' show texAsSpeech;

// The monospace font of the phone. Flutter has no "monospace" font on iOS.
String get monoFont => defaultTargetPlatform == TargetPlatform.iOS || defaultTargetPlatform == TargetPlatform.macOS ? 'Menlo' : 'monospace';

final _divider = RegExp(r'^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$');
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
  bool isDivider(String l) => l.contains('|') && _divider.hasMatch(l);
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
      onTap: web ? () => launchUrl(uri, mode: LaunchMode.externalApplication) : null,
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
    if (tex.isEmpty) return false;
    parser.addNode(md.Element.text('math', tex)..attributes['display'] = '${display != null}');
    return true;
  }
}

// Draws a math element. TeX that the package cannot read shows as its text.
class MathBuilder extends MarkdownElementBuilder {
  @override
  Widget? visitElementAfterWithContext(BuildContext context, md.Element element, TextStyle? preferredStyle, TextStyle? parentStyle) {
    // The package has no \tag: the number of the equation goes at the end of the line.
    final tex = texForScreen(element.textContent).replaceAllMapped(_tag, (m) => '\\qquad\\text{(${m[1]})}');
    final display = element.attributes['display'] == 'true';
    final style = parentStyle ?? preferredStyle ?? Theme.of(context).textTheme.bodyLarge;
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
    if (!lines[i].contains('|') || !_divider.hasMatch(lines[i + 1]) || !lines[i + 1].contains('-')) continue;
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
                child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: math),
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
