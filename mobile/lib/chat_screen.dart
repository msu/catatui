// The chat screen: the messages, the message box, the model menu, and the drawer with the saved chats.

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
import 'package:flutter/foundation.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'auth.dart';
import 'chats.dart';
import 'classes_screen.dart';
import 'config.dart';
import 'demo_tools.dart';
import 'demo_widgets.dart';
import 'feedback.dart';
import 'markdown.dart';
import 'settings_screen.dart';
import 'sign_in_screen.dart';
import 'today_card.dart';
import 'voice.dart';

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
  };

  final _input = TextEditingController();
  final _inputFocus = FocusNode();
  final _scaffold = GlobalKey<ScaffoldState>();
  bool _drawerOpen = false;
  // The system can end the app in the background with no warning, so the open chat is saved when the app leaves the front.
  late final _lifecycle = AppLifecycleListener(
    onInactive: () => app.saveNow(),
    onPause: () {
      app.leftFront();
      app.saveNow();
    },
    onResume: () => app.refreshModelsIfMissing(),
  );

  AppState get app => widget.app;

  @override
  void initState() {
    super.initState();
    _lifecycle;
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _input.dispose();
    _inputFocus.dispose();
    super.dispose();
  }

  void _send() {
    if (app.busy || _input.text.trim().isEmpty) return;
    HapticFeedback.lightImpact();
    if (app.send(_input.text)) _input.clear();
  }

  // Edit the last question: the student changes the text, and the app asks again.
  Future<void> _edit(Message question) async {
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
    return PopScope(
      canPop: !_drawerOpen,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _scaffold.currentState?.closeDrawer();
      },
      child: _screen(context, theme, messages, credential),
    );
  }

  Widget _screen(BuildContext context, ThemeData theme, List<Message> messages, Credential? credential) {
    return Scaffold(
      key: _scaffold,
      onDrawerChanged: (open) => setState(() => _drawerOpen = open),
      appBar: AppBar(
        title: TextButton.icon(
          onPressed: _modelMenu,
          style: TextButton.styleFrom(foregroundColor: Colors.white),
          icon: const Icon(Icons.arrow_drop_down),
          iconAlignment: IconAlignment.end,
          label: Text(app.model == null ? 'No model' : modelName(app.model!), overflow: TextOverflow.ellipsis),
        ),
        actions: [
          if (app.demo) const Center(child: DemoBadge(playsVideo: true)),
          IconButton(onPressed: app.newChat, tooltip: 'New Chat', icon: const Icon(Icons.add_comment_outlined)),
        ],
      ),
      drawer: ChatDrawer(app: app, onStart: _start),
      body: SafeArea(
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
                            if (app.demo) ...[TodayCard(tools: app.demoTools!, onAsk: _start), const SizedBox(height: 16)],
                            Image.asset('assets/logo.png', height: app.demo ? 56 : 96, semanticLabel: 'catai logo'),
                            const SizedBox(height: 12),
                            Text('Ask CatChat a question.', style: theme.textTheme.titleMedium),
                            if (app.demo) ...[const SizedBox(height: 6), Text('Demo: the student data is mock data.', style: theme.textTheme.bodySmall)],
                            const SizedBox(height: 16),
                            Wrap(
                              alignment: WrapAlignment.center,
                              spacing: 8,
                              runSpacing: 4,
                              children: [
                                for (final s in (app.demo ? demoQuestions : _starters).entries)
                                  ActionChip(label: Text(s.key), onPressed: () => _start(s.value)),
                              ],
                            ),
                          ],
                        ),
                      ),
                    )
                  // The list is in reverse, so it stays at the bottom while the answer comes.
                  // shrinkWrap and the top alignment put a short chat at the top of the screen.
                  : Align(
                      alignment: Alignment.topCenter,
                      child: ListView.builder(
                        reverse: true,
                        shrinkWrap: true,
                        padding: const EdgeInsets.all(12),
                        itemCount: messages.length,
                        itemBuilder: (_, i) {
                          final m = messages[messages.length - 1 - i];
                          final waits = i == 0 && app.waitingForPlan;
                          return MessageView(
                            message: m,
                            thinking: app.busy && i == 0 && m.text.isEmpty && !waits,
                            complete: !(app.busy && i == 0),
                            onPlan: waits ? app.answerPlan : null,
                            // The last question and the last answer only: a change there loses no later message.
                            onEdit: app.canAskAgain && identical(m, app.lastQuestion) ? () => _edit(m) : null,
                            onRegenerate: app.canAskAgain && i == 0 && m.role == 'assistant' ? app.askAgain : null,
                          );
                        },
                      ),
                    ),
            ),
            if (app.error != null)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(app.error!, style: TextStyle(color: theme.colorScheme.error)),
                    ),
                    if (app.canRetry) TextButton.icon(onPressed: app.retry, icon: const Icon(Icons.refresh), label: const Text('Try Again')),
                    IconButton(onPressed: () => showReportProblem(context, app), tooltip: 'Report this problem', icon: const Icon(Icons.flag_outlined)),
                  ],
                ),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 8, 8),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: Focus(
                      onKeyEvent: _onKey,
                      child: TextField(
                        controller: _input,
                        focusNode: _inputFocus,
                        minLines: 1,
                        maxLines: 6,
                        textCapitalization: TextCapitalization.sentences,
                        decoration: InputDecoration(
                          hintText: 'Message CatChat',
                          filled: true,
                          fillColor: theme.colorScheme.surfaceContainer,
                          border: OutlineInputBorder(borderRadius: BorderRadius.circular(24)),
                          contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  if (!app.busy) IconButton(onPressed: () => showVoiceSheet(context, app), tooltip: 'Talk to CatChat', icon: const Icon(Icons.mic_none)),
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
          ],
        ),
      ),
    );
  }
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
                  subtitle: Text([?modelNotes[id], id].join('\n')),
                  isThreeLine: modelNotes[id] != null,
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
  const MessageView({super.key, required this.message, this.thinking = false, this.complete = true, this.onPlan, this.onEdit, this.onRegenerate});
  final Message message;
  final bool thinking;
  // False while the answer comes. A complete answer has a Copy button.
  final bool complete;
  // Not null while the plan card of this message waits for the student: true sends the plan to the advisor.
  final void Function(bool send)? onPlan;
  // Not null on the last question: opens the edit dialog.
  final VoidCallback? onEdit;
  // Not null on the last answer: asks the question again.
  final VoidCallback? onRegenerate;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (message.role == 'user') {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Container(
            margin: EdgeInsets.only(left: 48, top: 6, bottom: onEdit == null ? 6 : 0),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(color: theme.colorScheme.primaryContainer, borderRadius: BorderRadius.circular(16)),
            child: SelectableText(message.text, style: TextStyle(color: theme.colorScheme.onPrimaryContainer, fontSize: 16)),
          ),
          if (onEdit != null)
            IconButton(onPressed: onEdit, tooltip: 'Edit question', visualDensity: VisualDensity.compact, iconSize: 18, icon: const Icon(Icons.edit_outlined)),
        ],
      );
    }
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
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ...lookups,
          if (message.plan != null) PlanCard(plan: message.plan!, onAnswer: onPlan),
          if (message.text.isNotEmpty)
            // SelectionArea makes the text selectable with a long press. With selectable text widgets (selectable: true),
            // a drag on a wide table or a long code line selects text and does not scroll.
            SelectionArea(
              child: MarkdownBody(
                data: fixMath(fixTables(message.text)),
                builders: {'pre': CodeBlockBuilder(), 'math': MathBuilder()},
                inlineSyntaxes: [MathSyntax()],
                // The app does not load a picture from a web address in an answer: it shows the address as a link.
                // ignore: deprecated_member_use
                imageBuilder: (uri, _, alt) => ImageLink(uri: uri, alt: alt),
                onTapLink: (_, href, _) {
                  final uri = href == null ? null : Uri.tryParse(href);
                  if (uri != null && (uri.scheme == 'https' || uri.scheme == 'http')) launchUrl(uri, mode: LaunchMode.externalApplication);
                },
                styleSheet: MarkdownStyleSheet.fromTheme(theme).copyWith(
                  p: theme.textTheme.bodyLarge,
                  code: code,
                  // CodeBlockBuilder draws the box of a code block.
                  codeblockDecoration: const BoxDecoration(),
                  codeblockPadding: EdgeInsets.zero,
                  // A wide table scrolls to the side.
                  tableColumnWidth: const IntrinsicColumnWidth(),
                  tableCellsPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  tableBorder: TableBorder.all(color: theme.dividerColor),
                  tableHead: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.bold),
                  tableBody: theme.textTheme.bodyMedium,
                ),
              ),
            ),
          if (complete && (message.text.isNotEmpty || onRegenerate != null))
            Row(
              children: [
                if (message.text.isNotEmpty)
                  IconButton(
                    onPressed: () => copyText(context, message.text),
                    tooltip: 'Copy answer',
                    visualDensity: VisualDensity.compact,
                    iconSize: 18,
                    icon: const Icon(Icons.copy),
                  ),
                if (onRegenerate != null)
                  IconButton(
                    onPressed: onRegenerate,
                    tooltip: 'Regenerate answer',
                    visualDensity: VisualDensity.compact,
                    iconSize: 18,
                    icon: const Icon(Icons.refresh),
                  ),
              ],
            ),
        ],
      ),
    );
  }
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
      content: TextField(controller: _input, autofocus: true, minLines: 1, maxLines: 6, textCapitalization: TextCapitalization.sentences),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: _input.text.trim().isEmpty ? null : () => Navigator.of(context).pop(_input.text.trim()), child: const Text('Ask Again')),
      ],
    );
  }
}

class ChatDrawer extends StatefulWidget {
  const ChatDrawer({super.key, required this.app, this.onStart});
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
    return Drawer(
      child: SafeArea(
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
                    subtitle: app.credential?.user == null ? null : Text(app.credential!.user!),
                    trailing: app.demo ? const DemoBadge(playsVideo: true) : null,
                  ),
                  ListTile(
                    leading: const Icon(Icons.add_comment_outlined),
                    title: const Text('New Chat'),
                    onTap: () {
                      app.newChat();
                      Navigator.of(context).pop();
                    },
                  ),
                  if (app.demo)
                    ListTile(
                      leading: const Icon(Icons.menu_book_outlined),
                      title: const Text('Classes'),
                      subtitle: const Text('Grades and work due, mock data'),
                      onTap: () async {
                        final navigator = Navigator.of(context)..pop();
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
                        Navigator.of(context).pop();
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
                        title: Text(c.title, maxLines: 1, overflow: TextOverflow.ellipsis),
                        selected: identical(c, app.chat),
                        trailing: PopupMenuButton<String>(
                          tooltip: 'Chat menu',
                          icon: const Icon(Icons.more_horiz),
                          onSelected: (action) async {
                            if (action == 'copy') {
                              // The "Copied" message is on the chat screen, under the drawer: close the drawer to show it.
                              copyText(context, c.toMarkdown());
                              Navigator.of(context).pop();
                            } else if (await _confirmDelete(context, c)) {
                              await app.deleteChat(c);
                            }
                          },
                          itemBuilder: (_) => const [
                            PopupMenuItem(value: 'copy', child: Text('Copy Chat')),
                            PopupMenuItem(value: 'delete', child: Text('Delete')),
                          ],
                        ),
                        onTap: () {
                          app.openChat(c);
                          Navigator.of(context).pop();
                        },
                      ),
                    ),
                ],
              ),
            ),
            const Divider(height: 1),
            ListTile(
              leading: const Icon(Icons.settings_outlined),
              title: const Text('Settings'),
              onTap: () {
                final navigator = Navigator.of(context)..pop();
                navigator.push(MaterialPageRoute<void>(builder: (_) => SettingsScreen(app: app)));
              },
            ),
            ListTile(
              leading: const Icon(Icons.flag_outlined),
              title: const Text('Report a Problem'),
              // The dialog and its message are on the chat screen, so the drawer closes first.
              onTap: () {
                final screen = Navigator.of(context).context;
                Navigator.of(context).pop();
                showReportProblem(screen, app);
              },
            ),
            ListTile(leading: const Icon(Icons.logout), title: const Text('Sign Out'), onTap: () => _signOut(context)),
          ],
        ),
      ),
    );
  }
}
