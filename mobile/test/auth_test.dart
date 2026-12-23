import 'package:catai/auth.dart';
import 'package:catai/config.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('cleanKey removes the text that a copy adds', () {
    expect(cleanKey('  sk-abc123 \n'), 'sk-abc123');
    expect(cleanKey('“sk-abc”'), 'sk-abc');
    expect(cleanKey('export CATCHAT_API_KEY="sk-abc"'), 'sk-abc');
    expect(cleanKey('Bearer sk-abc'), 'sk-abc');
    expect(cleanKey('sk-​abc﻿'), 'sk-abc');
    expect(cleanKey('sk- a b c'), 'sk-abc');
    expect(cleanKey('   '), '');
  });

  test('pastedKey tests the key with CatChat', () async {
    final client = MockClient((req) async {
      expect(req.url.toString(), '$catchatApi/v1/models');
      return http.Response('{}', req.headers['Authorization'] == 'Bearer sk-good' ? 200 : 401);
    });
    expect((await pastedKey(client, ' "sk-good" ')).key, 'sk-good');
    expect(() => pastedKey(client, 'sk-bad'), throwsA(isA<SignInError>()));
    expect(() => pastedKey(client, '  '), throwsA(isA<SignInError>()));
  });

  test('a network failure gives the VPN message', () async {
    final client = MockClient((_) async => throw http.ClientException('no route'));
    expect(() => pastedKey(client, 'sk-x'), throwsA(isA<SignInError>().having((e) => e.message, 'message', contains('MSU VPN'))));
  });

  test('the credential survives encode and decode', () {
    final c = Credential(key: 'sk-a', expires: DateTime.utc(2027, 1, 2), user: 'jane');
    final d = Credential.decode(c.encode())!;
    expect([d.key, d.expires, d.user], ['sk-a', DateTime.utc(2027, 1, 2), 'jane']);
    expect(Credential.decode(null), isNull);
    expect(Credential.decode('not json'), isNull);
    expect(Credential(key: 'k', expires: DateTime.now().add(const Duration(days: 3))).expiresSoon, isTrue);
    expect(Credential(key: 'k', expires: DateTime.now().add(const Duration(days: 100))).expiresSoon, isFalse);
  });

  test('the end of a pasted key is a guess, and the app says so', () async {
    final c = await pastedKey(MockClient((req) async => http.Response('{}', req.url.path == '/v1/models' ? 200 : 404)), 'k');
    expect(c.expiryKnown, isFalse);
    expect(c.expires.difference(DateTime.now()).inDays, inInclusiveRange(44, 45));
    expect(c.expiry, startsWith('may expire in 4'));
    expect(Credential.decode(c.encode())!.expiryKnown, isFalse);
    expect(Credential(key: 'k', expires: DateTime.now().add(const Duration(hours: 5))).expiry, 'expires today');
    // Saved by an app before 2026-12-23, with 180 days.
    final old = Credential.decode('{"key":"k","expires":"2027-06-21T00:00:00.000Z","user":null}')!;
    expect(old.expires, DateTime.utc(2027, 6, 21).subtract(const Duration(days: 135)));
    expect(old.expiryKnown, isFalse);
  });

  test('expiresIn says today, tomorrow, or the number of days', () {
    Credential inHours(int hours) => Credential(
      key: 'k',
      expires: DateTime.now().add(Duration(hours: hours)),
    );
    expect(inHours(5).expiresIn, 'today');
    expect(inHours(-5).expiresIn, 'today');
    expect(inHours(30).expiresIn, 'tomorrow');
    expect(inHours(24 * 3 + 2).expiresIn, 'in 3 days');
  });

  test('owner is the NetID at the start of the key name', () {
    Credential named(String? user) => Credential(key: 'k', expires: DateTime.utc(2027), user: user);
    expect(named('n12a345_catai-mobile-2').owner, 'n12a345');
    expect(named('n12a345_catai-mobile').owner, 'n12a345');
    expect(named(null).owner, isNull);
    expect(named('').owner, isNull);
  });
}
