import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Text, spacing, useTheme } from '@/ui';

/**
 * Guided setup for the Shortcuts Wallet automation. iOS only lets the user create automations, so
 * the app explains the steps and opens Shortcuts; it cannot install the automation itself.
 */
const STEPS: readonly { title: string; body: string }[] = [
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
      {STEPS.map((step, i) => (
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
          <CardTitle>What is not possible</CardTitle>
        </CardHeader>
        <CardContent>
          <CardDescription>
            iPhone does not let apps read your earlier purchases, Wallet history or messages. Recording starts from the moment the automation is set up.
          </CardDescription>
        </CardContent>
        <CardFooter>
          <Button onPress={() => void Linking.openURL('shortcuts://')}>Open Shortcuts</Button>
        </CardFooter>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5], gap: spacing[4] },
  intro: { gap: spacing[3], alignItems: 'flex-start' },
});
