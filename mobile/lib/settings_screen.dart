// Settings: About, and Advanced with the Diagnostics screen. See src/md/features/mobile.md, "Diagnostics".

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';

import 'app_state.dart';
import 'config.dart';
import 'diagnostics.dart';
import 'feedback.dart';
import 'markdown.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key, required this.app});
  final AppState app;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final key = app.credential;
    Widget head(String text) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 20, 16, 4),
      child: Semantics(
        header: true,
        child: Text(text, style: theme.textTheme.labelLarge?.copyWith(color: theme.colorScheme.primary)),
      ),
    );
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      // SafeArea: on its side the phone has the camera at the left or right edge of the screen.
      body: SafeArea(
        child: ListView(
          children: [
            head('About'),
            ListTile(title: const Text('catai'), subtitle: Text('Version $appVersion')),
            ListTile(
              title: const Text('Your CatChat key'),
              subtitle: Text(
                key == null
                    ? 'Not signed in'
                    : key.expiryKnown
                    ? 'Expires ${key.expiresIn}'
                    : 'May expire ${key.expiresIn}. The CatChat key page has the exact date.',
              ),
            ),
            const ListTile(
              title: Text('Privacy'),
              subtitle: Text('Your chats are saved on this phone only. Your questions go to CatChat at MSU, and to no other company.'),
            ),
            head('Advanced'),
            ListTile(
              leading: const Icon(Icons.monitor_heart_outlined),
              title: const Text('Diagnostics'),
              subtitle: const Text('See why CatChat does not answer'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DiagnosticsScreen(app: app))),
            ),
          ],
        ),
      ),
    );
  }
}

// The icon, the colour and the word of a state. The word is there so that the colour is not the only sign.
(IconData, Color, String) stateLook(CheckState state, ColorScheme scheme) => switch (state) {
  CheckState.ok => (Icons.check_circle, const Color(0xFF2E7D32), 'OK'),
  CheckState.warn => (Icons.warning_amber_rounded, const Color(0xFFB26A00), 'Warning'),
  CheckState.fail => (Icons.cancel, scheme.error, 'Failed'),
  CheckState.running => (Icons.hourglass_top, scheme.primary, 'Checking'),
  CheckState.skipped => (Icons.remove_circle_outline, scheme.onSurfaceVariant, 'Not checked'),
  CheckState.waiting => (Icons.radio_button_unchecked, scheme.onSurfaceVariant, 'Not checked'),
};

class DiagnosticsScreen extends StatefulWidget {
  const DiagnosticsScreen({super.key, required this.app, this.diagnostics});
  final AppState app;
  // The tests give one with fake lookups.
  final Diagnostics? diagnostics;

  @override
  State<DiagnosticsScreen> createState() => _DiagnosticsScreenState();
}

class _DiagnosticsScreenState extends State<DiagnosticsScreen> {
  late final Diagnostics _d = widget.diagnostics ?? Diagnostics(widget.app);
  bool _problemsOnly = false;

  AppState get app => widget.app;

  @override
  void initState() {
    super.initState();
    _check();
  }

  @override
  void dispose() {
    _d.dispose();
    super.dispose();
  }

  // The four cheap checks run when the screen opens. The result is read aloud one time, at the end.
  Future<void> _check() async {
    await _d.run();
    if (mounted) SemanticsService.sendAnnouncement(View.of(context), _d.verdict.$2, TextDirection.ltr);
  }

  void _requestDetail(Map<String, dynamic> e) {
    final text = [
      requestLine(e),
      '',
      'Time to the answer of the server: ${seconds(e['headers_ms'] as num?)}',
      'Time to the first text: ${seconds(e['first_text_ms'] as num?)}',
      'Total time: ${seconds(e['total_ms'] as num?)}',
      'Requests to CatChat for this question: ${e['rounds'] ?? 1}',
      if (e['background'] == true) 'The app left the front while the answer came. The phone can stop the answer then.',
    ].join('\n');
    showDialog<void>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text('${e['result']} · ${modelName('${e['model']}')}'),
        content: SingleChildScrollView(child: SelectableText(text)),
        actions: [
          TextButton(
            onPressed: () {
              copyText(context, text);
              Navigator.of(dialog).pop();
            },
            child: const Text('Copy'),
          ),
          FilledButton(onPressed: () => Navigator.of(dialog).pop(), child: const Text('Close')),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    Widget head(String text, {Widget? trailing}) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 20, 8, 4),
      // A Wrap: at a large text size the button goes under the heading. In a Row the heading broke in each word.
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Semantics(
            header: true,
            child: Text(text, style: theme.textTheme.labelLarge?.copyWith(color: theme.colorScheme.primary)),
          ),
          ?trailing,
        ],
      ),
    );
    return Scaffold(
      appBar: AppBar(title: const Text('Diagnostics')),
      body: ListenableBuilder(
        listenable: Listenable.merge([_d, app]),
        builder: (context, _) {
          final (state, sentence) = _d.verdict;
          final (icon, colour, word) = stateLook(state, theme.colorScheme);
          final checked = _d.checkedAt;
          final all = app.requests.entries.reversed.toList();
          final shown = [
            for (final e in all)
              if (!_problemsOnly || (e['result'] != RequestResult.answered && e['result'] != RequestResult.stopped)) e,
          ];
          final wait = _d.coolDown;
          return SafeArea(
            child: ListView(
              padding: const EdgeInsets.only(bottom: 24),
              children: [
                // The verdict: one sentence, the first thing on the screen.
                Container(
                  margin: const EdgeInsets.fromLTRB(12, 12, 12, 0),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: theme.colorScheme.surfaceContainerLowest,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: colour, width: 2),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(icon, color: colour, size: 32, semanticLabel: word),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(sentence, style: theme.textTheme.titleMedium),
                            const SizedBox(height: 4),
                            Text(checked == null ? 'The check runs now.' : 'Checked at ${stamp(checked).substring(11)}', style: theme.textTheme.bodySmall),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                head(
                  'Connection check',
                  trailing: TextButton.icon(onPressed: _d.running ? null : _check, icon: const Icon(Icons.refresh), label: const Text('Check Again')),
                ),
                for (final c in _d.checks) CheckRow(check: c),
                CheckRow(
                  check: _d.modelAnswers,
                  action: TextButton(
                    onPressed: _d.canTestModel ? _d.testModel : null,
                    child: Text(wait == null ? 'Test ${app.model == null ? 'Model' : modelName(app.model!)}' : 'Wait ${wait.inSeconds} s'),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 0),
                  child: Text(
                    'The model test sends the words "${Diagnostics.testPrompt}", not your chat. All students share the models, so the test runs only when you tap it.',
                    style: theme.textTheme.bodySmall,
                  ),
                ),
                head(
                  'Recent chats',
                  trailing: all.isEmpty
                      ? null
                      : FilterChip(label: const Text('Problems only'), selected: _problemsOnly, onSelected: (on) => setState(() => _problemsOnly = on)),
                ),
                if (shown.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: Text(
                      all.isEmpty ? 'No chats yet. The questions that you send show here, with their times.' : 'No chat with a problem.',
                      style: theme.textTheme.bodyMedium,
                    ),
                  ),
                for (final e in shown) RequestRow(entry: e, onTap: () => _requestDetail(e)),
                head('Share'),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    children: [
                      OutlinedButton.icon(onPressed: () => copyText(context, _d.report()), icon: const Icon(Icons.copy), label: const Text('Copy Report')),
                      OutlinedButton.icon(
                        onPressed: () => showReportProblem(context, app),
                        icon: const Icon(Icons.flag_outlined),
                        label: const Text('Report a Problem'),
                      ),
                      if (all.isNotEmpty)
                        TextButton(
                          onPressed: () async {
                            await app.requests.clear();
                            if (mounted) setState(() {});
                          },
                          child: const Text('Clear Recent Chats'),
                        ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
                  child: Text(
                    'Diagnostics keep times, model names and error messages for the last ${RequestLog.max} questions. '
                    'They do not keep your messages or your key. They stay on this phone, and nothing is sent if you do not share it.',
                    style: theme.textTheme.bodySmall,
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

// One step of the connection check: a state icon with its word, one plain sentence, and the technical detail on a tap.
class CheckRow extends StatelessWidget {
  const CheckRow({super.key, required this.check, this.action});
  final Check check;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final (icon, colour, word) = stateLook(check.state, theme.colorScheme);
    final quiet = check.state == CheckState.skipped || check.state == CheckState.waiting;
    // The title and the text under it are the name of the row for a screen reader, on the node that takes the
    // tap: one stop with the name, the state and "expand". Only the icon is left out: its word is in the text.
    return ExpansionTile(
      // A button for a screen reader: see the sign-in screen.
      internalAddSemanticForOnTap: true,
      leading: ExcludeSemantics(child: Icon(icon, color: colour)),
      title: Text(check.title),
      // A step that did not run has its reason as text on the screen; a screen reader gets the state word too.
      subtitle: Text(quiet ? check.text : '$word. ${check.text}', semanticsLabel: '$word. ${check.text}'),
      trailing: action,
      shape: const Border(),
      childrenPadding: const EdgeInsets.fromLTRB(72, 0, 16, 12),
      expandedAlignment: Alignment.centerLeft,
      children: [SelectableText(check.detail.isEmpty ? 'No more detail.' : check.detail, style: theme.textTheme.bodySmall)],
    );
  }
}

// One chat request in the list: the result as a word with an icon, the model, the time, and how long it took.
class RequestRow extends StatelessWidget {
  const RequestRow({super.key, required this.entry, required this.onTap});
  final Map<String, dynamic> entry;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final result = '${entry['result']}';
    final state = switch (result) {
      RequestResult.answered => CheckState.ok,
      RequestResult.slow => CheckState.warn,
      RequestResult.stopped => CheckState.skipped,
      _ => CheckState.fail,
    };
    final (icon, colour, _) = stateLook(state, theme.colorScheme);
    return ListTile(
      leading: Icon(icon, color: colour),
      title: Text('$result · ${seconds(entry['total_ms'] as num?)}'),
      subtitle: Text('${'${entry['time']}'.substring(5)} · ${modelName('${entry['model']}')}${entry['error'] == null ? '' : '\n${entry['error']}'}'),
      trailing: const Icon(Icons.chevron_right),
      onTap: onTap,
    );
  }
}
