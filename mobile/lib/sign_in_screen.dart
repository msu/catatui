// The sign-in screen: MSU SSO in the system sign-in sheet, or a pasted key. See src/md/features/mobile.md.

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_web_auth_2/flutter_web_auth_2.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'auth.dart';
import 'feedback.dart';
import 'config.dart';
import 'settings_screen.dart';
import 'sign_in_keep_alive.dart';

const networkNote = 'The sign-in pages work only on the MSU network. If a page does not load, connect to the MSU VPN.';

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key, required this.app, this.renewing = false});
  final AppState app;
  // The student is signed in and gets a new key before the old key expires. The old key stays until the new one
  // is there, and the screen closes then.
  final bool renewing;
  static const renewNote = 'Sign in to get a new key. Your chats stay on this phone.';

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  bool _busy = false;
  String? _error;

  // Run one sign-in. Every error shows under the buttons: before, only a SignInError did, and any other error
  // (for example a reply that is not JSON) stopped the spinner with no message.
  Future<void> _run(Future<Credential?> Function() signIn) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final c = await signIn();
      if (c != null) {
        final done = await widget.app.signIn(c, confirmRemove: _confirmRemove);
        if (done && widget.renewing && mounted) Navigator.of(context).pop();
      }
    } on SignInError catch (e) {
      _error = e.message;
    } catch (e) {
      // The text of the error is for the developers, not for the student: only its kind goes to the problem log.
      widget.app.problems.noteError('The sign-in did not finish (${e.runtimeType}).', null);
      _error = 'The sign-in did not finish. Try again. If it fails again, use Report a Problem.';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // The app cannot tell if the chats on the phone are of this student.
  Future<bool> _confirmRemove(bool ownerKnown) async {
    if (!mounted) return false;
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Remove the saved chats?'),
        content: Text(
          'catai cannot tell if the chats on this phone are yours. To keep them private, this sign-in removes the saved chats and reports. '
          'You cannot undo this.${ownerKnown ? '\n\nIf they are yours, tap Cancel and sign in with your MSU account to keep them.' : ''}',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Remove and Sign In')),
        ],
      ),
    );
    return yes ?? false;
  }

  // The system sheet is Safari (or Chrome), so Paste, password AutoFill and the MSU MFA prompts work as in the
  // browser. iOS: preferEphemeral keeps no cookies, so a different student can sign in on the same phone, and iOS
  // does not ask "catai wants to use ... to sign in". Android: the private Chrome tab lost the catchat-access
  // cookie during the Microsoft and Duo steps ("Invalid state parameter", or the Key Manager page instead of
  // "Create key"), so Android uses a normal tab.
  Future<Credential?> _sso() async {
    final problem = await signInPageProblem(widget.app.client);
    if (problem != null) throw SignInError('$problem $networkNote');
    final request = SsoRequest();
    final forwarder = await LoopbackForwarder.start();
    // The student may leave the app during the sign-in (the Authenticator app, a password app).
    final lifecycle = AppLifecycleListener(onResume: () => forwarder.ensureListening());
    final String result;
    try {
      await signInKeepAlive(true);
      result = await FlutterWebAuth2.authenticate(
        url: request.url.toString(),
        callbackUrlScheme: appCallbackScheme,
        options: FlutterWebAuth2Options(preferEphemeral: defaultTargetPlatform != TargetPlatform.android),
      );
    } on PlatformException catch (e) {
      if (e.code == 'CANCELED') return null;
      throw SignInError('The sign-in page did not open (${e.message ?? e.code}). Try again.');
    } finally {
      lifecycle.dispose();
      await forwarder.close();
      await signInKeepAlive(false);
    }
    return request.exchange(widget.app.client, request.codeFrom(Uri.parse(result)));
  }

  Future<Credential?> _paste() async {
    final raw = await showDialog<String>(context: context, builder: (_) => const PasteKeyDialog());
    if (raw == null) return null;
    return pastedKey(widget.app.client, raw);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final note = widget.renewing ? SignInScreen.renewNote : widget.app.notice;
    return Scaffold(
      appBar: widget.renewing ? AppBar(title: const Text('New key')) : null,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Image.asset('assets/logo.png', height: 120, semanticLabel: 'catai logo'),
                  const SizedBox(height: 16),
                  Text('catai', textAlign: TextAlign.center, style: theme.textTheme.headlineMedium),
                  const SizedBox(height: 4),
                  Text('CatChat for Montana State University', textAlign: TextAlign.center, style: theme.textTheme.bodyMedium),
                  const SizedBox(height: 32),
                  if (note != null) ...[Text(note, textAlign: TextAlign.center, style: theme.textTheme.bodyLarge), const SizedBox(height: 16)],
                  // What the app is, and what the tap does: the page of MSU with "Create key" came with no warning.
                  if (!widget.renewing) ...[Text(signInIntro, textAlign: TextAlign.center, style: theme.textTheme.bodyMedium), const SizedBox(height: 16)],
                  FilledButton(
                    onPressed: _busy ? null : () => _run(_sso),
                    child: const Padding(padding: EdgeInsets.all(12), child: Text('Sign in with your MSU account')),
                  ),
                  const SizedBox(height: 12),
                  OutlinedButton(
                    onPressed: _busy ? null : () => _run(_paste),
                    child: const Padding(padding: EdgeInsets.all(12), child: Text('Paste a key')),
                  ),
                  const SizedBox(height: 24),
                  if (_busy) const Center(child: CircularProgressIndicator(semanticsLabel: 'Signing in')),
                  if (_error != null)
                    // A live region: a screen reader says the error when it comes.
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        _error!,
                        textAlign: TextAlign.center,
                        style: TextStyle(color: theme.colorScheme.error),
                      ),
                    ),
                  const SizedBox(height: 16),
                  Text(networkNote, textAlign: TextAlign.center, style: theme.textTheme.bodySmall),
                  const SizedBox(height: 8),
                  // The reasons that reviews and the IT help pages of universities name most for a sign-in page
                  // that stays empty or goes in a circle.
                  // internalAddSemanticForOnTap: the row is a button for a screen reader. Without it VoiceOver read it as
                  // text, and a student who cannot see the arrow did not know that it opens. Flutter plans this default.
                  const ExpansionTile(
                    internalAddSemanticForOnTap: true,
                    title: Text('The sign-in page does not load?'),
                    tilePadding: EdgeInsets.zero,
                    childrenPadding: EdgeInsets.only(bottom: 8),
                    expandedCrossAxisAlignment: CrossAxisAlignment.start,
                    children: [Text(signInHelp)],
                  ),
                  // The checks say if the phone reaches CatChat at all, before the student tries again.
                  if (!widget.renewing)
                    Center(
                      child: TextButton.icon(
                        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DiagnosticsScreen(app: widget.app))),
                        icon: const Icon(Icons.network_check),
                        label: const Text('Check the Connection'),
                      ),
                    ),
                  // A sign-in that does not work is the first problem a student can have.
                  Center(
                    child: TextButton.icon(
                      onPressed: () {
                        if (_error != null) widget.app.problems.noteError(_error!, null);
                        showReportProblem(context, widget.app);
                      },
                      icon: const Icon(Icons.flag_outlined),
                      label: const Text('Report a Problem'),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class PasteKeyDialog extends StatefulWidget {
  const PasteKeyDialog({super.key});

  @override
  State<PasteKeyDialog> createState() => _PasteKeyDialogState();
}

class _PasteKeyDialogState extends State<PasteKeyDialog> {
  final _key = TextEditingController();

  @override
  void dispose() {
    _key.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Paste a key'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              '1. Open catchat access.\n'
              '2. Tap "API Keys" and then "+ Free Key".\n'
              '3. Give the key a unique name and select "Student" as your Team.\n'
              '4. Tap "Create Key", copy the key, and paste it here.',
            ),
            TextButton(
              onPressed: () => launchUrl(Uri.parse(catchatAccess), mode: LaunchMode.externalApplication),
              child: const Text('Open catchat access'),
            ),
            TextField(
              controller: _key,
              autocorrect: false,
              enableSuggestions: false,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Key', border: OutlineInputBorder()),
              onSubmitted: (v) => Navigator.of(context).pop(v),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.of(context).pop(_key.text), child: const Text('Sign In')),
      ],
    );
  }
}
