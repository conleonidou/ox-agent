import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { SHORTCUT_LINK } from '@/platform/shortcut-link';
import { Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Text, spacing, useTheme } from '@/ui';

/**
 * Guided setup for the Shortcuts Wallet automation. iOS only lets the user create automations, so
 * the app explains the steps and opens Shortcuts; it cannot install the automation itself. When the
 * owner's iCloud link to the pre-built shortcut exists, the user adds that shortcut and only picks
 * the trigger; otherwise they build the action by hand.
 */
const READY_MADE_STEPS: readonly { title: string; body: string }[] = [
  {
    title: 'Add the OX Agent shortcut',
    body: 'Tap Add the shortcut below. Shortcuts opens and shows "OX Agent: Record Apple Pay"; tap Add Shortcut.',
  },
  {
    title: 'Run it after every Apple Pay purchase',
    body: 'In Shortcuts, start an automation with the Transaction (Wallet) trigger: on iOS 27, tap +, choose Automation and then Transaction; on iOS 17 to 26, open the Automation tab, tap + and choose Transaction. Select your Apple Pay cards and choose Run Immediately. As the action, choose Run Shortcut › "OX Agent: Record Apple Pay" and pass it Shortcut Input.',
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
    title: 'Add the OX Agent action',
    body: 'Add an action, search for "OX Agent" and choose "Record Apple Pay purchase".',
  },
  {
    title: 'Pass the purchase details',
    body: 'Tap Merchant and choose Shortcut Input › Merchant. Tap Amount and choose Shortcut Input › Amount. Then tap Done.',
  },
  {
    title: 'Pay as usual',
    body: 'Each Apple Pay purchase is added to your memory on this iPhone. iOS shows a short notice when the automation runs. New places appear on the timeline for you to confirm once.',
  },
];

/** Bank texts reach OX only through a Message automation the user creates for their bank. */
const MESSAGE_STEPS =
  'If your bank texts you after each card payment, OX can read those too. In Shortcuts, create an automation with the Message trigger, choose your bank as the sender and Run Immediately. As the action, search for "OX", choose "Record bank message" and pass it Shortcut Input. Apple’s on-device model reads each message on this iPhone; OX keeps only the purchase, after checking every value against the message.';

export default function WalletSetup() {
  const theme = useTheme();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}>
      <View style={styles.intro}>
        <Text variant="muted">
          OX Agent learns your routines from Apple Pay purchases. Shortcuts hands each purchase’s merchant and amount to the app on this iPhone; nothing is sent anywhere, and the card name is never asked for.
        </Text>
        <Badge variant="outline">Takes about a minute</Badge>
      </View>
      {(SHORTCUT_LINK !== null ? READY_MADE_STEPS : MANUAL_STEPS).map((step, i) => (
        <Card key={step.title}>
          <CardHeader>
            <Text variant="eyebrow">{`Step ${i + 1}`}</Text>
            <CardTitle>{step.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <CardDescription>{step.body}</CardDescription>
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader>
          <Text variant="eyebrow">Optional · needs Apple Intelligence</Text>
          <CardTitle>Bank text messages</CardTitle>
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
            <Button onPress={() => void Linking.openURL(SHORTCUT_LINK!)} accessibilityHint="Opens the shortcut in the Shortcuts app; nothing is sent from OX Agent">
              Add the shortcut
            </Button>
          ) : null}
          <Button variant={SHORTCUT_LINK !== null ? 'outline' : 'default'} onPress={() => void Linking.openURL('shortcuts://')}>
            Open Shortcuts
          </Button>
        </CardFooter>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5], gap: spacing[4] },
  intro: { gap: spacing[3], alignItems: 'flex-start' },
  footer: { flexDirection: 'column', alignItems: 'stretch', gap: spacing[2] },
});
