// The saved CatChat sign-in, and the sign-in with a pasted key. The MSU sign-in is in device_link.dart.
// See src/md/features/mobile.md.

import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;

import 'config.dart';

class Credential {
  Credential({required this.key, required this.expires, this.user, this.netId, this.expiryKnown = true});

  final String key;
  final DateTime expires;
  // False: CatChat did not say the end of the key (a pasted key), and [expires] is a guess from [keyLifetime].
  final bool expiryKnown;
  final String? user;
  // The NetID from CatChat (keyOwner), for a pasted key. MindRouter does not say it (2026-12-23).
  final String? netId;

  bool get expiresSoon => expires.difference(DateTime.now()) <= expiryWarning;
  int get daysLeft => max(0, expires.difference(DateTime.now()).inDays);

  // "today", "tomorrow", "in 3 days".
  String get expiresIn => switch (daysLeft) {
    0 => 'today',
    1 => 'tomorrow',
    final days => 'in $days days',
  };

  // For a sentence about the key: "expires in 3 days", or "may expire in 3 days" when the end is a guess.
  String get expiry => '${expiryKnown ? 'expires' : 'may expire'} $expiresIn';

  // The NetID of the student: the start of the key name ("n12a345_catai-mobile-2"). Null: not known (a pasted key
  // when CatChat did not say whose key it is).
  String? get owner {
    final id = netId?.trim().toLowerCase();
    if (id != null && id.isNotEmpty) return id;
    // The part before "_catai-mobile". A NetID can have a "_" in it, and upper and lower case are the same student.
    final alias = user;
    if (alias == null) return null;
    final at = alias.toLowerCase().indexOf('_catai-mobile');
    final name = (at >= 0 ? alias.substring(0, at) : alias.split('_').first).toLowerCase();
    return name.isEmpty ? null : name;
  }

  String encode() =>
      jsonEncode({'key': key, 'expires': expires.toIso8601String(), 'user': user, 'expiryKnown': expiryKnown, if (netId != null) 'netId': netId});

  static Credential? decode(String? text) {
    if (text == null || text.isEmpty) return null;
    try {
      final j = jsonDecode(text) as Map<String, dynamic>;
      final known = j['expiryKnown'] as bool?;
      var expires = DateTime.parse(j['expires'] as String);
      // Saved before 2026-12-23: a pasted key got 180 days, the life of a key on the server before MindRouter.
      if (known == null && j['user'] == null) expires = expires.subtract(const Duration(days: 180) - keyLifetime);
      return Credential(
        key: j['key'] as String,
        expires: expires,
        user: j['user'] as String?,
        netId: j['netId'] as String?,
        expiryKnown: known ?? j['user'] != null,
      );
    } catch (_) {
      return null;
    }
  }
}

// A sign-in problem. The message is for the student.
class SignInError implements Exception {
  SignInError(this.message);
  final String message;
  @override
  String toString() => message;
}

// No exception text: it has the server address and system error numbers, which do not help the student.
SignInError noConnection(Object e) =>
    SignInError('Cannot connect to CatChat. Check your network connection, then try again. If the problem continues, connect to the MSU VPN.');

// Text copied from a PDF or a web page often has smart quotes, spaces, or zero-width characters.
String cleanKey(String raw) => raw
    .replaceAll(RegExp('[​-‍⁠﻿]'), '')
    .replaceFirst(RegExp(r'^\s*(export\s+)?[A-Z_]*API_KEY\s*=\s*', caseSensitive: false), '')
    .replaceFirst(RegExp(r'^\s*bearer\s+', caseSensitive: false), '')
    .replaceAll(RegExp('["\'`‘-‟«»]'), '')
    .replaceAll(RegExp(r'\s+'), '');

Future<bool> keyWorks(http.Client client, String key) async {
  try {
    final res = await client.get(Uri.parse('$catchatApi/v1/models'), headers: {'Authorization': 'Bearer $key'}).timeout(const Duration(seconds: 15));
    return res.statusCode == 200;
  } catch (e) {
    throw noConnection(e);
  }
}

// Clean a pasted key, test it with CatChat, and return the credential.
Future<Credential> pastedKey(http.Client client, String raw) async {
  final key = cleanKey(raw);
  if (key.isEmpty) throw SignInError('The key is empty. Copy your key from the CatChat key page, then paste it again.');
  if (!await keyWorks(client, key)) {
    throw SignInError('CatChat did not accept the key. Make a new key on the CatChat key page, then try again.');
  }
  final owner = await keyOwner(client, key);
  return Credential(key: key, expires: DateTime.now().add(keyLifetime), expiryKnown: false, user: owner?.name, netId: owner?.netId);
}

// Whose key this is: CatChat names a key "<NetID>_<name>", and gives the NetID as the user id. Null when CatChat
// does not say, or when the two do not agree: a wrong owner can show the chats of one student to another.
Future<({String netId, String name})?> keyOwner(http.Client client, String key) async {
  try {
    final res = await client.get(Uri.parse('$catchatApi/key/info'), headers: {'Authorization': 'Bearer $key'}).timeout(const Duration(seconds: 10));
    if (res.statusCode != 200) return null;
    final info = (jsonDecode(res.body) as Map<String, dynamic>)['info'] as Map<String, dynamic>;
    final alias = (info['key_alias'] as String? ?? '').trim();
    final id = (info['user_id'] as String? ?? '').trim();
    if (id.isEmpty || !alias.toLowerCase().startsWith('${id.toLowerCase()}_')) return null;
    return (netId: id.toLowerCase(), name: alias);
  } catch (_) {
    return null;
  }
}
