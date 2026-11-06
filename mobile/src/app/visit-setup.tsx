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
  start: { title: 'Visit recording is off', body: 'iOS asks twice: first While Using the App, then Always. OX needs Always to note a visit when it isn’t open.' },
  needsAlways: {
    title: 'OX needs Always',
    body: 'With While Using only, iOS can’t tell OX about visits. Allow Always, or in Settings choose Location › Always.',
  },
  needsPrecise: {
    title: 'Turn on Precise Location',
    body: 'Without it, iOS reports visits to within a few kilometres, too rough to tell shops apart. In Settings, choose Location and turn on Precise Location.',
  },
  blocked: { title: 'Location is off for OX', body: 'In Settings, choose Location › Always and turn on Precise Location.' },
  ready: { title: 'Ready to record', body: 'Location is set up. Turn on visit recording to start.' },
  recording: { title: 'Recording visits', body: 'iOS tells OX when you stay somewhere for a few minutes.' },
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
  // Set by a tap on Turn on or Allow Always: recording starts as soon as iOS reports Always and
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
      `${plural(visitCount, 'visit')} will be deleted from your memory, and recording stops. This cannot be undone.`,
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
    NativeAlert.alert('Turn off visit recording?', 'OX stops noting visits. Visits already recorded stay until you delete them.', [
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
        iOS tells OX when you stay somewhere for a while. OX will match visits with your Apple Pay purchases to learn where your places are. Visits stay on this iPhone.
      </DetailHeader>

      <Card>
        <CardHeader>
          <CardTitle>{copy.title}</CardTitle>
          <CardDescription>{copy.body}</CardDescription>
        </CardHeader>
        {step === 'recording' ? (
          <CardContent>
            <Text variant="muted">
              {status.lastVisitAt === null ? 'Last visit received: none yet' : `Last visit received: ${formatDate(status.lastVisitAt)}`}
            </Text>
          </CardContent>
        ) : null}
        <CardFooter style={styles.footer}>
          {step === 'start' || step === 'ready' ? <Button onPress={() => void turnOn()}>Turn on visit recording</Button> : null}
          {step === 'needsAlways' ? <Button onPress={() => void turnOn()}>Allow Always</Button> : null}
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
          <CardTitle>What leaves this iPhone</CardTitle>
          <CardDescription>{`Name nearby shops · ${naming ? 'On' : 'Off'}`}</CardDescription>
        </CardHeader>
        <CardContent>
          <CardDescription>
            OX keeps the position iOS reports for each visit on this iPhone. To name the shops nearby, OX sends that one position, and nothing else, to Apple Maps. Apple can see your iPhone was near that point; it doesn’t learn when, for how long or what you bought. OX never sends a position anywhere else. A visit near none of your places and made during no purchase is deleted after 30 days, every visit after a year, or whenever you choose.
          </CardDescription>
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
          <CardDescription>{`Show the map · ${mapOn ? 'On' : 'Off'}`}</CardDescription>
        </CardHeader>
        <CardContent>
          <CardDescription>
            Home shows your places on an Apple map once OX knows where they are. To draw the map, iOS loads map images from Apple for the area on screen, so Apple can see roughly which area you’re looking at. Your places are pinned on this iPhone; their names and visits are never sent.
          </CardDescription>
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
