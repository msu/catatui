import 'dart:convert';

import 'package:catai/auth.dart';
import 'package:catai/config.dart';
import 'package:catai/device_link.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const base = '$catchatApi/api/v1/device-link';
const link = {'approval_url': '$catchatApi/device-link/tok', 'approval_token': 'tok/1', 'device_code': 'secret-code', 'expires_at': '2099-01-01T00:00:00'};

http.Response reply(Object body, [int status = 200]) => http.Response(jsonEncode(body), status);

// A MindRouter that gives [states] one after the other; the last one stays. A null is a lost connection.
class FakeServer {
  FakeServer({this.states = const ['approved'], List<http.Response?>? claims, this.request})
    : claims =
          claims ??
          [
            reply({'apikey': 'mr-key', 'expires_at': '2027-02-01T00:00:00'}),
          ];
  final List<Object?> states;
  final List<http.Response?> claims;
  final http.Response? request;
  final sent = <String>[];
  final bodies = <Map<String, dynamic>>[];
  int asked = 0;
  int claimed = 0;

  late final client = MockClient((req) async {
    final path = req.url.toString().substring(base.length);
    sent.add('${req.method} $path');
    if (req.method == 'POST') bodies.add(jsonDecode(req.body) as Map<String, dynamic>);
    if (path == '/request') return request ?? reply(link);
    if (path == '/tok%2F1/claim') return claims[claimed++ < claims.length ? claimed - 1 : claims.length - 1] ?? (throw http.ClientException('lost'));
    final state = states[asked < states.length ? asked : states.length - 1];
    asked++;
    if (state == null) throw http.ClientException('lost');
    return state is int ? http.Response('{}', state) : reply({'status': state});
  });
}

Matcher problem(String text) => throwsA(isA<SignInError>().having((e) => e.message, 'message', contains(text)));

void main() {
  setUp(() => DeviceLink.poll = const Duration(milliseconds: 2));
  tearDown(() {
    DeviceLink.poll = const Duration(seconds: 3);
    debugDefaultTargetPlatformOverride = null;
  });

  test('the student approves: the app claims the key one time', () async {
    final server = FakeServer(states: ['pending', 'pending', 'approved']);
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    final l = await DeviceLink.request(server.client);
    expect(l.url.toString(), link['approval_url']);
    final c = (await l.key())!;
    expect(c.key, 'mr-key');
    // No time zone in the date: UTC.
    expect(c.expires.toUtc(), DateTime.utc(2027, 2, 1));
    expect(c.owner, isNull);
    expect(server.bodies.first, {'device_name': 'catai on iPhone', 'platform': 'ios', 'client_version': appVersion, 'app_slug': 'catchat-mobile'});
    expect(server.bodies.last, {'device_code': 'secret-code'});
    expect(server.sent, ['POST /request', 'GET /tok%2F1/status', 'GET /tok%2F1/status', 'GET /tok%2F1/status', 'POST /tok%2F1/claim']);
  });

  test('the device code goes only to the claim, never into an address', () async {
    final server = FakeServer();
    await (await DeviceLink.request(server.client)).key();
    expect(server.sent.join(), isNot(contains('secret-code')));
  });

  test('a key with no end date has the default of MindRouter', () async {
    final server = FakeServer(
      claims: [
        reply({'api_key': 'k'}),
      ],
    );
    final c = (await (await DeviceLink.request(server.client)).key())!;
    expect(c.expires.difference(DateTime.now()).inDays, inInclusiveRange(44, 45));
  });

  test('the page closes with no approval: a cancel, with no claim', () async {
    final server = FakeServer(states: ['pending']);
    final l = await DeviceLink.request(server.client);
    final key = l.key();
    await Future<void>.delayed(const Duration(milliseconds: 15));
    l.pageClosed();
    expect(await key, isNull);
    expect(server.claimed, 0);
  });

  test('the page closes right after the approval: the app asks again at once and gets the key', () async {
    DeviceLink.poll = const Duration(minutes: 5);
    final server = FakeServer(states: ['approved']);
    final l = await DeviceLink.request(server.client);
    final key = l.key();
    l.pageClosed();
    expect((await key.timeout(const Duration(seconds: 2)))!.key, 'mr-key');
  });

  test('a lost connection, a busy server and a server problem do not stop the sign-in', () async {
    final lost = List<Object?>.filled(6, null);
    final server = FakeServer(
      states: [...lost, 503, 429, 'pending', 'approved'],
      claims: [
        null,
        http.Response('', 502),
        reply({'apikey': 'late'}),
      ],
    );
    expect((await (await DeviceLink.request(server.client)).key())!.key, 'late');
  });

  test('the page closes and there is no connection: an error after some tries, not an endless wait', () async {
    final server = FakeServer(states: [null]);
    final l = await DeviceLink.request(server.client);
    l.pageClosed();
    await expectLater(l.key(), problem('Cannot connect to CatChat'));
    expect(server.asked, 5);
  });

  test('denied, expired, unknown and refused replies give an error', () async {
    for (final (state, text) in <(Object, String)>[('denied', 'denied'), ('expired', 'expired'), ('new-state', 'does not know'), (404, 'HTTP 404')]) {
      await expectLater((await DeviceLink.request(FakeServer(states: [state]).client)).key(), problem(text));
    }
    final refused = FakeServer(
      claims: [
        reply({'detail': 'server words'}, 410),
      ],
    );
    await expectLater(
      (await DeviceLink.request(refused.client)).key(),
      throwsA(isA<SignInError>().having((e) => e.message, 'message', allOf(contains('HTTP 410'), isNot(contains('server words'))))),
    );
    expect(refused.claimed, 1);
  });

  test('a link that expired stops the wait', () async {
    final server = FakeServer(states: ['pending'], request: reply({...link, 'expires_at': '2020-01-01T00:00:00Z'}));
    await expectLater((await DeviceLink.request(server.client)).key(), problem('expired'));
  });

  test('a page that did not open gives its error', () async {
    final l = await DeviceLink.request(FakeServer(states: ['pending']).client);
    l.pageClosed(SignInError('did not open'));
    await expectLater(l.key(), problem('did not open'));
  });

  test('the request: not allowed, too many, a server problem, no connection', () async {
    for (final (status, text) in [(403, 'Paste a key'), (429, 'Wait one minute'), (500, 'HTTP 500')]) {
      await expectLater(DeviceLink.request(FakeServer(request: reply({'detail': 'x'}, status)).client), problem(text));
    }
    await expectLater(DeviceLink.request(FakeServer(request: http.Response('<html>', 200)).client), problem('cannot read'));
    await expectLater(DeviceLink.request(MockClient((_) async => throw http.ClientException('no'))), problem('MSU VPN'));
  });

  test('only an https page of MSU opens: the student types the password there', () async {
    for (final url in [
      'http://catchat-api.msu.montana.edu/x',
      'https://example.com/x',
      'https://montana.edu.example.com/x',
      'https://notmontana.edu/x',
      'https://montana.edu@example.com/x',
      'javascript:alert(1)',
      '',
    ]) {
      await expectLater(DeviceLink.request(FakeServer(request: reply({...link, 'approval_url': url})).client), problem('cannot use'), reason: url);
    }
  });
}
