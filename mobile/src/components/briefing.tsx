import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition, useReducedMotion } from 'react-native-reanimated';

import { AnswerRow, evidenceLine, type Answer } from '@/components/key-place-question';
import { useLifeGraph } from '@/state/life-graph';
import { briefing } from '@/state/memory';
import { EASE_OUT, Hero, Stat, StatRow, Text, spacing } from '@/ui';

/** What OX says once the person has answered, in place of its question, until home is left. */
const THANKS: Record<Answer, (landmark: string) => string> = {
  YES: (landmark) => `Thanks. I’ll remember ${landmark} as a place you spend time.`,
  NO: (landmark) => `Thanks. I won’t ask about ${landmark} again.`,
  NOT_NOW: () => 'All right. I’ll ask another time.',
};

/**
 * OX speaks first. When it has a question about a key place (docs/key-places-design.md, section 6),
 * the question is its headline and the answers sit right under it, each one tap; otherwise its latest
 * routine change, else its briefing over what its memory holds, in its own words when the on-device
 * model is available. The headline itself is never a button: replying in words is the Ask OX bar's job.
 */
export function Briefing() {
  const { messages, entries, mode, keyPlaces, answerKeyPlace } = useLifeGraph();
  const reduced = useReducedMotion();
  const asking = keyPlaces.find((k) => k.ask);
  const [answered, setAnswered] = useState<{ id: string; answer: Answer; text: string } | null>(null);
  // The thanks hold only while the answer stands: Forget this, or Delete key places, takes them away.
  const standing = answered === null ? undefined : keyPlaces.find((k) => k.id === answered.id);
  const thanks =
    answered !== null && standing !== undefined && (standing.answer ?? 'NOT_NOW') === answered.answer && !standing.ask ? answered.text : null;
  const nudge = [...messages].reverse().find((m) => m.role === 'AGENT' && m.kind === 'NUDGE');
  const [spoken, setSpoken] = useState<string | null>(null);
  useEffect(() => {
    if (nudge !== undefined) return;
    let current = true;
    void briefing(mode, entries).then((text) => {
      if (current) setSpoken(text);
    });
    return () => {
      current = false;
    };
  }, [mode, entries, nudge]);
  const routines = entries.filter((e) => e.relationship.relationshipType === 'REGULAR').length;
  const purchases = entries.reduce((n, e) => n + e.events.length, 0);
  const intro =
    routines > 0
      ? 'I’m following your routines. Ask me about any place.'
      : entries.length > 0
        ? 'I’m still learning. I’ll tell you when a routine is clear.'
        : 'I learn your routines from Apple Pay and tell you when one changes.';
  const question = asking === undefined ? null : `You often buy near ${asking.landmark.name}. Do you spend time there?`;
  const lead = question ?? thanks ?? nudge?.text ?? spoken ?? intro;
  // The words cross-fade and the card closes over the answers as they leave; with Reduce Motion
  // only the fade stays (HIG Accessibility: replace movement with fades).
  const layout = reduced ? undefined : LinearTransition.duration(220).easing(EASE_OUT);
  return (
    <Animated.View layout={layout}>
      <Hero>
        {question === null && thanks === null && nudge !== undefined ? <Text variant="muted">Routine change</Text> : null}
        <Animated.View key={lead} entering={FadeIn.duration(200)} style={styles.words}>
          <Text variant="lead" accessibilityLiveRegion="polite">
            {lead}
          </Text>
          {asking !== undefined ? <Text variant="muted">{evidenceLine(asking)}</Text> : null}
        </Animated.View>
        {asking !== undefined ? (
          <Animated.View key={asking.id} exiting={FadeOut.duration(150)}>
            <AnswerRow
              keyPlace={asking}
              onAnswer={(answer) => {
                setAnswered({ id: asking.id, answer, text: THANKS[answer](asking.landmark.name) });
                answerKeyPlace(asking.id, answer);
              }}
            />
          </Animated.View>
        ) : null}
        {entries.length > 0 ? (
          <StatRow style={styles.stats}>
            <Stat value={String(entries.length)} label={entries.length === 1 ? 'Place' : 'Places'} />
            <Stat value={String(routines)} label={routines === 1 ? 'Routine' : 'Routines'} />
            <Stat value={String(purchases)} label={purchases === 1 ? 'Purchase' : 'Purchases'} />
          </StatRow>
        ) : null}
      </Hero>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  words: { gap: spacing[1] },
  stats: { paddingTop: spacing[1] },
});
