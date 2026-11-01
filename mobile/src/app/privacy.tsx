import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { modelAvailability, type ModelAvailability } from '@/platform/model';
import { useLifeGraph } from '@/state/life-graph';
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Text, spacing, useTheme } from '@/ui';

/** States only what is true of this build. Update it in the same change as any behaviour it describes. */
const SECTIONS: readonly { title: string; body: string }[] = [
  {
    title: 'On this iPhone only',
    body: 'Your purchases, the relationships the agent derives from them and the evidence behind each conclusion are stored in a private database on this iPhone. The app contains no networking code: nothing is sent to us, merchants or anyone else.',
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
    title: 'Apple Intelligence, on this iPhone',
    body: 'When Apple Intelligence is on, OX uses Apple’s on-device model to answer your questions and to read the bank text messages you choose to send it. The model runs on this iPhone and the app has no networking code. It is given only the facts the fixed rules worked out, and every answer is checked: numbers and places must come from those facts, or OX gives its standard answer instead. Without Apple Intelligence, OX answers with fixed sentences and leaves bank messages unread.',
  },
  {
    title: 'Messages from OX',
    body: 'OX writes on its own only from fixed rules over your local memory: when a routine changes and once a week. Its answers depend on the purchases they were based on and are deleted with them.',
  },
  {
    title: 'Sample data',
    body: 'The Coffee Lab sample is fictional and kept in a separate store. Exploring it never adds to or changes your personal memory.',
  },
  {
    title: 'Sources',
    body: 'Apple Pay purchases are recorded only after you set up the Shortcuts Wallet automation yourself, and only from then on. Shortcuts passes the merchant and amount to this app on this iPhone; the card name is not requested. If you add the ready-made OX shortcut, iOS downloads it from Apple’s iCloud in the Shortcuts app; OX itself sends nothing. Bank text messages reach OX only through a Shortcuts Message automation you create; each message is kept until the on-device model has read it, then removed. Only the purchase it describes is stored, at lower confidence than Apple Pay, and a new place still waits for you. A new place counts toward a routine only after you confirm it, and "Not a place I shop" deletes its purchases.',
  },
];

const MODEL_STATUS: Record<ModelAvailability, string> = {
  available: 'On. OX answers in its own words and can read bank messages.',
  appleIntelligenceNotEnabled: 'Off. Turn on Apple Intelligence in Settings for OX to answer in its own words.',
  modelNotReady: 'Apple Intelligence is still getting ready on this iPhone. Until then OX uses its standard answers.',
  deviceNotEligible: 'This iPhone does not support Apple Intelligence, so OX uses its standard answers.',
  unavailable: 'Not available right now, so OX uses its standard answers.',
  unsupported: 'Needs iOS 26 or later. Until then OX uses its standard answers.',
};

/** Whether OX can use Apple's on-device model right now, read when the screen opens. */
function OxIntelligence() {
  const [status] = useState(modelAvailability);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Apple Intelligence</CardTitle>
        <CardDescription>{MODEL_STATUS[status]}</CardDescription>
      </CardHeader>
    </Card>
  );
}

function AgentNotifications() {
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
        <CardTitle>Agent notifications</CardTitle>
        <CardDescription>{notifications.enabled ? (denied ? 'On, but blocked in iPhone Settings' : 'On') : 'Off'}</CardDescription>
      </CardHeader>
      <CardContent>
        <CardDescription>
          When on, the agent’s messages appear as notifications posted by this iPhone itself, never through a push service or server, and you can reply from the notification. What the lock screen shows follows Settings › Notifications › Show Previews; choose When Unlocked or Never to hide message text.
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
      <View style={styles.intro}>
        <Text variant="muted">How OX Agent handles your information in this version.</Text>
      </View>
      <OxIntelligence />
      <AgentNotifications />
      {SECTIONS.map((s) => (
        <Card key={s.title}>
          <CardHeader>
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
  intro: { gap: spacing[2] },
});
