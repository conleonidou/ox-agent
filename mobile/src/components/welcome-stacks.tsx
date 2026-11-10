import type { SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { OxOrb } from '@/components/ox-orb';
import { StateMark } from '@/components/setup-status';
import type { StepState } from '@/core/setup';
import { GlyphRing, Monogram, Separator, Text, radius, spacing, useTheme } from '@/ui';

/**
 * The welcome's card stacks (docs/welcome-setup-design.md, 3.3, decision W4): real cards built from
 * the app's own components and SF Symbols, slightly overlapped and offset, with fictional content
 * only. They illustrate and are never interactive; `CardStack` hides them from VoiceOver.
 */

/** One card of a stack: a white card lifted by a soft shadow, inset more the further back it sits. */
function StackCard({ depth = 0, overlap = false, children }: { depth?: number; overlap?: boolean; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.card, shadowColor: theme.foreground, marginHorizontal: depth * spacing[3] },
        overlap && styles.overlap,
      ]}>
      {children}
    </View>
  );
}

function PlaceRow({ name, line }: { name: string; line: string }) {
  return (
    <View style={styles.row}>
      <GlyphRing label={name.charAt(0)} size={44} />
      <View style={styles.rowText}>
        <Text variant="heading" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="muted" numberOfLines={1}>
          {line}
        </Text>
      </View>
    </View>
  );
}

/** Page 1: three places OX follows, the furthest back first. */
export function RoutinesStack() {
  return (
    <View>
      <StackCard depth={2}>
        <PlaceRow name="City Pharmacy" line="Learning · 2 of about 4 purchases" />
      </StackCard>
      <StackCard depth={1} overlap>
        <PlaceRow name="Corner Bakery" line="About every 3 days" />
      </StackCard>
      <StackCard overlap>
        <PlaceRow name="Coffee Lab" line="About every 7 days" />
      </StackCard>
    </View>
  );
}

/** Page 2: the OX card with a routine change, and the OX orb with its red badge below it. */
export function ChangeStack() {
  return (
    <View style={styles.change}>
      <StackCard>
        <View style={styles.hero}>
          <Text variant="muted">Routine change</Text>
          <Text variant="lead">You usually go to Coffee Lab every 7 days. It’s been 12.</Text>
        </View>
      </StackCard>
      <View style={styles.orb}>
        <OxOrb questions={1} onPress={() => undefined} />
      </View>
    </View>
  );
}

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text variant="heading">{label}</Text>
      <Text variant="muted">{value}</Text>
    </View>
  );
}

/** Page 3: where memory, conclusions and the account are. */
export function PrivacyStack() {
  return (
    <StackCard>
      <View style={styles.lock}>
        <Monogram label="OX" symbol="lock.fill" size={48} filled />
      </View>
      <FactRow label="Memory" value="on this iPhone" />
      <Separator />
      <FactRow label="Conclusions" value="fixed rules" />
      <Separator />
      <FactRow label="Account" value="none" />
    </StackCard>
  );
}

function StepRow({ symbol, title, state }: { symbol: SFSymbol; title: string; state: StepState }) {
  return (
    <View style={styles.row}>
      <Monogram label={title.charAt(0)} symbol={symbol} size={44} />
      <View style={styles.rowText}>
        <Text variant="heading">{title}</Text>
        <StateMark state={state} />
      </View>
    </View>
  );
}

/** Page 4: the real setup rows in their real starting state, so setup looks like what was promised. */
export function StepsStack({ applePay, visits }: { applePay: StepState; visits: StepState }) {
  return (
    <View>
      <StackCard depth={1}>
        <StepRow symbol="location" title="Visits" state={visits} />
      </StackCard>
      <StackCard overlap>
        <StepRow symbol="creditcard" title="Apple Pay" state={applePay} />
      </StackCard>
    </View>
  );
}

/** Setup's notifications page: one notification as iOS shows it, with fictional content. */
export function NotificationStack() {
  return (
    <StackCard>
      <View style={styles.notice}>
        <Monogram label="OX" size={36} filled />
        <View style={styles.rowText}>
          <View style={styles.noticeTop}>
            <Text variant="heading">OX</Text>
            <Text variant="footnote">now</Text>
          </View>
          <Text>Coffee Lab: it’s been 12 days. You usually go every 7.</Text>
        </View>
      </View>
    </StackCard>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    padding: spacing[4],
    gap: spacing[3],
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
  },
  // The card in front covers the bottom edge of the one behind it.
  overlap: { marginTop: -spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  rowText: { flex: 1, gap: 2 },
  change: { gap: spacing[4] },
  hero: { gap: spacing[2], padding: spacing[1] },
  orb: { alignItems: 'center', paddingTop: spacing[2] },
  lock: { alignItems: 'center', paddingBottom: spacing[1] },
  fact: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing[1] },
  notice: { flexDirection: 'row', gap: spacing[3], alignItems: 'flex-start' },
  noticeTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
});
