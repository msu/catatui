// Continue an answer that stopped early (the app left the screen, the network dropped, a time limit, or the model
// reached its length limit). The app asks the model to go on, and joins the new text to the part that came.
// See src/md/features/mobile.md, "Continue".

import 'copy_text.dart' show withoutEnd;

final _space = RegExp(r'\s+');
final _fenceLine = RegExp(r'^[ \t]*```', multiLine: true);

// The end of the part that came, for the model to find its place: at most 60 characters, from the start of a word.
String continueAnchor(String partial) {
  final text = partial.trimRight();
  if (text.length <= 60) return text;
  var tail = text.substring(text.length - 60);
  final space = tail.indexOf(' ');
  if (space > 0 && space < 30) tail = tail.substring(space + 1);
  return tail;
}

// True when the text is inside a code block: a ``` line with no ``` line after it.
bool insideCodeBlock(String text) => _fenceLine.allMatches(text).length.isOdd;

// The question that asks the model to go on. It asks for the end of the old text first, so that the app can find
// the place where the two texts meet, also when the old text stopped in the middle of a word.
String continueRequest(String partial) =>
    'Your last answer stopped before it was complete. It ends with:\n'
    '"${continueAnchor(partial)}"\n'
    'Continue the answer. Start by repeating that ending exactly, then go on. '
    'Do not start the answer again and do not add an introduction.'
    '${insideCodeBlock(partial) ? ' You are inside a code block: do not open it again.' : ''}';

String _plain(String text) => text.toLowerCase().replaceAll(_space, ' ').trim();

// The model wrote the answer again from its start, and did not go on from the end.
bool startsAgain(String old, String more) {
  final a = _plain(old);
  final b = _plain(more);
  if (a.length < 40 || b.length < 40) return false;
  final n = [a.length, b.length, 200].reduce((x, y) => x < y ? x : y);
  var same = 0;
  while (same < n && a.codeUnitAt(same) == b.codeUnitAt(same)) {
    same++;
  }
  return same >= n * 0.6;
}

// The length of the longest start of [more] that is the end of [old] (at most 200 characters).
int _overlap(String old, String more) {
  final max = [old.length, more.length, 200].reduce((x, y) => x < y ? x : y);
  for (var n = max; n > 0; n--) {
    if (old.endsWith(more.substring(0, n))) return n;
  }
  return 0;
}

// The old text and the new text as one text.
// - The model repeats the end of the old text first (the app asked for that): the repeat goes.
// - The model starts the answer again: the new text is the answer, when it is not much shorter than the old one.
// - The old text is inside a code block and the new text opens the block again: the second opening goes.
// done: the new text is complete (the answer ended). While it still comes, a start of the repeat shows nothing.
String joinContinuation(String old, String more, {bool done = false}) {
  var next = more.replaceFirst(RegExp(r'^\s*\n'), '');
  if (next.trim().isEmpty) return old;
  if (startsAgain(old, next)) return next.length >= old.length * 0.8 ? next : old;
  // A second opening of the code block has a language ("```python"). A "```" alone is the end of the block: it stays.
  final fence = insideCodeBlock(old) ? RegExp(r'^\s*```[^\s`]+[^\n]*(\n|$)').firstMatch(next) : null;
  if (fence != null) next = next.substring(fence.end);
  // The quotes and the "..." that the model can put around the repeated ending.
  final bare = next.replaceFirst(RegExp('^(?:["“”\']|\\.{3}|…)+'), '');
  final tail = old.trimRight();
  final anchor = continueAnchor(old);
  final quoted = bare.length != next.length;
  // The old text stopped in a line. After a complete line, the same characters at the start of the new text are
  // more often the next line of the answer ("end", "}", "</div>", a table row) than a repeat.
  // The same when the new text starts with a line break: the model went to a new line.
  final inLine = !old.endsWith('\n') && !_lineBreak.hasMatch(more);
  for (final (candidate, wasQuoted) in [(next, false), (bare, quoted), (next.trimLeft(), false), (bare.trimLeft(), quoted)]) {
    // The repeat is not complete yet (the text still comes): nothing new to show. Without this, the start of
    // the repeat showed a second time after the old text. Not at the end of the answer: a short last piece
    // ("}") is text of the answer.
    // The start of the 60 characters and no more is a repeat that did not get to its end, also when the stream
    // stopped there with an error.
    if (candidate.isNotEmpty && candidate.length < 60 && anchor.startsWith(candidate)) return old;
    if (!done && candidate.isNotEmpty && candidate.length < 60 && tail.endsWith(candidate)) return old;
    final k = _overlap(tail, candidate);
    if (k == 0) continue;
    final same = candidate.substring(0, k);
    final letters = _letter.allMatches(same).length;
    final start = tail.length - k;
    final atWord = start == 0 || !_letter.hasMatch(tail[start - 1]) || !_letter.hasMatch(same[0]);
    // A repeat is: all of the 60 characters that the app named; or eight characters and more with words in
    // them; or, when the old text stopped in a line, a last word of three letters and more (a model in a code
    // block repeats the last word only).
    final repeat = k == anchor.length || (inLine && k >= 8 && letters >= 4) || (inLine && k >= 3 && letters >= 3 && atWord);
    if (repeat) {
      final rest = candidate.substring(k);
      // The quote that closes the repeat goes only when the model opened one. A quote of the answer stays.
      return tail + (wasQuoted ? rest.replaceFirst(RegExp('^["“”\']+(?=[\\s.,;:!?]|\$)'), '') : rest);
    }
  }
  // The model repeats a part of the old end, but not from the start of the 60 characters, or it corrects the
  // last marks ("legislature," is "legislature in Helena"). The start of the new text is in the 60 characters:
  // the old text up to that place, then the new text. Only marks of the old end can be lost: a letter or a
  // digit there says that the new text is another line (the next row of a list of data), not a repeat.
  if (inLine) {
    for (final candidate in [next.trimLeft(), bare.trimLeft()]) {
      if (candidate.length < 12) continue;
      final at = tail.indexOf(candidate.substring(0, 12), tail.length > anchor.length ? tail.length - anchor.length : 0);
      if (at < 0) continue;
      var same = 0;
      while (at + same < tail.length && same < candidate.length && tail.codeUnitAt(at + same) == candidate.codeUnitAt(same)) {
        same++;
      }
      final lost = tail.substring(at + same);
      if (lost.length <= 2 && !_letter.hasMatch(lost)) return tail.substring(0, at) + candidate;
    }
  }
  // No repeat: the new text comes after the old text as it is. The line breaks at the start of the new text
  // stay (an empty line is a new paragraph), up to the two that the old text does not have at its end.
  final breaks = RegExp(r'^\s*').firstMatch(more)![0]!.split('\n').length - 1;
  final there = old.length - withoutEnd(old, '\n').length;
  final add = (breaks > 2 ? 2 : breaks) - there;
  if (add > 0) return old + '\n' * add + next;
  if (old.endsWith('\n') || insideCodeBlock(old)) return old + next;
  // A new answer of a model starts with no space, and an answer most often stops at the end of a word: a space
  // goes between two words. Not before a mark ("Helena" + ", and"). When the old text stopped in a word
  // ("legis" + "lature") this is wrong; the app cannot know that.
  final glue = old.endsWith(' ') || RegExp(r'''^[\s.,;:!?)\]}'"%]''').hasMatch(next) ? '' : ' ';
  return old + glue + next;
}

final _letter = RegExp(r'[A-Za-z0-9]');
final _lineBreak = RegExp(r'^[ \t]*\n');
