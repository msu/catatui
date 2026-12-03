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
  for (final candidate in [next, bare, next.trimLeft(), bare.trimLeft()]) {
    final k = _overlap(old.trimRight(), candidate);
    if (k >= 8 || (k > 0 && k == continueAnchor(old).length)) {
      return old.trimRight() + candidate.substring(k).replaceFirst(RegExp('^["“”\']+(?=[\\s.,;:!?]|\$)'), '');
    }
  }
  if (old.endsWith('\n') || insideCodeBlock(old)) return old + next;
  final glue = old.endsWith(' ') || next.startsWith(' ') || next.startsWith('\n') ? '' : ' ';
  return old + glue + next;
}
