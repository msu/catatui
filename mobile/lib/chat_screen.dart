// The chat screen: the messages, the message box, the model menu, and the drawer with the saved chats.

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
import 'dart:async';

import 'package:flutter/foundation.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import 'answer_keep_alive.dart';
import 'app_state.dart';
import 'auth.dart';
import 'chats.dart';
import 'classes_screen.dart';
import 'config.dart';
import 'copy_text.dart';
import 'demo_tools.dart';
import 'demo_widgets.dart';
import 'feedback.dart';
import 'markdown.dart';
import 'settings_screen.dart';
import 'sign_in_screen.dart';
import 'today_card.dart';
import 'voice.dart';

import 'package:wakelock_plus/wakelock_plus.dart';

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.app});
  final AppState app;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  // A tap puts the start of a question in the message box, and the student completes it.
  static const _starters = {
    'Explain a concept': 'Explain this concept from my class in simple words: ',
    'Help me debug code': 'Help me find the problem in this code:\n',
    'Quiz me': 'Quiz me on this subject, one question at a time: ',
    'What can you do?': 'What can you help me with as a student? Give a short list.',
  };

  final _input = TextEditingController();
  final _inputFocus = FocusNode();
  final _list = ScrollController();

  // The message box loses the focus before a menu, a dialog or a screen opens. On Android the keyboard came
  // back each time one of them closed, also after the student had closed it.
  void _noKeyboard() => _inputFocus.unfocus();
  final _scaffold = GlobalKey<ScaffoldState>();
  bool _drawerOpen = false;
  // The system can end the app in the background with no warning, so the open chat is saved when the app leaves the front.
  late final _lifecycle = AppLifecycleListener(
    onInactive: () {
      app.saveNow();
      // A text that was not sent is still there after the phone ends the app.
      app.saveDraft(_input.text);
    },
    onHide: () => answerKeepAliveHidden(true, busy: app.busy),
    onPause: () {
      app.leftFront();
      app.saveNow();
    },
    onResume: () {
      answerKeepAliveHidden(false, busy: app.busy);
      app.cameBack();
      app.refreshModelsIfMissing();
    },
  );

  AppState get app => widget.app;

  @override
  void initState() {
    super.initState();
    _lifecycle;
    _input.text = app.draft;
    _draftSaved = app.draft;
    _input.addListener(_draftChanged);
    _shown = app.chat;
    app.addListener(_keepAwake);
    app.addListener(_chatChanged);
    app.addListener(_holdPlace);
  }

  // Each chat has its own text in the message box: the text of one chat does not go to a new chat, and it is
  // there again when the student comes back to the chat.
  // The student reads further up while the answer comes: the text that they read stays in its place. The list
  // is in reverse (its place is a distance from the end), so without this the text moved up with each new line.
  // The growth is the growth of the box of the answer. The length of the whole list is a guess of Flutter for
  // the messages that are not on the screen, and it changes by more than the answer grew.
  final _lastMessage = GlobalKey();
  bool _holdWaits = false;
  double? _lastHeight() {
    final box = _lastMessage.currentContext?.findRenderObject();
    return box is RenderBox && box.hasSize ? box.size.height : null;
  }

  void _holdPlace() {
    // One check for a frame: two pieces of text in one frame are one growth.
    if (_holdWaits || !app.busy || !_list.hasClients || _list.position.pixels < 40) return;
    final before = _lastHeight();
    if (before == null) return;
    _holdWaits = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _holdWaits = false;
      final after = _lastHeight();
      if (after == null || !_list.hasClients) return;
      final more = after - before;
      // Not while the list moves by itself after a swipe (on an iPhone it moves for a long time): the two
      // fight, and the text crept.
      if (more > 0 && more < 2000 && !_list.position.isScrollingNotifier.value) _list.position.correctBy(more);
    });
  }

  late Chat _shown;

  // The text is saved a second after the last key: the phone can end the app with no warning.
  Timer? _draftTimer;
  String _draftSaved = '';
  void _draftChanged() {
    if (_input.text == _draftSaved) return;
    _draftTimer?.cancel();
    _draftTimer = Timer(const Duration(seconds: 1), () {
      _draftSaved = _input.text;
      app.saveDraft(_input.text);
    });
  }

  void _chatChanged() {
    if (identical(app.chat, _shown)) return;
    app.setChatDraft(_shown, _input.text);
    _shown = app.chat;
    _input.text = _shown.draft ?? '';
    // The text is in the message box now, and `draft.txt` has it. An old text in the file of the chat must not
    // come back after the student changes or sends it.
    app.setChatDraft(_shown, '');
  }

  // The screen stays on while an answer comes: when the phone locks, the answer stops. At most 5 minutes.
  bool _awake = false;
  bool _voiceOpen = false;
  Timer? _awakeLimit;
  void _keepAwake() {
    if (app.busy == _awake) return;
    _awake = app.busy;
    answerKeepAliveBusy(_awake);
    // For a screen reader: one sentence when the wait starts and one when it ends. The text of the answer is not
    // read while it comes, because each new word would start the reading again.
    if (mounted) {
      // No sentence in the voice conversation: the screen reader would talk into the microphone. And none for
      // an error: the error line is a live region and says it.
      if (!_voiceOpen && (_awake || app.error == null)) {
        SemanticsService.sendAnnouncement(View.of(context), _awake ? 'CatChat is thinking.' : 'The answer is ready.', TextDirection.ltr);
      }
    }
    _awakeLimit?.cancel();
    // Not off while the voice sheet is open: the conversation keeps the screen on.
    if (_awake) {
      _awakeLimit = Timer(const Duration(minutes: 5), () {
        if (!_voiceOpen) WakelockPlus.disable().catchError((_) {});
      });
    }
    WakelockPlus.toggle(enable: _awake || _voiceOpen).catchError((_) {});
  }

  @override
  void dispose() {
    app.removeListener(_keepAwake);
    app.removeListener(_chatChanged);
    app.removeListener(_holdPlace);
    _awakeLimit?.cancel();
    if (_awake) WakelockPlus.disable().catchError((_) {});
    _lifecycle.dispose();
    _input.dispose();
    _inputFocus.dispose();
    _list.dispose();
    _draftTimer?.cancel();
    super.dispose();
  }

  void _send() {
    if (app.busy || _input.text.trim().isEmpty) return;
    HapticFeedback.lightImpact();
    if (!app.send(_input.text)) return;
    _input.clear();
    app.saveDraft('');
    // The student can be far up in the chat: the new question shows.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_list.hasClients) _list.jumpTo(0);
    });
  }

  // Edit the last question: the student changes the text, and the app asks again.
  Future<void> _edit(Message question) async {
    _noKeyboard();
    final text = await showDialog<String>(
      context: context,
      builder: (_) => EditQuestionDialog(text: question.text),
    );
    if (text != null && identical(question, app.lastQuestion)) app.askAgain(text);
  }

  void _stop() {
    HapticFeedback.lightImpact();
    app.stop();
  }

  void _start(String text) {
    _input.value = TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
    _inputFocus.requestFocus();
  }

  // On iOS, Return on a hardware keyboard sends, and Shift+Return makes a new line. The screen keyboard sends no key events.
  // Not on Android: some screen keyboards there send the Return key event.
  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    final enter = event.logicalKey == LogicalKeyboardKey.enter || event.logicalKey == LogicalKeyboardKey.numpadEnter;
    if (defaultTargetPlatform != TargetPlatform.iOS || event is! KeyDownEvent || !enter || HardwareKeyboard.instance.isShiftPressed) {
      return KeyEventResult.ignored;
    }
    _send();
    return KeyEventResult.handled;
  }

  void _modelMenu() {
    // After a start with no network there is no list: ask again. The open sheet shows the list when it comes.
    if (app.models.isEmpty) app.refreshModels();
    _noKeyboard();
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => ModelSheet(app: app),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = app.chat.messages;
    final credential = app.credential;
    // Android Back with the drawer open closes the drawer. Without this, the first Back after a start closed the app.
    // A wide window (a phone on its side, a tablet) has the chat list next to the chat, and no drawer.
    final wide = MediaQuery.sizeOf(context).width >= ChatLayout.wideAt;
    return PopScope(
      canPop: wide || !_drawerOpen,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _scaffold.currentState?.closeDrawer();
      },
      child: _screen(context, theme, messages, credential),
    );
  }

  Widget _screen(BuildContext context, ThemeData theme, List<Message> messages, Credential? credential) {
    // The height for the error text and its buttons, over the message box. A phone on its side with the keyboard
    // up has almost none: the error waits until the keyboard closes, and the message box stays on the screen.
    final media = MediaQuery.of(context);
    final errorRoom = media.size.height - media.viewInsets.bottom - media.padding.vertical - kToolbarHeight - 72;
    return Scaffold(
      key: _scaffold,
      onDrawerChanged: (open) {
        if (open) _noKeyboard();
        setState(() => _drawerOpen = open);
      },
      appBar: AppBar(
        title: TextButton.icon(
          onPressed: _modelMenu,
          style: TextButton.styleFrom(foregroundColor: Colors.white),
          icon: const Icon(Icons.arrow_drop_down),
          iconAlignment: IconAlignment.end,
          label: Text(
            app.model == null ? 'No model' : modelName(app.model!),
            overflow: TextOverflow.ellipsis,
            semanticsLabel: 'Model: ${app.model == null ? 'none' : modelName(app.model!)}. Change model',
          ),
        ),
        actions: [
          if (app.demo) const Center(child: DemoBadge(playsVideo: true)),
          IconButton(onPressed: app.newChat, tooltip: 'New Chat', icon: const Icon(Icons.add_comment_outlined)),
        ],
      ),
      drawer: MediaQuery.sizeOf(context).width >= ChatLayout.wideAt ? null : ChatDrawer(app: app, onStart: _start),
      body: SafeArea(
        child: ChatLayout(
          panel: ChatDrawer(app: app, onStart: _start, panel: true),
          // ShortBody: a phone on its side with the keyboard up and large text has less height than the message
          // box needs. Then the body has the height of the message box and its top is off the screen.
          child: ShortBody(
            least: 64 * MediaQuery.textScalerOf(context).scale(1) + 12,
            child: Column(
              children: [
                if (credential != null && credential.expiresSoon)
                  MaterialBanner(
                    content: Text('Your CatChat key expires ${credential.expiresIn}.'),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => SignInScreen(app: app, renewing: true))),
                        child: const Text('Get a New Key'),
                      ),
                    ],
                  ),
                Expanded(
                  child: messages.isEmpty
                      ? Center(
                          // reverse: with the keyboard up, the bottom (the starter prompts) stays on the screen, and the logo scrolls off.
                          child: SingleChildScrollView(
                            reverse: true,
                            padding: const EdgeInsets.all(16),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                if (app.demo) ...[
                                  TodayCard(tools: app.demoTools!, onAsk: _start, open: app.todayOpen, onOpen: app.setTodayOpen),
                                  const SizedBox(height: 16),
                                ],
                                // With the Today card there is no logo: the first screen is for the chat, not for the brand.
                                if (!app.demo) Image.asset('assets/logo.png', height: 96, semanticLabel: 'catai logo'),
                                if (!app.demo) const SizedBox(height: 12),
                                Text('Ask CatChat a question.', style: theme.textTheme.titleMedium),
                                if (app.demo) ...[const SizedBox(height: 6), Text('Demo: the student data is mock data.', style: theme.textTheme.bodySmall)],
                                const SizedBox(height: 16),
                                StarterChips(questions: app.demo ? demoQuestions : _starters, onStart: _start),
                              ],
                            ),
                          ),
                        )
                      // The list is in reverse, so it stays at the bottom while the answer comes.
                      // shrinkWrap and the top alignment put a short chat at the top of the screen.
                      : Align(
                          alignment: Alignment.topCenter,
                          child: ListView.builder(
                            controller: _list,
                            reverse: true,
                            shrinkWrap: true,
                            padding: const EdgeInsets.all(12),
                            itemCount: messages.length,
                            itemBuilder: (_, i) {
                              final m = messages[messages.length - 1 - i];
                              final waits = i == 0 && app.waitingForPlan;
                              return MessageView(
                                key: i == 0 ? _lastMessage : null,
                                message: m,
                                thinking: app.busy && i == 0 && m.text.isEmpty && !waits,
                                continuing: app.continuing && i == 0,
                                complete: !(app.busy && i == 0),
                                onPlan: waits ? app.answerPlan : null,
                                // The last question and the last answer only: a change there loses no later message.
                                onEdit: app.canAskAgain && identical(m, app.lastQuestion) ? () => _edit(m) : null,
                                // Also for a last question with no answer (the student went to another chat while
                                // CatChat was thinking): without this it had no way to ask again.
                                onRegenerate: app.canAskAgain && i == 0 && (m.role == 'assistant' || (!app.canRetry && app.error == null))
                                    ? app.askAgain
                                    : null,
                                onReport: m.role == 'assistant' ? () => showReportProblem(context, app, answer: m.text) : null,
                                onContinue: app.canContinue && i == 0 && m.role == 'assistant' ? app.continueAnswer : null,
                              );
                            },
                          ),
                        ),
                ),
                if (app.error != null && errorRoom >= 48)
                  ConstrainedBox(
                    constraints: BoxConstraints(maxHeight: errorRoom),
                    child: SingleChildScrollView(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                        // The text has the full width, and a limit on its height: at the largest text size a row with
                        // the two buttons next to it left no room for the chat.
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            ConstrainedBox(
                              constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.3),
                              child: SingleChildScrollView(
                                child: Semantics(
                                  liveRegion: true,
                                  child: Text(app.error!, style: TextStyle(color: theme.colorScheme.error)),
                                ),
                              ),
                            ),
                            Wrap(
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                if (app.canRetry) TextButton.icon(onPressed: app.retry, icon: const Icon(Icons.refresh), label: const Text('Try Again')),
                                TextButton.icon(
                                  onPressed: () => showReportProblem(context, app),
                                  icon: const Icon(Icons.flag_outlined),
                                  label: const Text('Report'),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 4, 8, 8),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Expanded(
                        // Not a stop for the Tab key: the message box after it is.
                        child: Focus(
                          canRequestFocus: false,
                          skipTraversal: true,
                          onKeyEvent: _onKey,
                          child: TextField(
                            controller: _input,
                            focusNode: _inputFocus,
                            minLines: 1,
                            maxLines: 6,
                            textCapitalization: TextCapitalization.sentences,
                            decoration: InputDecoration(
                              hintText: 'Message CatChat',
                              hintMaxLines: 1,
                              filled: true,
                              fillColor: theme.colorScheme.surfaceContainer,
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(24)),
                              contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 4),
                      if (!app.busy)
                        IconButton(
                          onPressed: () async {
                            _noKeyboard();
                            _voiceOpen = true;
                            // The screen stays on for the conversation: when the phone locks, the microphone stops.
                            WakelockPlus.enable().catchError((_) {});
                            await showVoiceSheet(context, app);
                            _voiceOpen = false;
                            if (!_awake) WakelockPlus.disable().catchError((_) {});
                          },
                          tooltip: 'Talk to CatChat',
                          icon: const Icon(Icons.mic_none),
                        ),
                      app.busy
                          ? IconButton.filled(
                              onPressed: _stop,
                              tooltip: 'Stop',
                              style: IconButton.styleFrom(backgroundColor: theme.colorScheme.error, foregroundColor: theme.colorScheme.onError),
                              icon: const Icon(Icons.stop),
                            )
                          : IconButton.filled(onPressed: _send, tooltip: 'Send', icon: const Icon(Icons.arrow_upward)),
                    ],
                  ),
                ),
                // Always there, not only at the first start: a wrong answer with no warning is the first complaint
                // about each assistant. Not on a phone on its side with the keyboard up: no room.
                // More room at a large text size: the line has two lines there.
                if (errorRoom >= 100 * MediaQuery.textScalerOf(context).scale(1))
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 6),
                    child: Text(
                      canBeWrong,
                      textAlign: TextAlign.center,
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// Gives its child at least [least] of height. With less room, the bottom of the child is on the screen and its
// top is cut: no overflow stripe, and the message box stays.
class ShortBody extends StatelessWidget {
  const ShortBody({super.key, required this.least, required this.child});
  final double least;
  final Widget child;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      if (!box.hasBoundedHeight || box.maxHeight >= least) return child;
      return ClipRect(
        child: OverflowBox(alignment: Alignment.bottomCenter, minHeight: least, maxHeight: least, child: child),
      );
    },
  );
}

// The model menu. It follows the app state, so a model list that comes late shows in the open sheet.
class ModelSheet extends StatelessWidget {
  const ModelSheet({super.key, required this.app});
  final AppState app;

  @override
  Widget build(BuildContext sheet) {
    return ListenableBuilder(
      listenable: app,
      builder: (_, _) {
        final models = menuOrder(app.models);
        return DraggableScrollableSheet(
          expand: false,
          initialChildSize: 0.6,
          minChildSize: 0.3,
          maxChildSize: 0.95,
          snap: true,
          snapSizes: const [0.6],
          // The handle is in the list, so a drag on it (or on the list) moves the sheet: up makes it taller, down closes it.
          // The handle of showModalBottomSheet (showDragHandle) is not a part of the DraggableScrollableSheet: a drag up on it did nothing.
          builder: (_, scroll) => ListView(
            controller: scroll,
            children: [
              Center(
                child: Container(
                  key: const ValueKey('sheet-handle'),
                  width: 36,
                  height: 4,
                  margin: const EdgeInsets.symmetric(vertical: 12),
                  decoration: BoxDecoration(color: Theme.of(sheet).colorScheme.onSurfaceVariant, borderRadius: BorderRadius.circular(2)),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: Text('Model', style: Theme.of(sheet).textTheme.titleLarge),
              ),
              for (final id in models)
                ListTile(
                  title: Text(modelName(id)),
                  // A model with no name has its id as the title: not two times.
                  subtitle: modelNote(id) == null ? null : Text(modelNote(id)!),
                  isThreeLine: false,
                  selected: id == app.model,
                  selectedTileColor: Theme.of(sheet).colorScheme.secondary.withValues(alpha: 0.15),
                  trailing: id == app.model ? const Icon(Icons.check_circle, semanticLabel: 'Current model') : null,
                  onTap: () {
                    app.selectModel(id);
                    Navigator.of(sheet).pop();
                  },
                ),
              if (models.isEmpty) ...[
                const ListTile(title: Text('CatChat gave no model list. Check your network connection.')),
                Align(
                  alignment: Alignment.centerLeft,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    child: TextButton.icon(onPressed: app.refreshModels, icon: const Icon(Icons.refresh), label: const Text('Try Again')),
                  ),
                ),
              ],
            ],
          ),
        );
      },
    );
  }
}

class MessageView extends StatelessWidget {
  const MessageView({
    super.key,
    required this.message,
    this.thinking = false,
    this.continuing = false,
    this.complete = true,
    this.onPlan,
    this.onEdit,
    this.onRegenerate,
    this.onContinue,
    this.onReport,
  });
  final Message message;
  final bool thinking;
  // Continue was asked, and its first new text has not come.
  final bool continuing;
  // False while the answer comes. A complete answer has a Copy button.
  final bool complete;
  // Not null while the plan card of this message waits for the student: true sends the plan to the advisor.
  final void Function(bool send)? onPlan;
  // Not null on the last question: opens the edit dialog.
  final VoidCallback? onEdit;
  // Not null on the last answer: asks the question again.
  final VoidCallback? onRegenerate;
  // Not null: the answer stopped early and the app can ask the model to go on.
  final VoidCallback? onContinue;
  // Opens Report a Problem for this answer.
  final VoidCallback? onReport;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (message.role == 'user') {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          // "You asked" before the text, for a screen reader: the colour and the side of a bubble say nothing to it.
          Semantics(
            container: true,
            label: 'You asked',
            child: Container(
              margin: EdgeInsets.only(left: 48, top: 6, bottom: onEdit == null ? 6 : 0),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(color: theme.colorScheme.primaryContainer, borderRadius: BorderRadius.circular(16)),
              child: SelectionArea(
                child: Text(message.text, style: TextStyle(color: theme.colorScheme.onPrimaryContainer, fontSize: 16)),
              ),
            ),
          ),
          if (onEdit != null || onRegenerate != null)
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (onRegenerate != null) IconButton(onPressed: onRegenerate, tooltip: 'Ask again', iconSize: 18, icon: const Icon(Icons.refresh)),
                if (onEdit != null) IconButton(onPressed: onEdit, tooltip: 'Edit question', iconSize: 18, icon: const Icon(Icons.edit_outlined)),
              ],
            ),
        ],
      );
    }
    // The text for the screen, with the repairs.
    final shown = fixMath(fixTables(fixBareNumbers(cleanAnswer(message.text))));
    // Demo mode: one row for each mock tool that the model called.
    final lookups = [
      for (final lookup in message.lookups)
        Padding(
          padding: const EdgeInsets.only(bottom: 4),
          child: Row(
            children: [
              Icon(Icons.search, size: 16, color: theme.colorScheme.onSurfaceVariant),
              const SizedBox(width: 6),
              Expanded(child: Text('Looked up: $lookup', style: theme.textTheme.bodySmall)),
            ],
          ),
        ),
    ];
    if (thinking) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ...lookups,
            if (message.plan != null) PlanCard(plan: message.plan!, onAnswer: onPlan),
            Row(
              children: [
                const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                const SizedBox(width: 10),
                Text('Thinking...', style: theme.textTheme.bodyMedium),
              ],
            ),
          ],
        ),
      );
    }
    // flutter_markdown shows HTML in the answer as text.
    final code = TextStyle(fontFamily: monoFont, fontSize: 14, backgroundColor: theme.colorScheme.surfaceContainer);
    // explicitChildNodes: the parts of the answer are nodes of their own, in their order. Without it the label took
    // loose words of the answer out of order, and a double tap on the answer opened a link in it.
    return Semantics(
      container: true,
      explicitChildNodes: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // A heading with no size: a screen reader can jump from answer to answer.
            Semantics(header: true, label: 'CatChat answered', child: const SizedBox(width: 1, height: 1)),
            ...lookups,
            if (message.plan != null) PlanCard(plan: message.plan!, onAnswer: onPlan),
            if (message.text.isNotEmpty)
              // SelectionArea makes the text selectable with a long press. With selectable text widgets (selectable: true),
              // a drag on a wide table or a long code line selects text and does not scroll.
              // Not while the answer comes: a rebuild during a selection can break the selection (Flutter issue 195521).
              AnswerSelection(
                on: complete,
                child: MarkdownBody(
                  data: shown,
                  // A line break of the answer is a line break on the screen (an address, a verse, lines with "•").
                  softLineBreak: true,
                  builders: {'pre': CodeBlockBuilder(), 'math': MathBuilder()},
                  inlineSyntaxes: [MathSyntax()],
                  // The app does not load a picture from a web address in an answer: it shows the address as a link.
                  // ignore: deprecated_member_use
                  imageBuilder: (uri, _, alt) => ImageLink(uri: uri, alt: alt),
                  onTapLink: (_, href, _) {
                    // "example.com/page" with no scheme is a web address. A mail address opens the mail app.
                    final uri = href == null ? null : Uri.tryParse(RegExp(r'^[\w-]+(\.[\w-]+)+(/|$)').hasMatch(href) ? 'https://$href' : href);
                    if (uri != null && (uri.scheme == 'https' || uri.scheme == 'http' || uri.scheme == 'mailto')) {
                      launchUrl(uri, mode: LaunchMode.externalApplication);
                    }
                  },
                  styleSheet: MarkdownStyleSheet.fromTheme(theme).copyWith(
                    p: theme.textTheme.bodyLarge,
                    a: TextStyle(color: theme.colorScheme.primary, decoration: TextDecoration.underline),
                    code: code,
                    // CodeBlockBuilder draws the box of a code block.
                    codeblockDecoration: const BoxDecoration(),
                    codeblockPadding: EdgeInsets.zero,
                    // A wide table scrolls to the side.
                    // Up to three columns: the table fits the screen, with the text wrapped in the cells.
                    // More columns: each is as wide as its text, and the table scrolls to the side.
                    tableColumnWidth: widestTable(shown) <= 3 ? const FlexColumnWidth() : const IntrinsicColumnWidth(),
                    tableCellsPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                    tableBorder: TableBorder.all(color: theme.dividerColor),
                    tableHead: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.bold),
                    tableBody: theme.textTheme.bodyMedium,
                  ),
                ),
              ),
            if (continuing)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Row(
                  children: [
                    const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)),
                    const SizedBox(width: 10),
                    Text('Continuing...', style: theme.textTheme.bodySmall),
                  ],
                ),
              ),
            // An answer that stopped before its end says so. A student must not take a half answer for a whole one.
            if (complete && message.cut != null && message.text.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  children: [
                    Text(
                      message.cut == 'length' ? 'This answer reached the length limit.' : 'This answer stopped early.',
                      style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                    ),
                    if (onContinue != null)
                      OutlinedButton.icon(onPressed: onContinue, icon: const Icon(Icons.play_arrow, size: 18), label: const Text('Continue')),
                  ],
                ),
              ),
            if (complete && (message.text.isNotEmpty || onRegenerate != null))
              Row(
                children: [
                  if (message.text.isNotEmpty)
                    // The copy is plain text: no ** or ## in it. The markdown is in the menu next to it.
                    IconButton(
                      onPressed: () => copyText(context, toPlainText(message.text)),
                      tooltip: 'Copy answer',
                      iconSize: 18,
                      icon: const Icon(Icons.copy),
                    ),
                  if (message.text.isNotEmpty)
                    PopupMenuButton<String>(
                      tooltip: 'More for this answer',
                      icon: const Icon(Icons.more_horiz, size: 18),
                      onSelected: (action) {
                        if (action == 'markdown') {
                          copyText(context, message.text);
                        } else if (action == 'report') {
                          onReport?.call();
                        } else {
                          FocusManager.instance.primaryFocus?.unfocus();
                          Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => SelectTextScreen(text: toPlainText(message.text))));
                        }
                      },
                      itemBuilder: (_) => [
                        const PopupMenuItem(value: 'select', child: Text('Select Text')),
                        const PopupMenuItem(value: 'markdown', child: Text('Copy as Markdown')),
                        if (onReport != null) const PopupMenuItem(value: 'report', child: Text('Report This Answer')),
                      ],
                    ),
                  if (onRegenerate != null) IconButton(onPressed: onRegenerate, tooltip: 'Regenerate answer', iconSize: 18, icon: const Icon(Icons.refresh)),
                  // The model that wrote the answer: the answers of two models are not the same.
                  if (message.model != null && message.text.isNotEmpty)
                    Flexible(
                      child: Padding(
                        padding: const EdgeInsets.only(left: 8),
                        child: Text(
                          modelName(message.model!),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          semanticsLabel: 'Model: ${modelName(message.model!)}',
                          style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                        ),
                      ),
                    ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

// The starter prompts of the empty chat. A few wrap in the middle. Many are one row that scrolls to the side,
// so they take one line of the screen and not six.
class StarterChips extends StatelessWidget {
  const StarterChips({super.key, required this.questions, required this.onStart});
  final Map<String, String> questions;
  final void Function(String text) onStart;

  @override
  Widget build(BuildContext context) {
    final chips = [for (final q in questions.entries) ActionChip(label: Text(q.key), onPressed: () => onStart(q.value))];
    if (chips.length <= 4) return Wrap(alignment: WrapAlignment.center, spacing: 8, runSpacing: 4, children: chips);
    // The right end of the row fades out: a sign that there are more prompts to the side.
    return ShaderMask(
      blendMode: BlendMode.dstIn,
      shaderCallback: (box) => const LinearGradient(colors: [Colors.white, Colors.white, Colors.transparent], stops: [0, 0.92, 1]).createShader(box),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.only(right: 48),
        child: Row(
          children: [for (final chip in chips) Padding(padding: const EdgeInsets.only(right: 8), child: chip)],
        ),
      ),
    );
  }
}

// Makes an answer selectable when it is complete.
class AnswerSelection extends StatelessWidget {
  const AnswerSelection({super.key, required this.on, required this.child});
  final bool on;
  final Widget child;

  @override
  Widget build(BuildContext context) => on ? SelectionArea(child: child) : child;
}

// The dialog of Edit question. It gives the new text, or null for Cancel.
class EditQuestionDialog extends StatefulWidget {
  const EditQuestionDialog({super.key, required this.text});
  final String text;

  @override
  State<EditQuestionDialog> createState() => _EditQuestionDialogState();
}

class _EditQuestionDialogState extends State<EditQuestionDialog> {
  late final _input = TextEditingController(text: widget.text)..addListener(() => setState(() {}));

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Edit question'),
      content: TextField(
        controller: _input,
        autofocus: true,
        minLines: 1,
        maxLines: 6,
        textCapitalization: TextCapitalization.sentences,
        decoration: const InputDecoration(labelText: 'Your question'),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: _input.text.trim().isEmpty ? null : () => Navigator.of(context).pop(_input.text.trim()), child: const Text('Ask Again')),
      ],
    );
  }
}

// The dialog for a new name of a chat. An empty name gives the chat its first title again.
class RenameChatDialog extends StatefulWidget {
  const RenameChatDialog({super.key, required this.name});
  final String name;

  @override
  State<RenameChatDialog> createState() => _RenameChatDialogState();
}

class _RenameChatDialogState extends State<RenameChatDialog> {
  late final _input = TextEditingController(text: widget.name)..selection = TextSelection(baseOffset: 0, extentOffset: widget.name.length);

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Rename chat'),
      content: TextField(
        controller: _input,
        autofocus: true,
        maxLength: 80,
        textCapitalization: TextCapitalization.sentences,
        decoration: const InputDecoration(labelText: 'Name'),
        onSubmitted: (text) => Navigator.of(context).pop(text),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.of(context).pop(_input.text), child: const Text('Rename')),
      ],
    );
  }
}

class ChatDrawer extends StatefulWidget {
  const ChatDrawer({super.key, required this.app, this.onStart, this.panel = false});
  // True: the list is a fixed part of a wide screen, not a drawer that closes.
  final bool panel;
  final AppState app;
  // Puts text in the message box of the chat screen (demo mode: Advising).
  final void Function(String text)? onStart;

  @override
  State<ChatDrawer> createState() => _ChatDrawerState();
}

class _ChatDrawerState extends State<ChatDrawer> {
  AppState get app => widget.app;
  void Function(String text)? get onStart => widget.onStart;

  // The words in the search box. The list shows the chats that have them.
  final _search = TextEditingController();

  // Closes the drawer. The fixed list of a wide screen stays.
  void _close(BuildContext context) {
    if (!widget.panel) Navigator.of(context).pop();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _signOut(BuildContext context) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text('This removes your CatChat key and all chats from this phone.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(d).pop(false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.of(d).pop(true), child: const Text('Sign Out')),
        ],
      ),
    );
    if (yes == true) await app.signOut();
  }

  // A delete cannot be undone, so the student confirms it.
  Future<bool> _confirmDelete(BuildContext context, Chat c) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Delete this chat?'),
        content: Text(c.title, maxLines: 2, overflow: TextOverflow.ellipsis),
        actions: [
          TextButton(onPressed: () => Navigator.of(dialog).pop(false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.of(dialog).pop(true), child: const Text('Delete')),
        ],
      ),
    );
    return yes == true;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final found = [
      for (final c in app.chats)
        if (c.matches(_search.text)) c,
    ];
    // Settings, Report a Problem and Sign Out stay at the bottom of a high drawer. In the fixed panel of a wide
    // window, and on a low screen (a phone on its side), they are the end of the list: with the keyboard up
    // there is no room for three fixed rows.
    // Large text needs more height: at 200% the fixed rows left no room for the chats.
    final pinned = !widget.panel && MediaQuery.sizeOf(context).height / MediaQuery.textScalerOf(context).scale(1) >= 500;
    final footer = <Widget>[
      const Divider(height: 1),
      ListTile(
        leading: const Icon(Icons.settings_outlined),
        title: const Text('Settings'),
        onTap: () {
          final navigator = Navigator.of(context);
          _close(context);
          navigator.push(MaterialPageRoute<void>(builder: (_) => SettingsScreen(app: app)));
        },
      ),
      ListTile(
        leading: const Icon(Icons.flag_outlined),
        title: const Text('Report a Problem'),
        // The dialog and its message are on the chat screen, so the drawer closes first.
        onTap: () {
          final screen = Navigator.of(context).context;
          _close(context);
          showReportProblem(screen, app);
        },
      ),
      ListTile(leading: const Icon(Icons.logout), title: const Text('Sign Out'), onTap: () => _signOut(context)),
    ];
    final list = SafeArea(
      child: Column(
        children: [
          // One list for the head, the menu and the chats: on a short screen (landscape) all of it scrolls.
          Expanded(
            child: ListView(
              padding: EdgeInsets.zero,
              children: [
                ListTile(
                  leading: Image.asset('assets/logo.png', height: 40, semanticLabel: 'catai logo'),
                  title: Text('catai', style: theme.textTheme.titleLarge),
                  subtitle: app.credential?.user == null ? null : Text(app.credential!.user!, maxLines: 1, overflow: TextOverflow.ellipsis),
                  // Not at a large text size: the badge left the name one letter of width.
                  trailing: app.demo && MediaQuery.textScalerOf(context).scale(1) <= 1.3 ? const DemoBadge(playsVideo: true) : null,
                ),
                ListTile(
                  leading: const Icon(Icons.add_comment_outlined),
                  title: const Text('New Chat'),
                  onTap: () {
                    app.newChat();
                    _close(context);
                  },
                ),
                if (app.demo)
                  ListTile(
                    leading: const Icon(Icons.menu_book_outlined),
                    title: const Text('Classes'),
                    subtitle: const Text('Grades and work due, mock data'),
                    onTap: () async {
                      final navigator = Navigator.of(context);
                      _close(context);
                      final course = await navigator.push<String>(MaterialPageRoute(builder: (_) => ClassesScreen(tools: app.demoTools!)));
                      if (course == null) return;
                      app.newChat();
                      onStart?.call('In $course: ');
                    },
                  ),
                if (app.demo)
                  ListTile(
                    leading: const Icon(Icons.school_outlined),
                    title: const Text('Advising'),
                    subtitle: const Text('Plan your classes with mock data'),
                    onTap: () {
                      app.newChat();
                      _close(context);
                      onStart?.call('Help me plan my classes for Spring 2027.');
                    },
                  ),
                const Divider(height: 1),
                if (app.chats.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(24),
                    child: Center(child: Text('No saved chats', style: theme.textTheme.bodySmall)),
                  )
                else
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
                    child: TextField(
                      controller: _search,
                      onChanged: (_) => setState(() {}),
                      textInputAction: TextInputAction.search,
                      decoration: InputDecoration(
                        hintText: 'Search chats',
                        isDense: true,
                        prefixIcon: const Icon(Icons.search),
                        suffixIcon: _search.text.isEmpty
                            ? null
                            : IconButton(tooltip: 'Clear search', icon: const Icon(Icons.clear), onPressed: () => setState(_search.clear)),
                        border: OutlineInputBorder(borderRadius: BorderRadius.circular(24)),
                      ),
                    ),
                  ),
                if (app.chats.isNotEmpty && found.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(24),
                    child: Center(child: Text('No chat has these words', style: theme.textTheme.bodySmall)),
                  ),
                for (final c in found)
                  Dismissible(
                    key: ValueKey(c.id),
                    direction: DismissDirection.endToStart,
                    background: Container(
                      color: theme.colorScheme.error,
                      alignment: Alignment.centerRight,
                      padding: const EdgeInsets.only(right: 16),
                      child: Icon(Icons.delete, color: theme.colorScheme.onError, semanticLabel: 'Delete'),
                    ),
                    confirmDismiss: (_) => _confirmDelete(context, c),
                    onDismissed: (_) => app.deleteChat(c),
                    child: ListTile(
                      leading: c.pinned ? const Icon(Icons.push_pin, size: 18, semanticLabel: 'Pinned') : null,
                      minLeadingWidth: 18,
                      // Two lines at a large text size: on one line each title was its first word only.
                      title: Text(c.title, maxLines: MediaQuery.textScalerOf(context).scale(1) > 1.3 ? 2 : 1, overflow: TextOverflow.ellipsis),
                      selected: identical(c, app.chat),
                      // The open chat: a tint too, not the colour of the text only.
                      selectedTileColor: theme.colorScheme.secondary.withValues(alpha: 0.15),
                      trailing: PopupMenuButton<String>(
                        tooltip: 'Chat menu',
                        icon: const Icon(Icons.more_horiz),
                        onSelected: (action) async {
                          if (action == 'copy' || action == 'markdown') {
                            // The "Copied" message is on the chat screen, under the drawer: close the drawer to show it.
                            copyText(context, action == 'copy' ? chatAsPlainText(c) : c.toMarkdown());
                            _close(context);
                          } else if (action == 'rename') {
                            final name = await showDialog<String>(
                              context: context,
                              // The name, or the first title without its "..." at the end.
                              builder: (_) => RenameChatDialog(name: c.name ?? c.title.replaceFirst(RegExp(r'\.\.\.$'), '')),
                            );
                            if (name != null) await app.renameChat(c, name);
                          } else if (action == 'pin') {
                            await app.pinChat(c, !c.pinned);
                          } else if (await _confirmDelete(context, c)) {
                            await app.deleteChat(c);
                          }
                        },
                        itemBuilder: (_) => [
                          const PopupMenuItem(value: 'rename', child: Text('Rename')),
                          PopupMenuItem(value: 'pin', child: Text(c.pinned ? 'Unpin' : 'Pin')),
                          const PopupMenuDivider(),
                          const PopupMenuItem(value: 'copy', child: Text('Copy Chat')),
                          const PopupMenuItem(value: 'markdown', child: Text('Copy as Markdown')),
                          const PopupMenuDivider(),
                          const PopupMenuItem(value: 'delete', child: Text('Delete')),
                        ],
                      ),
                      onTap: () {
                        app.openChat(c);
                        _close(context);
                      },
                    ),
                  ),
                if (!pinned) ...footer,
              ],
            ),
          ),
          if (pinned) ...footer,
        ],
      ),
    );
    return widget.panel ? Material(color: theme.colorScheme.surface, child: list) : Drawer(child: list);
  }
}

// The chat with a limit on its width, so that a line of text is not too long to read. On a wide window the
// chat list is a fixed panel on the left.
class ChatLayout extends StatelessWidget {
  const ChatLayout({super.key, required this.panel, required this.child});
  final Widget panel;
  final Widget child;

  // The width of the window, in points, from which the chat list is next to the chat: a phone on its side, a tablet.
  static const wideAt = 700.0;
  static const panelWidth = 300.0;
  // About 80 characters of text in a line.
  static const chatWidth = 760.0;

  @override
  Widget build(BuildContext context) {
    final chat = Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: chatWidth),
        child: child,
      ),
    );
    // The same Row and the same key in both layouts: a turn of the phone does not build the chat again.
    final wide = MediaQuery.sizeOf(context).width >= wideAt;
    return Row(
      children: [
        if (wide) SizedBox(width: panelWidth, child: panel),
        if (wide) const VerticalDivider(width: 1),
        Expanded(key: const ValueKey('chat'), child: chat),
      ],
    );
  }
}
