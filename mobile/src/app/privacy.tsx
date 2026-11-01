import { useState } from 'react';
import { Linking, ScrollView, StyleSheet } from 'react-native';

import { useLifeGraph } from '@/state/life-graph';
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Hero, Monogram, Text, spacing, useTheme } from '@/ui';

/** States only what is true of this build. Update it in the same change as any behaviour it describes. */
const SECTIONS: readonly { title: string; body: string }[] = [
  {
    title: 'On this iPhone only',
    body: 'Your purchases, the relationships OX derives from them and the evidence behind each conclusion are stored in a private database on this iPhone. The app contains no networking code: nothing is sent to us, merchants or anyone else.',
  },
  {
    title: 'Not in backups',
    body: 'Your memory is excluded from iCloud and computer backups. It is not restored on a new or reset iPhone.',
  },
  {
    title: 'Deterministic conclusions',
    body: 'Relationships, gaps and explanations come from fixed rules over your local records, never from a language model. Every conclusion lists the purchases it relies on, and deleting a purchase removes what was derived from it.',
  },
  {
    title: 'Messages from OX',
    body: 'OX writes to you only from fixed rules over your local memory: when a routine changes, once a week, and when you ask about a merchant by name. Each message concerns at most one merchant and is deleted with the purchases it relies on.',
  },
  {
    title: 'Sample data',
    body: 'The Coffee Lab sample is fictional and kept in a separate store. Exploring it never adds to or changes your personal memory.',
  },
  {
    title: 'Sources',
    body: 'Apple Pay purchases are recorded only after you set up the Shortcuts Wallet automation yourself, and only from then on. Shortcuts passes the merchant and amount to this app on this iPhone; the card name is not requested. If you add the ready-made OX shortcut, iOS downloads it from Apple’s iCloud in the Shortcuts app; OX itself sends nothing. A new place counts toward a routine only after you confirm it, and "Not a place I shop" deletes its purchases.',
  },
];

function OxNotifications() {
  const { notifications, setNotifications } = useLifeGraph();
  const [busy, setBusy] = useState(false);
  const denied = notifications.authorization === 'denied';
  const toggle = async () => {
    setBusy(true);
    try {
      await setNotifications(!notifications.enabled);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Notifications from OX</CardTitle>
        <CardDescription>{notifications.enabled ? (denied ? 'On, but blocked in iPhone Settings' : 'On') : 'Off'}</CardDescription>
      </CardHeader>
      <CardContent>
        <CardDescription>
          When on, OX’s messages appear as notifications posted by this iPhone itself, never through a push service or server, and you can reply from the notification. What the lock screen shows follows Settings › Notifications › Show Previews; choose When Unlocked or Never to hide message text.
        </CardDescription>
      </CardContent>
      <CardFooter>
        {denied && !notifications.enabled ? (
          <Button variant="outline" onPress={() => void Linking.openSettings()}>
            Allow notifications in Settings
          </Button>
        ) : (
          <Button variant={notifications.enabled ? 'outline' : 'default'} disabled={busy} onPress={() => void toggle()}>
            {notifications.enabled ? 'Turn off notifications' : 'Turn on notifications'}
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

export default function PrivacyCenter() {
  const theme = useTheme();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}>
      <Hero>
        <Monogram label="OX" size={44} inverted />
        <Text variant="title" inverted accessibilityRole="header">
          Nothing leaves this iPhone
        </Text>
        <Text variant="muted" inverted>
          How OX handles your information in this version.
        </Text>
      </Hero>
      <OxNotifications />
      {SECTIONS.map((s, i) => (
        <Card key={s.title}>
          <CardHeader>
            <Text variant="eyebrow">{String(i + 1).padStart(2, '0')}</Text>
            <CardTitle>{s.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <CardDescription>{s.body}</CardDescription>
          </CardContent>
        </Card>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5], gap: spacing[4] },
});
