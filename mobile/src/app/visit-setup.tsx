import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert as NativeAlert, AppState, Linking, ScrollView, StyleSheet } from 'react-native';

import { formatDate } from '@/core/presentation';
import { OxLocation, type VisitStatus } from '@/platform/visits';
import { useLifeGraph } from '@/state/life-graph';
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Hero, Monogram, Text, haptic, spacing, useTheme } from '@/ui';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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

export default function VisitSetup() {
  const theme = useTheme();
  const { visitCount, deleteAllVisits, reload } = useLifeGraph();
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
      <Hero>
        <Monogram label="OX" size={44} inverted />
        <Text variant="title" inverted>
          Learn the places you go
        </Text>
        <Text variant="muted" inverted>
          iOS tells OX when you stay somewhere for a while. OX will match visits with your Apple Pay purchases to learn where your places are. Visits stay on this iPhone.
        </Text>
      </Hero>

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
            <Button variant={step === 'needsAlways' ? 'outline' : 'default'} onPress={openSettings}>
              Open Settings
            </Button>
          ) : null}
          {step === 'recording' ? (
            <Button variant="outline" onPress={turnOff}>
              Turn off visit recording
            </Button>
          ) : null}
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What OX never does</CardTitle>
        </CardHeader>
        <CardContent>
          <CardDescription>
            OX rounds each position to about 10 metres before saving it and never sends it anywhere. It never looks up place names or shows maps, because that would contact Apple’s servers. Visits are deleted after a year, or whenever you choose.
          </CardDescription>
        </CardContent>
      </Card>

      {visitCount > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{`${plural(visitCount, 'visit')} in your memory`}</CardTitle>
          </CardHeader>
          <CardFooter>
            <Button variant="outline" onPress={confirmDelete} accessibilityHint="Asks before deleting every visit">
              Delete all visits
            </Button>
          </CardFooter>
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5], gap: spacing[4] },
  footer: { flexDirection: 'column', alignItems: 'stretch', gap: spacing[2] },
});
