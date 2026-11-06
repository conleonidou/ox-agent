import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, ScrollView, StyleSheet } from 'react-native';

import { modelAvailability, type ModelAvailability } from '@/platform/model';
import { OxPlaces } from '@/platform/places';
import { OxLocation } from '@/platform/visits';
import { useLifeGraph } from '@/state/life-graph';
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Hero, Monogram, Text, spacing, useTheme } from '@/ui';

/** States only what is true of this build. Update it in the same change as any behaviour it describes. */
const SECTIONS: readonly { title: string; body: string }[] = [
  {
    title: 'On this iPhone only',
    body: 'Your purchases, the relationships OX derives from them and the evidence behind each conclusion are stored in a private database on this iPhone. Nothing is sent to us, to merchants or to anyone else. The one exception is naming the shops near a visit, described under Visits: one position at a time goes to Apple Maps, and only while Name nearby shops is on.',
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
    title: 'OX’s answers',
    body: 'OX answers your questions, and reads the bank text messages you choose to send it, entirely on this iPhone. It works only from the facts the fixed rules worked out, and every answer is checked: numbers and places must come from those facts, or OX gives its standard answer instead.',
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
    body: 'Apple Pay purchases are recorded only after you set up the Shortcuts Wallet automation yourself, and only from then on. Shortcuts passes the merchant and amount to this app on this iPhone; the card name is not requested. If you add the ready-made OX shortcut, iOS downloads it from Apple’s iCloud in the Shortcuts app; OX itself sends nothing. Bank text messages reach OX only through a Shortcuts Message automation you create; each message is kept until OX has read it on this iPhone, then removed. Only the purchase it describes is stored, at lower confidence than Apple Pay, and a new place still waits for you. A new place counts toward a routine only after you confirm it, and "Not a place I shop" deletes its purchases.',
  },
];

const MODEL_STATUS: Record<ModelAvailability, string> = {
  available: 'On. OX answers in its own words and can read bank messages.',
  notEnabled: 'Off on this iPhone, so OX uses its standard answers and leaves bank messages unread.',
  modelNotReady: 'Still getting ready on this iPhone. Until then OX uses its standard answers.',
  deviceNotEligible: 'Not supported on this iPhone, so OX uses its standard answers.',
  modelMissing: 'Not included in this build, so OX uses its standard answers.',
  unavailable: 'Not available right now, so OX uses its standard answers.',
  unsupported: 'Needs a newer iOS. Until then OX uses its standard answers.',
};

/** Whether OX can answer in its own words right now, read when the screen opens. */
function OxIntelligence() {
  const [status] = useState(modelAvailability);
  return (
    <Card>
      <CardHeader>
        <CardTitle>OX’s own words</CardTitle>
        <CardDescription>{MODEL_STATUS[status]}</CardDescription>
      </CardHeader>
    </Card>
  );
}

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

/** Visit recording: on or off, what it keeps, and the way to change it (docs/visits-design.md, 5.3). */
function Visits() {
  const router = useRouter();
  const { visitCount } = useLifeGraph();
  const { enabled } = OxLocation.status();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Visits</CardTitle>
        <CardDescription>{`${enabled ? 'On' : 'Off'} · ${visitCount} ${visitCount === 1 ? 'visit' : 'visits'} recorded · naming shops ${OxPlaces.enabled() ? 'on' : 'off'} · map ${OxPlaces.mapEnabled() ? 'on' : 'off'}`}</CardDescription>
      </CardHeader>
      <CardContent>
        <CardDescription>
          Visits are recorded only after you turn on Visit recording and give OX Always and Precise location. iOS tells OX when you stayed somewhere and for how long. OX keeps the position iOS reports on this iPhone. To name the shops nearby, OX sends that one position, and nothing else, to Apple Maps. Apple can see your iPhone was near that point; it doesn’t learn when, for how long or what you bought. OX never sends a position anywhere else. The map on home loads map images from Apple for the area on screen, so Apple can see roughly which area you’re looking at; your places are pinned on this iPhone. Name nearby shops and the map can each be turned off in Visit recording. OX learns where a place is only after two Apple Pay purchases there were made during visits, and then shows how often you were there; a visit never changes a routine. A visit near none of your places and made during no purchase is deleted after 30 days, every visit after a year, and Delete all visits removes them at once.
        </CardDescription>
      </CardContent>
      <CardFooter>
        <Button variant="outline" onPress={() => router.push('/visit-setup')}>
          Visit recording
        </Button>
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
          Your memory stays on this iPhone
        </Text>
        <Text variant="muted" inverted>
          How OX handles your information in this version.
        </Text>
      </Hero>
      <OxIntelligence />
      <OxNotifications />
      <Visits />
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
