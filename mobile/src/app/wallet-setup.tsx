import { Linking, ScrollView, StyleSheet } from 'react-native';

import { ShortcutSteps } from '@/components/shortcut-steps';
import { SHORTCUT_LINK } from '@/platform/shortcut-link';
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, DetailHeader, Elevated, spacing, useTheme } from '@/ui';

/** Bank texts reach OX only through a Message automation the user creates for their bank. */
const MESSAGE_STEPS =
  'If your bank texts you after each card payment, OX can read those too. In Shortcuts, create an automation with the Message trigger, choose your bank as the sender and Run Immediately. As the action, search for "OX", choose "Record bank message" and pass it Shortcut Input. OX reads each message on this iPhone; OX keeps only the purchase, after checking every value against the message.';

/**
 * Apple Pay recording: the Shortcuts automation's steps (shared with the guided setup), bank text
 * messages, and what iOS doesn't allow. The place to review the step after setup.
 */
export default function WalletSetup() {
  return (
    <Elevated>
      <WalletSteps />
    </Elevated>
  );
}

function WalletSteps() {
  const theme = useTheme();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}>
      <DetailHeader glyph="OX" title="Teach OX your routines">
        Shortcuts hands each Apple Pay purchase’s merchant and amount to OX on this iPhone. Nothing is sent anywhere, and the card name is never asked for. Takes about a minute.
      </DetailHeader>
      <ShortcutSteps />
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
  footer: { flexDirection: 'column', alignItems: 'stretch', gap: spacing[2] },
});
