import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { SHORTCUT_LINK } from '@/platform/shortcut-link';
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, DetailHeader, Elevated, Text, spacing, useTheme } from '@/ui';

/**
 * Guided setup for the Shortcuts Wallet automation. iOS only lets the user create automations, so
 * the app explains the steps and opens Shortcuts; it cannot install the automation itself. When the
 * owner's iCloud link to the pre-built shortcut exists, the user adds that shortcut and only picks
 * the trigger; otherwise they build the action by hand.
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

/** Bank texts reach OX only through a Message automation the user creates for their bank. */
const MESSAGE_STEPS =
  'If your bank texts you after each card payment, OX can read those too. In Shortcuts, create an automation with the Message trigger, choose your bank as the sender and Run Immediately. As the action, search for "OX", choose "Record bank message" and pass it Shortcut Input. OX reads each message on this iPhone; OX keeps only the purchase, after checking every value against the message.';

/** A sheet over home, so its surfaces take Dark Mode's elevated set. */
export default function WalletSetup() {
  return (
    <Elevated>
      <WalletSteps />
    </Elevated>
  );
}

function WalletSteps() {
  const theme = useTheme();
  const STEPS = SHORTCUT_LINK !== null ? READY_MADE_STEPS : MANUAL_STEPS;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}>
      <DetailHeader glyph="OX" title="Teach OX your routines">
        Shortcuts hands each Apple Pay purchase’s merchant and amount to OX on this iPhone. Nothing is sent anywhere, and the card name is never asked for. Takes about a minute.
      </DetailHeader>
      <Card accessibilityRole="list" style={styles.steps}>
        {STEPS.map((step, i) => (
          <View key={step.title} style={styles.step}>
            <View style={styles.rail}>
              <View style={[styles.number, { backgroundColor: theme.primary }]}>
                <Text variant="heading" style={{ color: theme.primaryForeground }}>
                  {i + 1}
                </Text>
              </View>
              {i < STEPS.length - 1 ? <View style={[styles.line, { backgroundColor: theme.border }]} /> : null}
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
      <Card>
        <CardHeader>
          <CardTitle>Bank text messages</CardTitle>
          <CardDescription>Optional</CardDescription>
        </CardHeader>
        <CardContent>
          <CardDescription>{MESSAGE_STEPS}</CardDescription>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>What is not possible</CardTitle>
        </CardHeader>
        <CardContent>
          <CardDescription>
            iPhone does not let apps read your notifications, Wallet history or earlier messages. Recording starts from the moment an automation is set up.
          </CardDescription>
        </CardContent>
        <CardFooter style={styles.footer}>
          {SHORTCUT_LINK !== null ? (
            <Button onPress={() => void Linking.openURL(SHORTCUT_LINK!)} accessibilityHint="Opens the shortcut in the Shortcuts app; nothing is sent from OX">
              Add the shortcut
            </Button>
          ) : null}
          <Button variant={SHORTCUT_LINK !== null ? 'secondary' : 'default'} onPress={() => void Linking.openURL('shortcuts://')}>
            Open Shortcuts
          </Button>
        </CardFooter>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[8], gap: spacing[4] },
  steps: { paddingHorizontal: spacing[5], gap: 0, paddingBottom: 0 },
  step: { flexDirection: 'row', gap: spacing[4] },
  rail: { alignItems: 'center' },
  number: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  line: { flex: 1, width: 1.5, marginVertical: spacing[1] },
  stepText: { flex: 1, gap: spacing[1], paddingBottom: spacing[5] },
  footer: { flexDirection: 'column', alignItems: 'stretch', gap: spacing[2] },
});
