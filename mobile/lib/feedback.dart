// Report a Problem: the student writes what went wrong, and the app adds its own details (version, phone, model,
// recent errors). The report is saved on the phone, and the student copies it or sends it by email.
// The app has no server of its own, so nothing is sent without the student. See src/md/features/mobile.md.

import 'dart:convert';
import 'dart:io';

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
import 'package:flutter/foundation.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'config.dart';
import 'diagnostics.dart';

// The recent errors of the app and the saved reports. With no file (the tests), all of it is in memory.
class ProblemLog {
  ProblemLog([this.file]);
  final File? file;

  static const maxErrors = 20;
  static const maxReports = 50;

  // The newest is last. Each one: time, text, model.
  final errors = <Map<String, String>>[];
  // The newest is last. Each one: time, text.
  var reports = <Map<String, String>>[];

  void noteError(String text, String? model, [DateTime? now]) {
    // The same error two times in a row (a rebuild, a second try) is one line.
    if (errors.isNotEmpty && errors.last['text'] == text) return;
    errors.add({'time': stamp(now ?? DateTime.now()), 'text': text, 'model': model ?? 'no model'});
    if (errors.length > maxErrors) errors.removeRange(0, errors.length - maxErrors);
  }

  Future<void> load() async {
    final f = file;
    if (f == null || !await f.exists()) return;
    try {
      final j = jsonDecode(await f.readAsString()) as List<dynamic>;
      reports = [for (final r in j) (r as Map<String, dynamic>).map((k, v) => MapEntry(k, '$v'))];
    } catch (_) {
      // A file that cannot be read: start again.
    }
  }

  Future<void> add(String text, [DateTime? now]) async {
    reports.add({'time': stamp(now ?? DateTime.now()), 'text': text});
    if (reports.length > maxReports) reports.removeRange(0, reports.length - maxReports);
    try {
      await file?.parent.create(recursive: true);
      await file?.writeAsString(jsonEncode(reports));
    } catch (_) {
      // A full disk must not stop the report: the student still has Copy and Email.
    }
  }

  Future<void> clear() async {
    reports = [];
    errors.clear();
    try {
      final f = file;
      if (f != null && await f.exists()) await f.delete();
    } catch (_) {}
  }

  // All saved reports as one text, the newest first.
  String all() => reports.reversed.map((r) => r['text']).join('\n\n----------\n\n');
}

// "2026-12-02 17:45", in the time of the phone.
String stamp(DateTime t) => t.toIso8601String().substring(0, 16).replaceFirst('T', ' ');

// The text of a report. It has no key and no name of the student.
String problemReport({required AppState app, required String note, required String phone, bool withChat = false, DateTime? now}) {
  final time = now ?? DateTime.now();
  final key = app.credential;
  final lines = [
    'catai problem report',
    'Time: ${stamp(time)}',
    'App: $appVersion',
    'Phone: $phone',
    'Model: ${app.model ?? 'no model'} (${app.models.length} in the list)',
    'Signed in: ${key == null ? 'no' : 'yes, the key expires ${key.expiresIn}'}',
    'Chats on the phone: ${app.chats.length}',
    'Error on the screen: ${app.error ?? 'none'}',
    '',
    'What went wrong:',
    note.trim().isEmpty ? '(no text)' : note.trim(),
    '',
    'Recent errors:',
    if (app.problems.errors.isEmpty) 'none',
    for (final e in app.problems.errors.reversed) '${e['time']} [${e['model']}] ${e['text']}',
    '',
    'Recent chats (times only, newest first):',
    if (app.requests.entries.isEmpty) 'none',
    for (final e in app.requests.entries.reversed.take(10)) requestLine(e),
    // After a key stopped, the open chat is still there for the next sign-in of the same student. The person at the
    // sign-in screen can be another one.
    if (withChat && key != null) ...['', 'The chat:', app.chat.toMarkdown()],
  ];
  return lines.join('\n');
}

// The phone type and system version, for the report.
String phoneDetails() {
  var system = '';
  try {
    system = ' ${Platform.operatingSystemVersion}';
  } catch (_) {}
  return '${defaultTargetPlatform.name}$system';
}

Uri reportEmail(String report) => Uri.parse('mailto:$feedbackEmail?subject=${Uri.encodeComponent('catai problem report')}&body=${Uri.encodeComponent(report)}');

// answer: the report is about an answer of CatChat (wrong, harmful or offensive). The note starts with that, and
// the chat goes with the report, when the student does not turn that off. Google Play asks for a way to report
// the output of an AI in the app.
const reportAnswerNote = 'This answer of CatChat is wrong, harmful or offensive: ';

Future<void> showReportProblem(BuildContext context, AppState app, {String? answer}) => showDialog<void>(
  context: context,
  builder: (_) => ReportProblemDialog(app: app, answer: answer),
);

class ReportProblemDialog extends StatefulWidget {
  const ReportProblemDialog({super.key, required this.app, this.openEmail, this.answer});
  final AppState app;
  // The text of the answer that the report is about. The note names its start, so the reader knows which one.
  final String? answer;
  // Opens the mail app with the report; false: the phone has no mail app. The tests set it.
  final Future<bool> Function(Uri mail)? openEmail;

  @override
  State<ReportProblemDialog> createState() => _ReportProblemDialogState();
}

class _ReportProblemDialogState extends State<ReportProblemDialog> {
  late final _note = TextEditingController(text: widget.answer == null ? '' : '$reportAnswerNote"${_start(widget.answer!)}" ');
  late bool _withChat = widget.answer != null;

  static String _start(String answer) {
    final line = answer.trim().replaceAll(RegExp(r'\s+'), ' ');
    return line.length > 80 ? '${line.substring(0, 80)}...' : line;
  }

  bool _busy = false;

  AppState get app => widget.app;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  String get _report => problemReport(app: app, note: _note.text, phone: phoneDetails(), withChat: _withChat);

  void _say(ScaffoldMessengerState messenger, String text) => messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text), duration: const Duration(seconds: 3)));

  // Every report is saved on the phone first: a report that the student does not send is not lost.
  Future<void> _finish({required bool email}) async {
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    final report = _report;
    setState(() => _busy = true);
    await app.problems.add(report);
    var opened = false;
    if (email) {
      try {
        opened = await (widget.openEmail ?? launchUrl)(reportEmail(report));
      } catch (_) {
        opened = false;
      }
    }
    if (!opened) await Clipboard.setData(ClipboardData(text: report));
    // The dialog can be closed already (a tap outside it): then there is nothing to close.
    if (mounted) navigator.pop();
    _say(
      messenger,
      opened
          ? 'The report is saved. Send the email to complete it.'
          : email
          ? 'This phone has no mail app. The report is saved and copied.'
          : 'The report is saved and copied.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // Not signed in: the person can be another student, so no chat and no saved reports (they can have chat text).
    final signedIn = app.credential != null;
    final saved = signedIn ? app.problems.reports.length : 0;
    return AlertDialog(
      title: const Text('Report a Problem'),
      scrollable: true,
      content: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          TextField(
            controller: _note,
            autofocus: true,
            minLines: 2,
            maxLines: 6,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(labelText: 'What went wrong?', border: OutlineInputBorder()),
          ),
          if (signedIn && app.chat.messages.isNotEmpty)
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Include this chat'),
              value: _withChat,
              onChanged: _busy ? null : (on) => setState(() => _withChat = on),
            ),
          const SizedBox(height: 8),
          Text(
            'The report has the app version, the phone type, the model, and the recent error messages. '
            'It does not have your key or your name.${_withChat ? ' It has the text of this chat.' : ''}',
            style: theme.textTheme.bodySmall,
          ),
          if (saved > 0)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: () {
                  final messenger = ScaffoldMessenger.of(context);
                  Clipboard.setData(ClipboardData(text: app.problems.all()));
                  Navigator.of(context).pop();
                  _say(messenger, 'Copied $saved saved ${saved == 1 ? 'report' : 'reports'}.');
                },
                child: Text('Copy the $saved saved ${saved == 1 ? 'report' : 'reports'}'),
              ),
            ),
        ],
      ),
      actions: [
        TextButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: const Text('Cancel')),
        TextButton(onPressed: _busy ? null : () => _finish(email: false), child: const Text('Copy')),
        FilledButton(onPressed: _busy ? null : () => _finish(email: true), child: const Text('Email')),
      ],
    );
  }
}
