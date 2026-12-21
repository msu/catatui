// A link in an answer. The words of a link can name one site while its address is another one, so the app shows the
// real address and asks before it opens the browser.

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

// Opens an address outside the app. The tests set it.
@visibleForTesting
Future<bool> Function(Uri uri) openOutside = (uri) => launchUrl(uri, mode: LaunchMode.externalApplication);

// "example.com/page" with no scheme is a web address. Null: the app does not open this address.
Uri? answerUri(String? href) {
  if (href == null) return null;
  final uri = Uri.tryParse(RegExp(r'^[\w-]+(\.[\w-]+)+(/|$)').hasMatch(href) ? 'https://$href' : href);
  if (uri == null) return null;
  if (uri.scheme == 'mailto') return uri;
  return (uri.scheme == 'https' || uri.scheme == 'http') && uri.host.isNotEmpty ? uri : null;
}

// True when the words of the link are the address itself, so the student saw where it goes. Not for an address with
// a name before the host ("https://montana.edu@example.com") or with letters that look like others.
bool showsAddress(String label, Uri uri) {
  if (uri.userInfo.isNotEmpty || RegExp(r'[^\x21-\x7E]').hasMatch(label)) return false;
  // "https://montana.edu" on a link to "http://montana.edu": the student sees a safe address that it is not.
  final scheme = RegExp(r'^([a-z]+):', caseSensitive: false).firstMatch(label)?[1]?.toLowerCase();
  if (scheme != null && scheme != uri.scheme) return false;
  String bare(String s) => s.replaceFirst(RegExp(r'^(https?://|mailto:)', caseSensitive: false), '').replaceFirst(RegExp(r'/$'), '');
  return label.isNotEmpty && bare(label).toLowerCase() == bare(uri.toString()).toLowerCase();
}

Future<void> openAnswerLink(BuildContext context, Uri uri, {String label = ''}) async {
  if (!showsAddress(label, uri)) {
    final mail = uri.scheme == 'mailto';
    final open = await showDialog<bool>(
      context: context,
      builder: (context) {
        final theme = Theme.of(context);
        return AlertDialog(
          title: Text(mail ? 'Write an email?' : 'Open this link?'),
          scrollable: true,
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(mail ? 'This link writes an email to:' : 'This link goes to:'),
              const SizedBox(height: 8),
              Text(mail ? uri.path : uri.host, style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold)),
              const SizedBox(height: 8),
              Text(uri.toString(), maxLines: 8, overflow: TextOverflow.ellipsis, style: theme.textTheme.bodySmall),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Open')),
          ],
        );
      },
    );
    if (open != true) return;
  }
  await openOutside(uri);
}
