import 'dart:async';
// Talk to CatChat: the student speaks, the app sends the words as a question, and reads the answer aloud. Then it
// listens again, so it is a conversation. The words and answers are a normal chat on the screen.
// The speech recognition and the voice are the phone's own. See src/md/features/mobile.md, "Voice".

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:speech_to_text/speech_recognition_error.dart';
import 'package:speech_to_text/speech_to_text.dart';

import 'app_state.dart';
import 'config.dart';
import 'markdown.dart' show stripThinking;

// The microphone and the voice of the phone. The tests use a fake one.
abstract class Voice {
  // Gets the phone ready. Null: ready. Else the reason, for the student.
  Future<String?> prepare();
  // Listens until the student stops talking. onWords gets the words so far; done: these are the full words.
  // heardNothing: the student did not talk. onProblem: the phone could not listen.
  Future<void> listen({
    required void Function(String words, bool done) onWords,
    required void Function() heardNothing,
    required void Function(String problem) onProblem,
  });
  Future<void> stopListening();
  // Ends when the text is spoken, or when stopSpeaking is called.
  Future<void> speak(String text);
  Future<void> stopSpeaking();
}

class PhoneVoice implements Voice {
  final _speech = SpeechToText();
  final _tts = FlutterTts();
  void Function()? _heardNothing;
  void Function(String problem)? _onProblem;

  static const noSpeech = 'This phone cannot listen for catai. Allow the microphone and speech recognition for catai in Settings, then try again.';
  static const notOnDevice =
      'This phone cannot recognize speech without sending the sound to another company, and catai does not do that. '
      'On Android, add the offline speech language in the settings of the phone.';

  @override
  Future<String?> prepare() async {
    try {
      final ready = await _speech.initialize(onError: _error);
      if (!ready) return noSpeech;
      await _tts.awaitSpeakCompletion(true);
      return null;
    } catch (_) {
      return noSpeech;
    }
  }

  void _error(SpeechRecognitionError e) {
    // The student said nothing: not a problem of the phone.
    if (e.errorMsg == 'error_no_match' || e.errorMsg == 'error_speech_timeout') {
      _heardNothing?.call();
    } else if (voiceOnDeviceOnly && (e.errorMsg.contains('language') || e.errorMsg.contains('server') || e.errorMsg.contains('network'))) {
      _onProblem?.call(notOnDevice);
    } else {
      _onProblem?.call('The phone could not listen (${e.errorMsg}). Try again.');
    }
  }

  @override
  Future<void> listen({
    required void Function(String words, bool done) onWords,
    required void Function() heardNothing,
    required void Function(String problem) onProblem,
  }) async {
    _heardNothing = heardNothing;
    _onProblem = onProblem;
    try {
      await _speech.listen(
        onResult: (r) => onWords(r.recognizedWords, r.finalResult),
        listenOptions: SpeechListenOptions(
          onDevice: voiceOnDeviceOnly,
          partialResults: true,
          cancelOnError: true,
          listenMode: ListenMode.dictation,
          listenFor: const Duration(seconds: 60),
          pauseFor: const Duration(seconds: 3),
        ),
      );
    } catch (e) {
      onProblem('The phone could not listen ($e). Try again.');
    }
  }

  @override
  Future<void> stopListening() async {
    _heardNothing = null;
    _onProblem = null;
    try {
      await _speech.cancel();
    } catch (_) {}
  }

  @override
  Future<void> speak(String text) async {
    try {
      await _tts.speak(text);
    } catch (_) {}
  }

  @override
  Future<void> stopSpeaking() async {
    try {
      await _tts.stop();
    } catch (_) {}
  }
}

final _codeBlock = RegExp(r'```[\s\S]*?(```|$)');
// A formula ends before the next start mark. Without that, each start mark with no end looks through the whole text.
// "\\[4pt]" in a formula is the space between two lines, not a start mark.
final _blockMath = RegExp(r'\$\$[\s\S]+?\$\$|\\\[(?:(?!(?<!\\)\\\[)[\s\S])+?\\\]');
final _lineMath = RegExp(r'\\\((?:(?!\\\()[\s\S])+?\\\)|\$(?![\s$])[^$\n]*?[^\s$\\]\$(?!\d)');
final _tableLine = RegExp(r'^[ \t]*\|.*\|[ \t]*$\n?', multiLine: true);
final _picture = RegExp(r'!\[([^\[\]]*)\]\([^)]*\)');
final _link = RegExp(r'\[([^\[\]]+)\]\([^)]*\)');
final _marks = RegExp(r'^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+', multiLine: true);
final _emphasis = RegExp(r'(\*\*|__|\*|_|`|~~)');

// The answer as text to read aloud: no markdown marks, and a short note for the parts that only the screen can show.
final _address = RegExp(r'(https?://|www\.)[^\s)>\]]+');
// The tags that a model writes in an answer. A tag of one letter after a word is a type ("Box<B>"), not a tag.
// The tags that a model writes in an answer. Not each "<...>": "a<b and c>d" and "List<String>" are text.
final _tag = RegExp(
  r'''(?:(?<![A-Za-z0-9])<(?:a|b|i|u|p)|</(?:a|b|i|u|p)|</?(?:br|div|span|em|strong|sub|sup|hr|li|ul|ol|code|pre|h[1-6]|table|tr|td|th|details|summary|img|mark|small))(\s+[A-Za-z-]+=("[^"\n]*"|'[^'\n]*'|[^\s<>"']+))*\s*/?>''',
  caseSensitive: false,
);
final _emoji = RegExp(r'[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}]', unicode: true);

// The longest text that the app reads aloud: about eight minutes. Some of the patterns below are slow on a long text.
const maxSpoken = 8000;

String speakable(String answer) {
  var start = stripThinking(answer);
  final long = start.length > maxSpoken;
  if (long) {
    final space = start.lastIndexOf(RegExp(r'\s'), maxSpoken);
    start = start.substring(0, space > maxSpoken - 200 ? space : maxSpoken);
  }
  final spoken = _speakable(start);
  return long ? '$spoken\nThe rest of the answer is on the screen.'.trim() : spoken;
}

String _speakable(String answer) {
  var text = answer
      .replaceAll(_codeBlock, ' The code is on the screen. ')
      .replaceAll(_blockMath, ' The formula is on the screen. ')
      .replaceAll(_lineMath, ' a formula ')
      .replaceAll(_picture, ' ')
      .replaceAllMapped(_link, (m) => m[1]!)
      // A voice that reads "h t t p s colon slash slash" is a common complaint. The address is on the screen.
      // The tags first: an address in a tag (<a href="...">) goes with the tag.
      .replaceAll(_tag, ' ')
      .replaceAll(_address, ' a web address ')
      .replaceAll(_emoji, '');
  if (_tableLine.hasMatch(text)) text = '${text.replaceAll(_tableLine, '')} The table is on the screen.';
  return text
      .replaceAll(_marks, '')
      .replaceAll(_emphasis, '')
      .replaceAll(RegExp(r'[ \t]+'), ' ')
      .replaceAllMapped(RegExp(r' ([.,;:!?])(?=\s|$)'), (m) => m[1]!)
      .replaceAll(RegExp(r' ?\n\s*'), '\n')
      .trim();
}

enum VoiceState {
  // Not started, or ended.
  off,
  // The microphone is off and waits for a tap.
  waiting,
  listening,
  // The question was heard. It goes to CatChat after a short wait; a tap in that time adds more words.
  sending,
  thinking,
  speaking,
}

// One voice conversation: listen, ask, read the answer, listen again.
class VoiceTalk extends ChangeNotifier {
  VoiceTalk(this.app, this.voice);
  final AppState app;
  final Voice voice;

  VoiceState state = VoiceState.off;
  // The words that the phone heard so far.
  String heard = '';
  // Why the conversation cannot go on, for the student.
  String? problem;

  // Each change of state makes older callbacks of the phone stale.
  int _turn = 0;
  bool _disposed = false;

  void _set(VoiceState next) {
    state = next;
    if (!_disposed) notifyListeners();
  }

  Future<void> start() async {
    final turn = ++_turn;
    problem = await voice.prepare();
    if (turn != _turn || _disposed) return;
    if (problem != null) return _set(VoiceState.waiting);
    await listen();
  }

  // The wait before a question that was heard goes to CatChat. The phone ends the listening at a short pause in
  // the speech (on Android the app cannot set that time), and "cuts me off in the middle of a sentence" is the
  // first complaint about each voice assistant. In the wait, a tap adds more words to the question.
  static Duration pause = const Duration(milliseconds: 1500);
  Timer? _sendTimer;
  // The words of the question from before "add more".
  String _before = '';

  // more: the words that come are added to the question that was heard.
  Future<void> listen({bool more = false}) async {
    // The sheet is closed: the microphone must not start again.
    if (_disposed) return;
    final turn = ++_turn;
    _sendTimer?.cancel();
    _before = more ? heard.trim() : '';
    heard = _before;
    problem = null;
    _set(VoiceState.listening);
    await voice.listen(
      onWords: (words, done) {
        if (turn != _turn) return;
        heard = _before.isEmpty ? words : '$_before ${words.trim()}'.trim();
        if (!done) return notifyListeners();
        heard.trim().isEmpty ? _wait(turn) : _hold(turn);
      },
      heardNothing: () => _before.isEmpty ? _wait(turn) : _hold(turn),
      onProblem: (text) {
        if (turn != _turn) return;
        problem = text;
        _wait(turn);
      },
    );
  }

  void _wait(int turn) {
    if (turn != _turn) return;
    _turn++;
    voice.stopListening();
    _set(VoiceState.waiting);
  }

  // The question is complete for the phone: wait a moment, then ask.
  void _hold(int turn) {
    if (turn != _turn) return;
    if (pause == Duration.zero) return _ask(heard);
    final held = ++_turn;
    voice.stopListening();
    _set(VoiceState.sending);
    _sendTimer = Timer(pause, () {
      if (held == _turn && !_disposed) _ask(heard);
    });
  }

  void _ask(String words) {
    final turn = ++_turn;
    if (!app.send(words, spoken: true)) {
      problem = app.error ?? 'CatChat cannot take a question now.';
      return _set(VoiceState.waiting);
    }
    _set(VoiceState.thinking);
    void done() {
      if (app.busy) return;
      app.removeListener(done);
      if (turn != _turn || _disposed) return;
      _answer(turn);
    }

    app.addListener(done);
  }

  Future<void> _answer(int turn) async {
    final last = app.chat.messages.isEmpty ? null : app.chat.messages.last;
    final text = last != null && last.role == 'assistant' ? speakable(last.text) : '';
    if (app.error != null || text.isEmpty) {
      problem = app.error ?? 'CatChat gave no answer.';
      return _set(VoiceState.waiting);
    }
    _set(VoiceState.speaking);
    await voice.speak(text);
    // The student did not stop the voice or end the conversation: the next question.
    if (turn == _turn && !_disposed) await listen();
  }

  // The big button: stop what happens now, and talk.
  Future<void> tap() async {
    switch (state) {
      case VoiceState.off:
        await start();
      case VoiceState.waiting:
        problem == null ? await listen() : await start();
      case VoiceState.listening:
        _wait(_turn);
      case VoiceState.sending:
        await listen(more: true);
      case VoiceState.thinking:
        final turn = ++_turn;
        await app.stop();
        if (turn == _turn && !_disposed) await listen();
      case VoiceState.speaking:
        final turn = ++_turn;
        await voice.stopSpeaking();
        if (turn == _turn && !_disposed) await listen();
    }
  }

  Future<void> end() async {
    _turn++;
    _sendTimer?.cancel();
    final was = state;
    state = VoiceState.off;
    if (!_disposed) notifyListeners();
    await voice.stopListening();
    await voice.stopSpeaking();
    if (was == VoiceState.thinking) await app.stop();
  }

  @override
  void dispose() {
    _disposed = true;
    _turn++;
    _sendTimer?.cancel();
    voice.stopListening();
    voice.stopSpeaking();
    super.dispose();
  }
}

Future<void> showVoiceSheet(BuildContext context, AppState app) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  builder: (_) => VoiceSheet(app: app),
);

// The sheet of the voice conversation. The chat behind it shows the questions and answers.
class VoiceSheet extends StatefulWidget {
  const VoiceSheet({super.key, required this.app});
  final AppState app;

  @override
  State<VoiceSheet> createState() => _VoiceSheetState();
}

class _VoiceSheetState extends State<VoiceSheet> {
  late final _talk = VoiceTalk(widget.app, widget.app.newVoice())..start();

  @override
  void dispose() {
    _talk.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListenableBuilder(
      listenable: _talk,
      builder: (_, _) {
        final state = _talk.state;
        final (title, icon, button) = switch (state) {
          VoiceState.listening => ('Listening...', Icons.mic, 'Stop listening'),
          VoiceState.sending => ('Sending... tap to add more', Icons.add, 'Add more words'),
          VoiceState.thinking => ('Thinking...', Icons.stop, 'Stop and talk'),
          VoiceState.speaking => ('CatChat talks', Icons.stop, 'Stop and talk'),
          VoiceState.waiting || VoiceState.off => ('Tap the microphone to talk', Icons.mic_none, 'Talk'),
        };
        return Padding(
          padding: const EdgeInsets.fromLTRB(24, 20, 24, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Semantics(liveRegion: true, child: Text(title, style: theme.textTheme.titleLarge)),
              const SizedBox(height: 8),
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Text(
                  _talk.problem ?? (state == VoiceState.listening && _talk.heard.isEmpty ? 'Ask your question.' : _talk.heard),
                  textAlign: TextAlign.center,
                  maxLines: 5,
                  overflow: TextOverflow.ellipsis,
                  style: _talk.problem == null ? theme.textTheme.bodyLarge : theme.textTheme.bodyLarge?.copyWith(color: theme.colorScheme.error),
                ),
              ),
              const SizedBox(height: 16),
              IconButton.filled(
                onPressed: _talk.tap,
                tooltip: button,
                iconSize: 40,
                padding: const EdgeInsets.all(20),
                style: state == VoiceState.listening
                    ? IconButton.styleFrom(backgroundColor: theme.colorScheme.error, foregroundColor: theme.colorScheme.onError)
                    : null,
                icon: Icon(icon),
              ),
              const SizedBox(height: 12),
              Text('The phone turns your voice into text. CatChat gets only the text.', textAlign: TextAlign.center, style: theme.textTheme.bodySmall),
              TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('End')),
            ],
          ),
        );
      },
    );
  }
}
