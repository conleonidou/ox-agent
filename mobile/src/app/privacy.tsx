import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { FindKeyPlaces } from '@/components/find-key-places';
import { modelAvailability, type ModelAvailability } from '@/platform/model';
import { OxPlaces } from '@/platform/places';
import { OxLocation } from '@/platform/visits';
import { useLifeGraph } from '@/state/life-graph';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  DetailHeader,
  Disclosure,
  SectionHeader,
  Separator,
  SwitchRow,
  Text,
  spacing,
  useTheme,
} from '@/ui';

/*
 * The Privacy Center states only what is true of this build; update it in the same change as any
 * behaviour it describes. Each feature that sends something says, in one visible line, who receives
 * it, what is sent and what never is; the rest is one tap away under a disclosure.
 */

/** One fact per row: a title, its value when it has one, and a single line, read by VoiceOver as one element. */
function Row({ title, value, children }: { title: string; value?: string; children: string }) {
  return (
    <View accessible accessibilityLabel={`${title}${value === undefined ? '' : `, ${value}`}. ${children}`} style={styles.row}>
      <View style={styles.rowTop}>
        <Text variant="heading" style={styles.rowTitle}>
          {title}
        </Text>
        {value !== undefined ? <Text variant="muted">{value}</Text> : null}
      </View>
      <Text variant="muted">{children}</Text>
    </View>
  );
}

/** Rows inside a card, divided by hairlines (HIG Lists and tables: a grouped list). */
function Rows({ children }: { children: ReactNode[] }) {
  return (
    <CardContent style={styles.rows}>
      {children.map((child, i) => (
        <View key={i}>
          {i > 0 ? <Separator /> : null}
          {child}
        </View>
      ))}
    </CardContent>
  );
}

/** What never leaves: where the memory lives and how conclusions are reached. */
function OnThisIPhone() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stays on this iPhone</CardTitle>
      </CardHeader>
      <Rows>
        <Row title="Memory">Purchases, routines and their evidence. Sent to no one, us and merchants included.</Row>
        <Row title="Backups">Not in iCloud or computer backups, so not restored on a new iPhone.</Row>
        <Row title="Conclusions">Fixed rules, never a language model. Deleting a purchase removes what came from it.</Row>
        <Row title="Fictional example">Coffee Lab is stored apart and never changes your memory.</Row>
      </Rows>
    </Card>
  );
}

/**
 * Visit recording: on or off, what leaves the iPhone and to whom, and the way to change it
 * (docs/visits-design.md 5.3, docs/place-lookup-design.md 7, docs/places-map-design.md 5).
 */
function Visits() {
  const router = useRouter();
  const { visitCount, setPlaceLookup, setMap } = useLifeGraph();
  const { enabled } = OxLocation.status();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Visits</CardTitle>
        <CardDescription>{`${enabled ? 'On' : 'Off'} · ${visitCount} ${visitCount === 1 ? 'visit' : 'visits'} recorded`}</CardDescription>
      </CardHeader>
      <Rows>
        <SwitchRow
          label="Name nearby shops"
          value={OxPlaces.enabled()}
          onValueChange={setPlaceLookup}
          hint="Sends each new visit position to Apple Maps to name the shops near it">
          Sends one position per visit, and nothing else, to Apple Maps. Never when, how long or what you bought.
        </SwitchRow>
        <SwitchRow label="Show the map" value={OxPlaces.mapEnabled()} onValueChange={setMap} hint="Shows your places on an Apple map on home">
          Loads map images from Apple for the area on screen. Your places are pinned on this iPhone.
        </SwitchRow>
        <FindKeyPlaces />
      </Rows>
      <CardContent>
        <Disclosure label="What Apple sees, what OX keeps">
          <Text variant="muted">
            Apple can see your iPhone was near a visit’s position, and roughly which area the map shows. Your places’ names and visits are never sent, and OX
            sends a position nowhere else.
          </Text>
          <Text variant="muted">
            Recording needs Always and Precise location. OX keeps each position on this iPhone and learns where a place is after two Apple Pay purchases there
            during visits. A visit never changes a routine.
          </Text>
          <Text variant="muted">
            A visit near none of your places and made during no purchase is deleted after 30 days, every visit after a year. Delete all visits removes them at
            once.
          </Text>
        </Disclosure>
      </CardContent>
      <CardFooter>
        <Button variant="secondary" onPress={() => router.push('/visit-setup')}>
          Visit recording
        </Button>
      </CardFooter>
    </Card>
  );
}

/** How purchases reach OX, including the one remote link the app opens (AGENTS.md guardrail 5). */
function Sources() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Purchases</CardTitle>
      </CardHeader>
      <Rows>
        <Row title="Apple Pay">Your Shortcuts automation passes the merchant and amount, never the card name.</Row>
        <Row title="Ready-made shortcut">Opens Apple’s iCloud link in Shortcuts, which downloads it. OX sends nothing.</Row>
        <Row title="Bank text messages">Your Message automation passes each one. OX reads it on this iPhone, then removes it.</Row>
      </Rows>
      <CardContent>
        <Disclosure label="When recording starts">
          <Text variant="muted">
            Recording starts only when you set up an automation, and only from then on. A purchase from a bank message is stored at lower confidence than
            Apple Pay.
          </Text>
          <Text variant="muted">A new place counts toward a routine only after you confirm it. “Not a place I shop” deletes its purchases.</Text>
        </Disclosure>
      </CardContent>
    </Card>
  );
}

/** Lead delivery is not connected (docs/lead-delivery-plan.md): say so, and what any future send needs. */
function Offers() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Partner offers</CardTitle>
        <CardDescription>Nothing is sent</CardDescription>
      </CardHeader>
      <CardContent>
        <Text>Subscribing is saved on this iPhone. Any future delivery to a partner asks you to approve the exact text first.</Text>
      </CardContent>
    </Card>
  );
}

const MODEL_STATUS: Record<ModelAvailability, string> = {
  available: 'On',
  notEnabled: 'Off on this iPhone · standard answers, bank messages unread',
  modelNotReady: 'Getting ready · standard answers until then',
  deviceNotEligible: 'Not supported on this iPhone · standard answers',
  modelMissing: 'Not in this build · standard answers',
  unavailable: 'Unavailable right now · standard answers',
  unsupported: 'Needs a newer iOS · standard answers',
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
      <CardContent>
        <Text>Runs on this iPhone, from the facts the fixed rules found.</Text>
        <Disclosure label="How answers are checked">
          <Text variant="muted">
            Every number and place in an answer must come from those facts, or OX gives its standard answer. Bank text messages are read the same way, on this
            iPhone.
          </Text>
        </Disclosure>
      </CardContent>
    </Card>
  );
}

function OxNotifications() {
  const { notifications, setNotifications } = useLifeGraph();
  const [busy, setBusy] = useState(false);
  const denied = notifications.authorization === 'denied';
  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await setNotifications(on);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardContent>
        <SwitchRow
          label="Notifications from OX"
          value={notifications.enabled}
          disabled={busy || (denied && !notifications.enabled)}
          onValueChange={(on) => void toggle(on)}>
          {denied ? 'Blocked in iPhone Settings. Posted by this iPhone, never through a push server.' : 'Posted by this iPhone, never through a push server.'}
        </SwitchRow>
        <Disclosure label="When OX writes">
          <Text variant="muted">
            OX writes when a routine changes and once a week, from fixed rules. Its messages are deleted with the purchases they rely on. You can reply from a
            notification.
          </Text>
          <Text variant="muted">To hide message text on the lock screen, set Show Previews to When Unlocked or Never.</Text>
          <View style={styles.inline}>
            <Button size="sm" variant="secondary" onPress={() => void Linking.openSettings()} accessibilityHint="Opens OX in the Settings app">
              Open Settings
            </Button>
          </View>
        </Disclosure>
      </CardContent>
      {denied ? (
        <CardFooter>
          <Button variant="secondary" onPress={() => void Linking.openSettings()} accessibilityHint="Opens OX in the Settings app">
            Open Settings
          </Button>
        </CardFooter>
      ) : null}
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
      <DetailHeader glyph="OX" title="Your memory stays on this iPhone" />
      <OnThisIPhone />
      <SectionHeader title="What goes where" />
      <Visits />
      <Sources />
      <Offers />
      <SectionHeader title="OX" />
      <OxIntelligence />
      <OxNotifications />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[8], gap: spacing[4] },
  rows: { gap: 0 },
  row: { gap: 2, paddingVertical: spacing[3] },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', gap: spacing[3] },
  rowTitle: { flex: 1 },
  inline: { flexDirection: 'row' },
});
