// Continue an answer that stopped early (the app left the screen, the network dropped, a time limit, or the model
// reached its length limit). The app asks the model to go on, and joins the new text to the part that came.
// See src/md/features/mobile.md, "Continue".

final _space = RegExp(r'\s+');
final _fenceLine = RegExp(r'^\s*```', multiLine: true);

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
String joinContinuation(String old, String more) {
  var next = more.replaceFirst(RegExp(r'^\s*\n'), '');
  if (next.trim().isEmpty) return old;
  if (startsAgain(old, next)) return next.length >= old.length * 0.8 ? next : old;
  if (insideCodeBlock(old) && next.trimLeft().startsWith('```')) {
    final end = next.indexOf('\n');
    next = end < 0 ? '' : next.substring(end + 1);
  }
  // The quotes that the model can put around the repeated ending.
  final bare = next.replaceFirst(RegExp('^["“”\']+'), '');
  final tail = old.trimRight();
  final quoted = bare.length != next.length;
  for (final (candidate, wasQuoted) in [(next, false), (bare, quoted), (next.trimLeft(), false), (bare.trimLeft(), quoted)]) {
    // The repeat is not complete yet (the text still comes): nothing new to show. Without this, the start of
    // the repeat showed a second time after the old text.
    if (candidate.isNotEmpty && candidate.length < 60 && (tail.endsWith(candidate) || continueAnchor(old).startsWith(candidate))) return old;
    final k = _overlap(tail, candidate);
    // Three characters are enough: the app asked for the repeat. A model in a code block repeats the last word only.
    if (k >= 3 || (k > 0 && k == continueAnchor(old).length)) {
      final rest = candidate.substring(k);
      // The quote that closes the repeat goes only when the model opened one. A quote of the answer stays.
      return tail + (wasQuoted ? rest.replaceFirst(RegExp('^["“”\']+(?=[\\s.,;:!?]|\$)'), '') : rest);
    }
  }
  // The model repeats a part of the old end, but not from the start of the 60 characters, or it corrects the
  // last characters ("legislature," is "legislature in Helena"). The start of the new text is in the old end:
  // the old text up to that place, then the new text.
  for (final candidate in [next.trimLeft(), bare.trimLeft()]) {
    if (candidate.length < 12) continue;
    final from = tail.length > 200 ? tail.length - 200 : 0;
    final at = tail.indexOf(candidate.substring(0, 12), from);
    if (at < 0) continue;
    var same = 0;
    while (at + same < tail.length && same < candidate.length && tail.codeUnitAt(at + same) == candidate.codeUnitAt(same)) {
      same++;
    }
    // At most three characters of the old end are not in the repeat.
    if (tail.length - at - same <= 3) return tail.substring(0, at) + candidate;
  }
  if (old.endsWith('\n') || insideCodeBlock(old)) return old + next;
  final glue = old.endsWith(' ') || next.startsWith(' ') || next.startsWith('\n') ? '' : ' ';
  return old + glue + next;
}
