// The MSU sign-in: the MindRouter device link. The app gets a key after the student approves it on the page of CatChat.
// 1. POST /request gives approval_url, approval_token, and device_code. Only the app knows the device_code.
// 2. The student opens approval_url, signs in with the MSU account, and taps Approve.
// 3. The app asks GET /{approval_token}/status until it is not "pending".
// 4. POST /{approval_token}/claim with the device_code gives the key, one time only, in the 15 minutes after the approval.
// This is a copy of src/catchat/device-link.ts on master. Never log the approval token, the device code, or the key.
// See src/md/features/mobile.md.

import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'auth.dart';
import 'config.dart';

const _again = 'Try again.';

class DeviceLink {
  DeviceLink._(this._client, this.url, this._token, this._deviceCode, this._end);

  // The time between two status requests. MindRouter refuses more than 10 link requests in a minute (429).
  @visibleForTesting
  static Duration poll = const Duration(seconds: 3);
  // Without a connection each wait is longer, up to this. Not longer: the phone is offline while the student is in the
  // Duo app, and the sign-in must go on soon after.
  static const _longestWait = Duration(seconds: 12);
  static const _tries = 5;

  final http.Client _client;
  // The page that the student approves.
  final Uri url;
  final String _token;
  final String _deviceCode;
  final DateTime _end;
  final _pageClosed = Completer<void>();
  Object? _pageError;

  static final _base = '$catchatApi/api/v1/device-link';

  static Future<DeviceLink> request(http.Client client) async {
    final http.Response res;
    try {
      res = await _post(client, '$_base/request', {
        // The page and the key list of the student show this name.
        'device_name': defaultTargetPlatform == TargetPlatform.android ? 'catai on Android' : 'catai on iPhone',
        'platform': defaultTargetPlatform == TargetPlatform.android ? 'android' : 'ios',
        'client_version': appVersion,
        'app_slug': deviceLinkApp,
      });
    } catch (e) {
      throw noConnection(e);
    }
    switch (res.statusCode) {
      case 429:
        throw SignInError('CatChat got too many sign-in requests. Wait one minute, then try again.');
      case 403:
        throw SignInError('CatChat does not allow the MSU sign-in from this app yet. Tap "Paste a key" to sign in with a key.');
      case < 200 || >= 300:
        throw SignInError('CatChat could not start the sign-in (HTTP ${res.statusCode}). Try again later, or tap "Paste a key".');
    }
    final j = _json(res);
    final url = Uri.tryParse(_text(j['approval_url']));
    final token = _text(j['approval_token']);
    final code = _text(j['device_code']);
    // The student types the MSU password on this page: only a page of MSU.
    final msu = url != null && url.scheme == 'https' && url.userInfo.isEmpty && (url.host == 'montana.edu' || url.host.endsWith('.montana.edu'));
    if (!msu || token.isEmpty || code.isEmpty) {
      throw SignInError('CatChat sent a sign-in reply that this app cannot use. Tap "Paste a key" to sign in with a key.');
    }
    return DeviceLink._(client, url, Uri.encodeComponent(token), code, _date(j['expires_at']) ?? DateTime.now().add(const Duration(hours: 1)));
  }

  // The student closed the page, or it did not open ([error]). The app then asks one more time: the student closes
  // the page after "Approve".
  void pageClosed([Object? error]) {
    _pageError ??= error;
    if (!_pageClosed.isCompleted) _pageClosed.complete();
  }

  // The key, after the approval. Null: the student closed the page with no approval.
  Future<Credential?> key() async {
    var wait = poll;
    var failures = 0;
    for (;;) {
      if (!_pageClosed.isCompleted || failures > 0) await _sleep(wait, wake: !_pageClosed.isCompleted);
      if (_pageError != null) throw _pageError!;
      if (DateTime.now().isAfter(_end)) throw SignInError('The sign-in page expired. $_again');
      // Read before the request: an approval can come between the request and the close.
      final closed = _pageClosed.isCompleted;
      final res = await _try(() => _client.get(Uri.parse('$_base/$_token/status')).timeout(const Duration(seconds: 15)));
      if (res == null) {
        // With the page open there is no limit: iOS stops the network of the app while the student is in the Duo app.
        failures = closed ? failures + 1 : 0;
        if (failures >= _tries) throw noConnection('status');
        wait = _longer(wait);
        continue;
      }
      wait = poll;
      failures = 0;
      if (res.statusCode != 200) throw SignInError('CatChat could not check the sign-in (HTTP ${res.statusCode}). $_again');
      switch (_json(res)['status']) {
        case 'approved':
          return _claim();
        case 'pending':
          if (closed) return null;
        case 'denied':
          throw SignInError('The sign-in was denied on the page. $_again');
        case 'expired':
          throw SignInError('The sign-in page expired. $_again');
        default:
          throw SignInError('CatChat sent a sign-in reply that this app does not know. $_again');
      }
    }
  }

  Future<Credential> _claim() async {
    var wait = poll;
    for (var i = 1; ; i++) {
      final res = await _try(() => _post(_client, '$_base/$_token/claim', {'device_code': _deviceCode}));
      if (res != null && res.statusCode == 200) {
        final j = _json(res);
        final key = _text(j['apikey'] ?? j['api_key']);
        if (key.isEmpty) throw SignInError('CatChat approved the sign-in but sent no key. $_again');
        final end = _date(j['expires_at']);
        return Credential(key: key, expires: end ?? DateTime.now().add(keyLifetime), expiryKnown: end != null);
      }
      // The text of the server is not for the screen or for a report.
      if (res != null) throw SignInError('CatChat did not give a key (HTTP ${res.statusCode}). $_again');
      if (i >= _tries) throw noConnection('claim');
      await _sleep(wait, wake: false);
      wait = _longer(wait);
    }
  }

  // Null: no connection, too many requests, or a problem of the server. The caller tries again.
  static Future<http.Response?> _try(Future<http.Response> Function() send) async {
    try {
      final res = await send();
      return res.statusCode >= 500 || res.statusCode == 429 ? null : res;
    } catch (_) {
      return null;
    }
  }

  static Future<http.Response> _post(http.Client client, String url, Map<String, String> body) =>
      client.post(Uri.parse(url), headers: {'Content-Type': 'application/json'}, body: jsonEncode(body)).timeout(const Duration(seconds: 15));

  static Duration _longer(Duration wait) => Duration(milliseconds: min(wait.inMilliseconds * 2, _longestWait.inMilliseconds));

  // With [wake] the wait ends when the student closes the page.
  Future<void> _sleep(Duration wait, {required bool wake}) async {
    final done = Completer<void>();
    final timer = Timer(wait, () {
      if (!done.isCompleted) done.complete();
    });
    if (wake) {
      unawaited(
        _pageClosed.future.then((_) {
          if (!done.isCompleted) done.complete();
        }),
      );
    }
    await done.future;
    timer.cancel();
  }

  static Map<String, dynamic> _json(http.Response res) {
    try {
      return jsonDecode(res.body) as Map<String, dynamic>;
    } catch (_) {
      throw SignInError('CatChat sent a sign-in reply that this app cannot read. $_again');
    }
  }

  static String _text(Object? value) => value is String ? value.trim() : '';

  // A date from the server. A date with no time zone is UTC.
  static DateTime? _date(Object? value) {
    if (value is! String) return null;
    final zone = RegExp(r'(?:Z|[+-]\d{2}:?\d{2})$', caseSensitive: false).hasMatch(value);
    return DateTime.tryParse(zone ? value : '${value}Z')?.toLocal();
  }
}
