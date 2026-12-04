// The Today card on the empty chat (demo mode): the classes of the day, and three numbers that start a question.
// It reads the mock data directly, with no question to the model. See src/md/features/mobile.md, "Campus features".

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';

import 'demo_tools.dart';
import 'demo_widgets.dart';

class TodayCard extends StatefulWidget {
  const TodayCard({super.key, required this.tools, required this.onAsk, this.open = false, this.onOpen});
  final DemoTools tools;
  // The card starts as one line. A tap opens it, and the app keeps the choice (onOpen).
  final bool open;
  final void Function(bool open)? onOpen;
  // Puts a question in the message box.
  final void Function(String question) onAsk;

  @override
  State<TodayCard> createState() => _TodayCardState();
}

class _TodayCardState extends State<TodayCard> {
  late final Future<Map<String, dynamic>> _data = _load();
  late bool _open = widget.open;

  void _toggle() {
    setState(() => _open = !_open);
    widget.onOpen?.call(_open);
  }

  // The letter of a weekday in a class time ("TR 13:40-14:55"): Tuesday is T, Thursday is R.
  static const _dayLetter = {'Monday': 'M', 'Tuesday': 'T', 'Wednesday': 'W', 'Thursday': 'R', 'Friday': 'F'};
  static const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  Future<Map<String, dynamic>> _load() async {
    final tools = widget.tools;
    final due = await tools.dueThisWeek();
    final services = await tools.file('services');
    final campus = await tools.file('campus');
    final classes = ((await tools.file('classes'))['overview'] as Map<String, dynamic>)['classes'] as List;
    final profile = await tools.file('profile');
    final letter = _dayLetter[demoWeekday];
    final today = [
      for (final c in classes.cast<Map<String, dynamic>>())
        if (letter != null && '${c['meets']}'.split(' ').first.contains(letter)) c,
    ]..sort((a, b) => '${a['meets']}'.compareTo('${b['meets']}'));
    final next = (services['deadlines'] as List).cast<Map<String, dynamic>>().firstWhere(
      (d) => '${d['date']}'.compareTo(demoToday) >= 0,
      orElse: () => <String, dynamic>{},
    );
    return {
      'name': profile['first_name'],
      'due': (due['work'] as List).length,
      'late': due['late'],
      'deadline': next,
      'catcash': ((campus['dining'] as Map)['my_catcash'] as Map)['balance'],
      'classes': today,
    };
  }

  static String _short(String isoDate) {
    final d = DateTime.tryParse(isoDate);
    return d == null ? isoDate : '${_months[d.month - 1]} ${d.day}';
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return FutureBuilder(
      future: _data,
      builder: (context, snapshot) {
        // No card while the data loads, or when it does not load: the chat works without it.
        final data = snapshot.data;
        // While the data loads the card has its height already, so the screen does not jump when it comes.
        if (data == null) return SizedBox(height: snapshot.hasError ? 0 : 54);
        final classes = (data['classes'] as List).cast<Map<String, dynamic>>();
        final deadline = data['deadline'] as Map<String, dynamic>;
        final late = data['late'] as int;
        final date = DateTime.parse(demoToday);
        final count = '${classes.length} ${classes.length == 1 ? 'class' : 'classes'}';
        final cash = '\$${(data['catcash'] as num).toStringAsFixed(2)}';
        return Container(
          width: double.infinity,
          constraints: const BoxConstraints(maxWidth: 520),
          padding: const EdgeInsets.fromLTRB(14, 4, 6, 4),
          decoration: BoxDecoration(
            color: theme.colorScheme.surfaceContainerLowest,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: theme.colorScheme.outlineVariant),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // One line when closed: the card must not take the screen from the chat.
              Semantics(
                button: true,
                label: _open ? 'Today. Show less' : 'Today: $count, ${data['due']} due this week. Show more',
                expanded: _open,
                // The tap is on this node too: with excludeSemantics the tap of the InkWell is not in the tree,
                // and switch control could not open the card.
                onTap: _toggle,
                excludeSemantics: true,
                child: InkWell(
                  onTap: _toggle,
                  borderRadius: BorderRadius.circular(10),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 44),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            _open ? 'TODAY · $demoWeekday, ${_months[date.month - 1]} ${date.day}' : 'Today · $count · ${data['due']} due · CatCash $cash',
                            // Up to four lines at the largest text size: the amount at the end must not be cut.
                            maxLines: 4,
                            overflow: TextOverflow.ellipsis,
                            style: _open
                                ? theme.textTheme.labelMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant, letterSpacing: 0.8)
                                : theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
                          ),
                        ),
                        // The closed line has no badge: the top bar has one, and the line needs the room.
                        if (_open) const DemoBadge(),
                        Padding(padding: const EdgeInsets.symmetric(horizontal: 6), child: Icon(_open ? Icons.expand_less : Icons.expand_more)),
                      ],
                    ),
                  ),
                ),
              ),
              if (_open) Text('Hello, ${data['name']}', style: theme.textTheme.titleLarge),
              if (_open) const SizedBox(height: 4),
              if (_open && classes.isEmpty) Text('No classes today.', style: theme.textTheme.bodyMedium),
              if (_open)
                for (final c in classes)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text('${c['code']} · ${clockTimes('${c['meets']}'.split(' ').skip(1).join(' '))} · ${c['room']}', style: theme.textTheme.bodyMedium),
                  ),
              if (_open) const SizedBox(height: 10),
              if (_open)
                Padding(
                  padding: const EdgeInsets.only(right: 8, bottom: 10),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      TodayTile(
                        value: '${data['due']}',
                        label: 'Due this week',
                        note: late > 0 ? '$late late' : null,
                        onTap: () => widget.onAsk(todayQuestions.due),
                      ),
                      const SizedBox(width: 8),
                      TodayTile(
                        value: deadline.isEmpty ? 'None' : _short('${deadline['date']}'),
                        label: 'Next deadline',
                        onTap: () => widget.onAsk(todayQuestions.deadlines),
                      ),
                      const SizedBox(width: 8),
                      TodayTile(value: cash, label: 'CatCash', onTap: () => widget.onAsk(todayQuestions.dining)),
                    ],
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

// One number of the Today card. A tap asks about it.
class TodayTile extends StatelessWidget {
  const TodayTile({super.key, required this.value, required this.label, required this.onTap, this.note});
  final String value;
  final String label;
  final String? note;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Expanded(
      child: Semantics(
        button: true,
        label: '$label: $value${note == null ? '' : ', $note'}. Ask about it',
        onTap: onTap,
        excludeSemantics: true,
        child: Material(
          color: theme.colorScheme.surfaceContainer,
          borderRadius: BorderRadius.circular(10),
          child: InkWell(
            borderRadius: BorderRadius.circular(10),
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 64),
              child: Padding(
                padding: const EdgeInsets.all(8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Text(
                        value,
                        style: theme.textTheme.titleLarge?.copyWith(color: theme.colorScheme.primary, fontWeight: FontWeight.bold),
                      ),
                    ),
                    Text(label, style: theme.textTheme.bodySmall),
                    if (note != null)
                      Text(
                        note!,
                        style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.error, fontWeight: FontWeight.bold),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

final _time24 = RegExp(r'\b([01]?\d|2[0-3]):([0-5]\d)\b');

// "13:40-14:55" as "1:40 PM-2:55 PM": the answers of CatChat use AM and PM, so the card does too.
String clockTimes(String text) => text.replaceAllMapped(_time24, (m) {
  final hour = int.parse(m[1]!);
  final twelve = hour % 12 == 0 ? 12 : hour % 12;
  return '$twelve:${m[2]} ${hour < 12 ? 'AM' : 'PM'}';
});
