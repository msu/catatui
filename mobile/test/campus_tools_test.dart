// The campus mock tools (dining, hours, buses, tutoring, help) and the student-services ones (work due, deadlines,
// bill, registration, scholarship), and the Today card that reads the same data.

import 'dart:convert';
import 'dart:io';

import 'package:catai/demo_tools.dart';
import 'package:catai/today_card.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> data(ToolResult r) {
  expect(r.text, startsWith('${DemoTools.mockNote}\n'));
  return jsonDecode(r.text.substring(DemoTools.mockNote.length)) as Map<String, dynamic>;
}

Map<String, dynamic> load(String name) => jsonDecode(File('assets/demo/$name.json').readAsStringSync()) as Map<String, dynamic>;

void main() {
  final tools = DemoTools((path) => File(path).readAsString());

  test('the two new files start with the mock note and have the mock day', () {
    for (final name in ['campus', 'services']) {
      final file = load(name);
      expect(file['mock_note'], startsWith('MOCK DATA'), reason: name);
      expect(file['today'], demoToday, reason: name);
    }
  });

  test('the new data agrees with the older mock data', () {
    final services = load('services');
    final profile = load('profile');
    final advising = load('advising');
    // The same tuition amount and the same registration day as the profile and the advising data.
    final tuition = (profile['balance'] as List).firstWhere((b) => '${b['item']}'.contains('tuition'));
    expect(services['bill']['amount'], tuition['amount']);
    expect('${advising['transcript']['student']['registration_opens']}', contains('November 10, 2026'));
    expect(services['registration']['my_window_opens'], '2026-11-10');
    expect('${services['scholarship']['rules'][0]['mine']}', '${advising['transcript']['gpa']}');
    expect('${services['registration']['because']}', contains('${advising['transcript']['earned']} earned credits'));
    // The deadlines are in the order of the dates, and none is before the mock day.
    final dates = [for (final d in services['deadlines'] as List) '${d['date']}'];
    expect(dates, [...dates]..sort());
    expect(dates.first.compareTo(demoToday), greaterThanOrEqualTo(0));
    // Each class of the student has a help center.
    final listed = {for (final c in load('campus')['tutoring'] as List) ...(c['courses'] as List)};
    for (final k in (load('classes')['overview']['classes'] as List)) {
      expect(listed, contains(k['code']), reason: '${k['code']}');
    }
  });

  test('due_this_week gives the late work and the work of the next 7 days', () async {
    final r = await tools.run('due_this_week', {});
    expect(r.label, 'work due this week');
    final d = data(r);
    final work = (d['work'] as List).cast<Map<String, dynamic>>();
    expect(work, isNotEmpty);
    expect(work.every((w) => (w['in_days'] as num) <= 7), isTrue);
    expect(d['late'], work.where((w) => (w['in_days'] as num) < 0).length);
    expect(work.first['due_weekday'], isNotNull);
  });

  test('the student-services tools give their part of the file, with weekdays for the dates', () async {
    final deadlines = data(await tools.run('my_deadlines', {}));
    expect((deadlines['deadlines'] as List).first['date_weekday'], 'Friday');
    expect((deadlines['deadlines'] as List).where((d) => d['mine'] == true), isNotEmpty);

    final bill = data(await tools.run('bill_status', {}));
    expect(bill['confirmed'], isFalse);
    expect(bill['confirm_by'], '2027-02-02');
    expect(bill['confirm_by_weekday'], 'Tuesday');
    expect('${bill['why_confirm']}', contains('zero balance'));

    final registration = data(await tools.run('registration_status', {}));
    expect(registration['my_window_opens_weekday'], 'Tuesday');
    expect((registration['holds'] as List).single['stops_registration'], isTrue);

    final scholarship = data(await tools.run('scholarship_status', {}));
    expect('${scholarship['award']}', contains('WUE'));
    expect((scholarship['rules'] as List), hasLength(3));
  });

  test('dining and campus_hours take a part of a name, and give all places when nothing has it', () async {
    final all = data(await tools.run('dining', {}));
    expect((all['halls'] as List).map((h) => h['name']), ['Miller Dining Commons', 'Rendezvous Dining Pavilion']);
    expect(all['my_catcash']['balance'], 42.15);

    final miller = await tools.run('dining', {'place': 'miller'});
    expect(miller.label, 'dining (miller)');
    expect((data(miller)['halls'] as List).single['name'], 'Miller Dining Commons');
    expect((data(await tools.run('dining', {'place': 'zebra'}))['halls'] as List), hasLength(2));

    final library = await tools.run('campus_hours', {'place': 'Library'});
    expect(library.label, 'hours (Library)');
    expect((data(library)['hours'] as List).single['place'], contains('Renne'));
    expect((data(await tools.run('campus_hours', {}))['hours'] as List).length, greaterThan(3));
  });

  test('getting_around has the Streamline buses and the parking permit', () async {
    final d = data(await tools.run('getting_around', {}));
    expect((d['bus']['next'] as List).first['line'], 'Blueline');
    expect(d['parking']['my_permit']['valid_until_weekday'], isNotNull);
  });

  test('tutoring_help finds the help centers of a course, and says when there is none', () async {
    final math = await tools.run('tutoring_help', {'course': 'm221'});
    expect(math.label, 'tutoring for M221');
    expect((data(math)['help_centers'] as List).map((c) => c['name']), containsAll(['SmartyCats Tutoring', 'Math and Stat Center']));
    expect((data(math)['help_centers'] as List).map((c) => c['name']), isNot(contains('Writing Center')));

    final none = data(await tools.run('tutoring_help', {'course': 'ARTZ 105'}));
    expect('${none['result']}', contains('No help center lists ARTZ 105'));
    expect((data(await tools.run('tutoring_help', {}))['help_centers'] as List).length, greaterThan(2));
  });

  test('basic_needs has the line for danger and the food pantry', () async {
    final r = await tools.run('basic_needs', {});
    expect(r.label, 'help at MSU');
    final d = data(r);
    expect('${d['if_in_danger']}', allOf(contains('911'), contains('988')));
    expect((d['help'] as List).map((h) => h['name']), contains('Bounty of the Bridgers food pantry'));
  });

  test('the demo prompt tells the model to use the tools for dates and money, and what to do in a crisis', () {
    expect(demoSystemPrompt, contains('Never give a date, a time, or an amount of money that is not in a tool result'));
    expect(demoSystemPrompt, contains('basic_needs'));
    expect(demoSystemPrompt, contains('if_in_danger'));
  });

  testWidgets('the Today card shows the classes of the mock day and three numbers; a tap asks about one', (tester) async {
    final asked = <String>[];
    // The files are read before the card is built: a widget test has no real file reads.
    final files = <String, String>{};
    for (final name in ['classes', 'services', 'campus', 'profile']) {
      files['assets/demo/$name.json'] = File('assets/demo/$name.json').readAsStringSync();
    }
    final cardTools = DemoTools((path) async => files[path]!);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Padding(
            padding: const EdgeInsets.all(16),
            child: TodayCard(tools: cardTools, onAsk: asked.add, open: true),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Hello, Alex'), findsOneWidget);
    expect(find.textContaining('TODAY · Tuesday, Nov 3'), findsOneWidget);
    // Tuesday: the TR class, not the MWF classes.
    expect(find.textContaining('CSCI 338'), findsOneWidget);
    expect(find.textContaining('CSCI 305'), findsNothing);
    expect(find.text('Due this week'), findsOneWidget);
    expect(find.text('1 late'), findsOneWidget);
    expect(find.text('Nov 6'), findsOneWidget);
    expect(find.text('\$42.15'), findsOneWidget);

    await tester.tap(find.text('Due this week'));
    await tester.tap(find.text('Next deadline'));
    await tester.tap(find.text('CatCash'));
    expect(asked, [todayQuestions.due, todayQuestions.deadlines, todayQuestions.dining]);
    expect(tester.takeException(), isNull);
  });

  testWidgets('the Today card starts as one line, opens on a tap, and tells the app', (tester) async {
    final files = <String, String>{};
    for (final name in ['classes', 'services', 'campus', 'profile']) {
      files['assets/demo/$name.json'] = File('assets/demo/$name.json').readAsStringSync();
    }
    final opened = <bool>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [TodayCard(tools: DemoTools((path) async => files[path]!), onAsk: (_) {}, onOpen: opened.add)],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('Today · 1 class · 7 due'), findsOneWidget);
    expect(find.text('Hello, Alex'), findsNothing);
    expect(find.text('Due this week'), findsNothing);
    // One line: the card is not much higher than its 44 point row.
    expect(tester.getSize(find.byType(TodayCard)).height, lessThan(70));

    await tester.tap(find.textContaining('Today · 1 class'));
    await tester.pumpAndSettle();
    expect(find.text('Hello, Alex'), findsOneWidget);
    expect(find.text('Due this week'), findsOneWidget);
    await tester.tap(find.textContaining('TODAY · Tuesday'));
    await tester.pumpAndSettle();
    expect(find.text('Hello, Alex'), findsNothing);
    expect(opened, [true, false]);
  });

  testWidgets('with no data the Today card shows nothing, and is not an error', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TodayCard(tools: DemoTools((_) async => throw const FileSystemException('no file')), onAsk: (_) {}),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('TODAY'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  test('clockTimes gives AM and PM, as the answers of CatChat do', () {
    expect(clockTimes('13:40-14:55'), '1:40 PM-2:55 PM');
    expect(clockTimes('10:00-10:50'), '10:00 AM-10:50 AM');
    expect(clockTimes('12:00-12:50, lab 0:15'), '12:00 PM-12:50 PM, lab 12:15 AM');
    expect(clockTimes('no time'), 'no time');
  });
}
