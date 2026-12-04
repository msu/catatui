// The widgets of demo mode that more than one screen uses: the DEMO badge and the advising plan card.
// See src/md/features/mobile.md, "Mock tools".

// flutter_markdown_plus uses the old material library, so the app uses it too. See src/md/features/mobile.md.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';

import 'demo_video.dart';

// The mark of demo mode: the data on the screen is mock data. playsVideo: a tap plays the demo video (demo_video.dart).
class DemoBadge extends StatelessWidget {
  const DemoBadge({super.key, this.playsVideo = false});
  final bool playsVideo;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final badge = Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(color: scheme.secondary, borderRadius: BorderRadius.circular(4)),
      child: Text(
        'DEMO',
        style: TextStyle(color: scheme.onSecondary, fontSize: 12, fontWeight: FontWeight.bold),
      ),
    );
    if (!playsVideo) return Semantics(label: 'Demo mode: mock data', excludeSemantics: true, child: badge);
    return Semantics(
      label: 'Demo mode: mock data. Play the demo video',
      button: true,
      onTap: () => showDemoVideo(context),
      excludeSemantics: true,
      child: Tooltip(
        message: 'Play the demo video',
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => showDemoVideo(context),
          // A bigger tap area than the small badge.
          child: Padding(padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 12), child: badge),
        ),
      ),
    );
  }
}

// The advising plan that the model wants to send to the advisor (demo mode). The student decides here.
// The card stays in the chat with its status.
class PlanCard extends StatelessWidget {
  const PlanCard({super.key, required this.plan, this.onAnswer});
  final Map<String, dynamic> plan;
  // Not null while the card waits for the student.
  final void Function(bool send)? onAnswer;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final status = plan['status'];
    final waits = status == 'pending' && onAnswer != null;
    final warnings = (plan['warnings'] as List? ?? const []).cast<String>();
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.symmetric(vertical: 6),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainer,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: theme.colorScheme.secondary, width: 2),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(waits ? 'Send this plan to ${plan['advisor']}?' : 'Plan for ${plan['advisor']}', style: theme.textTheme.titleMedium)),
              const DemoBadge(),
            ],
          ),
          for (final term in (plan['terms'] as List).cast<Map<String, dynamic>>()) ...[
            const SizedBox(height: 10),
            Text('${term['term']} (${term['credits']} credits)', style: theme.textTheme.titleSmall),
            for (final course in (term['courses'] as List).cast<Map<String, dynamic>>())
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(
                      width: 92,
                      child: Text('${course['course']}', style: const TextStyle(fontWeight: FontWeight.bold)),
                    ),
                    Expanded(child: Text('${course['title']}')),
                    Text('${course['credits']} cr'),
                  ],
                ),
              ),
          ],
          for (final warning in warnings)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.warning_amber, size: 18, color: theme.colorScheme.error, semanticLabel: 'Warning'),
                  const SizedBox(width: 6),
                  Expanded(child: Text(warning)),
                ],
              ),
            ),
          if (plan['message'] != null) ...[const SizedBox(height: 8), Text('Note: ${plan['message']}', style: theme.textTheme.bodySmall)],
          const SizedBox(height: 10),
          if (waits)
            // A Wrap, not a Row: with large text the two buttons go on two lines.
            Align(
              alignment: Alignment.centerRight,
              child: Wrap(
                alignment: WrapAlignment.end,
                spacing: 8,
                children: [
                  TextButton(onPressed: () => onAnswer!(false), child: const Text('Not now')),
                  FilledButton(onPressed: () => onAnswer!(true), child: const Text('Send to advisor')),
                ],
              ),
            )
          else
            Text(
              status == 'sent' ? 'Sent to ${plan['advisor']}. Confirmation ${plan['confirmation']}.' : 'Not sent.',
              style: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.bold),
            ),
        ],
      ),
    );
  }
}
