import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert as NativeAlert, AppState, Linking, ScrollView, StyleSheet } from 'react-native';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';

import { visitStay, visitWhen } from '@/components/visit-time';
import { formatDate } from '@/core/presentation';
import { nearLine } from '@/core/visits';
import { OxPlaces } from '@/platform/places';
import { OxLocation, type VisitStatus } from '@/platform/visits';
import { useLifeGraph } from '@/state/life-graph';
import type { StoredVisit } from '@/data/visits';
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
  EASE_OUT,
  Elevated,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Separator,
  Text,
  haptic,
  spacing,
  useTheme,
} from '@/ui';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A deleted visit fades out and the rows below close the gap, as on Home. */
const ROW_EXIT = FadeOut.duration(150);
const ROW_REFLOW = LinearTransition.duration(200).easing(EASE_OUT);

/**
 * Where a visit was (docs/place-lookup-design.md, section 5): "At" only when an Apple Pay purchase
 * during the visit confirms the shop, otherwise the shops near it.
 */
function placeLine(visit: StoredVisit): string {
  if (visit.shop !== null) return `At ${visit.shop.name} · paid there with Apple Pay`;
  if (visit.places === null) return `Position within about ${visit.accuracyM} m`;
  return nearLine(visit.places) ?? `No shops found nearby · within about ${visit.accuracyM} m`;
}

/** What the sheet shows for the current permission and recording state (docs/visits-design.md, 5.1). */
type Step = 'start' | 'needsAlways' | 'needsPrecise' | 'blocked' | 'ready' | 'recording';

function stepOf(s: VisitStatus): Step {
  if (s.authorization === 'denied' || s.authorization === 'restricted') return 'blocked';
  if (s.authorization === 'notDetermined') return 'start';
  if (s.authorization === 'whenInUse') return 'needsAlways';
  if (!s.precise) return 'needsPrecise';
  return s.enabled ? 'recording' : 'ready';
}

const COPY: Record<Step, { title: string; body: string }> = {
  start: { title: 'Visit recording is off', body: 'iOS asks twice. Choose Always the second time.' },
  needsAlways: { title: 'OX needs Always', body: 'Without it, iOS can’t report visits.' },
  needsPrecise: { title: 'Turn on Precise Location', body: 'Without it, visits are too rough to tell shops apart.' },
  blocked: { title: 'Location is off for OX', body: 'Settings › Location › Always, with Precise Location.' },
  ready: { title: 'Ready to record', body: 'Location is set up.' },
  recording: { title: 'Recording visits', body: 'iOS tells OX when you stay somewhere a few minutes.' },
};

/** A sheet over home, so its surfaces take Dark Mode's elevated set. */
export default function VisitSetup() {
  return (
    <Elevated>
      <VisitRecording />
    </Elevated>
  );
}

function VisitRecording() {
  const theme = useTheme();
  const { visitCount, recentVisits, deleteVisit, deleteAllVisits, setPlaceLookup, setMap, reload } = useLifeGraph();
  // Read on every render: the life graph reloads after the switch changes.
  const naming = OxPlaces.enabled();
  const mapOn = OxPlaces.mapEnabled();
  const [status, setStatus] = useState<VisitStatus>(() => OxLocation.status());
  // Set by a tap on Turn on or Continue: recording starts as soon as iOS reports Always and
  // Precise Location, whenever that is (after a prompt, or back from Settings).
  const wantsOn = useRef(false);
  const refresh = useCallback(() => {
    const now = OxLocation.status();
    if (wantsOn.current && now.authorization === 'always' && now.precise && !now.enabled) {
      wantsOn.current = false;
      OxLocation.start();
      haptic.commit();
      setStatus({ ...now, enabled: true });
    } else {
      setStatus(now);
    }
    reload();
  }, [reload]);

  // Back from Settings: read the permission again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const step = stepOf(status);

  const turnOn = async () => {
    wantsOn.current = true;
    let authorization = status.authorization;
    if (authorization === 'notDetermined') authorization = await OxLocation.requestWhenInUse();
    if (authorization === 'whenInUse') await OxLocation.requestAlways();
    refresh();
  };

  const confirmDelete = () =>
    NativeAlert.alert(
      'Delete all visits?',
      `${plural(visitCount, 'visit')} will be deleted and recording stops. This can’t be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: () => {
            haptic.remove();
            deleteAllVisits();
            refresh();
          },
        },
      ],
    );

  const turnOff = () =>
    NativeAlert.alert('Turn off visit recording?', 'Recorded visits stay until you delete them.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Turn off',
        onPress: () => {
          wantsOn.current = false;
          OxLocation.stop();
          refresh();
        },
      },
    ]);

  const openSettings = () => void Linking.openSettings();
  const copy = COPY[step];

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
      <DetailHeader glyph="OX" title="Learn the places you go">
        Visits stay on this iPhone.
      </DetailHeader>

      <Card>
        <CardHeader>
          <CardTitle>{copy.title}</CardTitle>
          <CardDescription>{copy.body}</CardDescription>
        </CardHeader>
        {step === 'recording' ? (
          <CardContent>
            <Text variant="muted">
              {status.lastVisitAt === null ? 'Last visit: none yet' : `Last visit: ${formatDate(status.lastVisitAt)}`}
            </Text>
          </CardContent>
        ) : null}
        <CardFooter style={styles.footer}>
          {step === 'start' || step === 'ready' ? <Button onPress={() => void turnOn()}>Turn on visit recording</Button> : null}
          {step === 'needsAlways' ? (
            <Button onPress={() => void turnOn()} accessibilityHint="Shows the iOS location request">
              Continue
            </Button>
          ) : null}
          {step === 'needsAlways' || step === 'needsPrecise' || step === 'blocked' ? (
            <Button variant={step === 'needsAlways' ? 'secondary' : 'default'} onPress={openSettings}>
              Open Settings
            </Button>
          ) : null}
          {step === 'recording' ? (
            <Button variant="secondary" onPress={turnOff}>
              Turn off visit recording
            </Button>
          ) : null}
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Name nearby shops</CardTitle>
          <CardDescription>{naming ? 'On' : 'Off'}</CardDescription>
        </CardHeader>
        <CardContent>
          <Text>Sends one position per visit, and nothing else, to Apple Maps. Never when, how long or what you bought.</Text>
          <Disclosure label="What Apple sees, what OX keeps">
            <Text variant="muted">
              Apple can see your iPhone was near that point. OX keeps each position on this iPhone and sends it nowhere else.
            </Text>
            <Text variant="muted">
              A visit near none of your places and made during no purchase is deleted after 30 days, every visit after a year, or whenever you choose.
            </Text>
          </Disclosure>
        </CardContent>
        <CardFooter>
          <Button
            variant="secondary"
            onPress={() => {
              haptic.commit();
              setPlaceLookup(!naming);
            }}
            accessibilityHint={naming ? 'Stops sending visit positions to Apple Maps' : 'Sends each new visit position to Apple Maps to name nearby shops'}>
            {naming ? 'Stop naming shops' : 'Name nearby shops'}
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Map</CardTitle>
          <CardDescription>{mapOn ? 'On' : 'Off'}</CardDescription>
        </CardHeader>
        <CardContent>
          <Text>Loads map images from Apple for the area on screen. Your places’ names and visits are never sent.</Text>
          <Disclosure label="What Apple sees">
            <Text variant="muted">
              Home shows your places on an Apple map once OX knows where they are. Apple can see roughly which area you’re looking at. Your places are pinned on
              this iPhone.
            </Text>
          </Disclosure>
        </CardContent>
        <CardFooter>
          <Button
            variant="secondary"
            onPress={() => {
              haptic.commit();
              setMap(!mapOn);
            }}
            accessibilityHint={mapOn ? 'Shows your places as a list, with no map loaded from Apple' : 'Shows your places on an Apple map on home'}>
            {mapOn ? 'Hide the map' : 'Show the map'}
          </Button>
        </CardFooter>
      </Card>

      {visitCount > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Recent visits</CardTitle>
            <CardDescription>{`${plural(visitCount, 'visit')} in your memory${visitCount > recentVisits.length ? ` · newest ${recentVisits.length}` : ''}`}</CardDescription>
          </CardHeader>
          <CardContent>
            {recentVisits.map((v, i) => (
              <Animated.View key={v.id} exiting={ROW_EXIT} layout={ROW_REFLOW}>
                {i > 0 ? <Separator /> : null}
                <Item>
                  <ItemContent>
                    <ItemTitle>{`${visitWhen(v.arrival)} · ${visitStay(v)}`}</ItemTitle>
                    <ItemDescription>{placeLine(v)}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        haptic.remove();
                        deleteVisit(v.id);
                      }}
                      accessibilityHint="Deletes this visit from your memory">
                      Delete
                    </Button>
                  </ItemActions>
                </Item>
              </Animated.View>
            ))}
          </CardContent>
          <CardFooter>
            <Button variant="secondary" onPress={confirmDelete} accessibilityHint="Asks before deleting every visit">
              Delete all visits
            </Button>
          </CardFooter>
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[8], gap: spacing[4] },
  footer: { flexDirection: 'column', alignItems: 'stretch', gap: spacing[2] },
});
