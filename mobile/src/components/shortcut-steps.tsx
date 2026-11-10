import { StyleSheet, View } from 'react-native';

import { SHORTCUT_LINK } from '@/platform/shortcut-link';
import { Card, Text, spacing, useTheme } from '@/ui';

/**
 * The steps that set up the Shortcuts Wallet automation, shared by the Apple Pay sheet and the
 * guided setup's first page (docs/welcome-setup-design.md, 4.3). iOS only lets the person create
 * automations, so OX explains the steps and opens Shortcuts; it cannot install the automation
 * itself. With the owner's iCloud link to the pre-built shortcut, the person adds that shortcut and
 * only picks the trigger; otherwise they build the action by hand.
 */
const READY_MADE_STEPS: readonly { title: string; body: string }[] = [
  {
    title: 'Add the OX shortcut',
    body: 'Tap Add the shortcut below. Shortcuts opens and shows "OX: Record Apple Pay"; tap Add Shortcut.',
  },
  {
    title: 'Run it after every Apple Pay purchase',
    body: 'In Shortcuts, start an automation with the Transaction (Wallet) trigger: on iOS 27, tap +, choose Automation and then Transaction; on iOS 17 to 26, open the Automation tab, tap + and choose Transaction. Select your Apple Pay cards and choose Run Immediately. As the action, choose Run Shortcut › "OX: Record Apple Pay" and pass it Shortcut Input.',
  },
  {
    title: 'Pay as usual',
    body: 'Each Apple Pay purchase is added to your memory on this iPhone. iOS shows a short notice when the automation runs. New places appear on the home screen for you to confirm once.',
  },
];

const MANUAL_STEPS: readonly { title: string; body: string }[] = [
  {
    title: 'Create a Wallet automation',
    body: 'In Shortcuts, start an automation with the Transaction (Wallet) trigger: on iOS 27, tap +, choose Automation and then Transaction; on iOS 17 to 26, open the Automation tab, tap + and choose Transaction. Select the Apple Pay cards to include and choose Run Immediately.',
  },
  {
    title: 'Add the OX action',
    body: 'Add an action, search for "OX" and choose "Record Apple Pay purchase".',
  },
  {
    title: 'Pass the purchase details',
    body: 'Tap Merchant and choose Shortcut Input › Merchant. Tap Amount and choose Shortcut Input › Amount. Then tap Done.',
  },
  {
    title: 'Pay as usual',
    body: 'Each Apple Pay purchase is added to your memory on this iPhone. iOS shows a short notice when the automation runs. New places appear on the home screen for you to confirm once.',
  },
];

/** The numbered steps in a rail of circles: ready-made when a shortcut link is set, manual otherwise. */
export function ShortcutSteps() {
  const theme = useTheme();
  const steps = SHORTCUT_LINK !== null ? READY_MADE_STEPS : MANUAL_STEPS;
  return (
    <Card accessibilityRole="list" style={styles.steps}>
      {steps.map((step, i) => (
        <View key={step.title} style={styles.step}>
          <View style={styles.rail}>
            <View style={[styles.number, { backgroundColor: theme.primary }]}>
              <Text variant="heading" style={{ color: theme.primaryForeground }}>
                {i + 1}
              </Text>
            </View>
            {i < steps.length - 1 ? <View style={[styles.line, { backgroundColor: theme.border }]} /> : null}
          </View>
          <View style={styles.stepText}>
            <Text variant="heading" accessibilityLabel={`Step ${i + 1}: ${step.title}`}>
              {step.title}
            </Text>
            <Text variant="muted">{step.body}</Text>
          </View>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  steps: { paddingHorizontal: spacing[5], gap: 0, paddingBottom: 0 },
  step: { flexDirection: 'row', gap: spacing[4] },
  rail: { alignItems: 'center' },
  number: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  line: { flex: 1, width: 1.5, marginVertical: spacing[1] },
  stepText: { flex: 1, gap: spacing[1], paddingBottom: spacing[5] },
});
