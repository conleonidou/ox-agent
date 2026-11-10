import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { BottomBar, CardStack, Page, PageDots, PagedScreen, Pages, PageTitle, TopBar, TopCapsule, usePager } from '@/components/pages';
import { StateMark, StateSymbol, stateWord } from '@/components/setup-status';
import { ShortcutSteps } from '@/components/shortcut-steps';
import { useVisitRecording } from '@/components/visit-recording';
import { relativeWhen } from '@/components/visit-time';
import { NotificationStack } from '@/components/welcome-stacks';
import { formatAmount } from '@/core/presentation';
import type { SetupFix, SetupStepName, SetupSteps, StepState } from '@/core/setup';
import { OxPlaces } from '@/platform/places';
import { SHORTCUT_LINK } from '@/platform/shortcut-link';
import { useLifeGraph } from '@/state/life-graph';
import { Button, Card, CardContent, Footnote, LinkRow, Progress, Separator, Text, haptic, spacing } from '@/ui';

/**
 * Guided setup (docs/welcome-setup-design.md, section 4): one step per page, Apple Pay, Visits,
 * Notifications, then Done, with one goal at the top of each step: "OX is ready when Apple Pay and
 * visits are working." (W5). Each step's state comes from records on the iPhone (`setup` from the
 * life graph), read again on every return to the app and on every purchase the App Intent reports.
 *
 * The visits and notifications pages follow Apple's pre-alert rule until iOS has asked (W7; HIG
 * Privacy, pre-alert screens: "Include only one button, clearly opening the system alert" and
 * "Don't include additional actions"): one Continue, no Skip, and the page dots don't move past
 * them. The pages move by buttons only, so no swipe skips an alert. Back stays: it moves within setup.
 */
const ORDER = ['applePay', 'visits', 'notifications', 'done'] as const;
type PageName = (typeof ORDER)[number];

const TITLES: Readonly<Record<SetupStepName, string>> = { applePay: 'Apple Pay', visits: 'Visits', notifications: 'Notifications' };

const FIX_LABEL: Readonly<Record<SetupFix, string>> = {
  ADD_SHORTCUT: 'Add the Shortcut',
  OPEN_SHORTCUTS: 'Open Shortcuts',
  ASK_LOCATION: 'Continue',
  ASK_ALWAYS: 'Continue',
  START_RECORDING: 'Continue',
  ASK_NOTIFICATIONS: 'Continue',
  OPEN_SETTINGS: 'Open Settings',
};

const FIX_HINT: Partial<Record<SetupFix, string>> = {
  ADD_SHORTCUT: 'Opens the shortcut in the Shortcuts app; nothing is sent from OX',
  ASK_LOCATION: 'Shows the iOS location request',
  ASK_ALWAYS: 'Shows the iOS request for Always',
  ASK_NOTIFICATIONS: 'Shows the iOS notification request',
  OPEN_SETTINGS: 'Opens OX in the Settings app',
};

type Action = { label: string; onPress: () => void; hint?: string };

export default function Setup() {
  const router = useRouter();
  const { step } = useLocalSearchParams<{ step?: string }>();
  const initial = Math.max(0, ORDER.indexOf(step as PageName));
  const pager = usePager(ORDER.length, initial);
  const { setup, notifications, setNotifications, dismissApplePayQuiet } = useLifeGraph();
  const visits = useVisitRecording();
  // iOS shows the Always request once; after it, Continue can only lead to Settings.
  const [askedAlways, setAskedAlways] = useState(false);
  const [busy, setBusy] = useState(false);

  // The change to Working is confirmed with the success haptic (HIG Feedback); the symbol cross-fades.
  const payState = setup?.applePay.state;
  const previous = useRef(payState);
  useEffect(() => {
    if (previous.current !== undefined && previous.current !== 'working' && payState === 'working') haptic.commit();
    previous.current = payState;
  }, [payState]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (setup === null) {
    return (
      <PagedScreen>
        <TopBar trailing={<TopCapsule label="Close" onPress={close} />} />
        <View style={styles.unreadable}>
          <Text variant="muted">OX couldn’t read its memory on this iPhone. Close and try again from home.</Text>
        </View>
      </PagedScreen>
    );
  }

  const page = ORDER[pager.index]!;
  const notificationsUnasked = notifications.authorization === null || notifications.authorization === 'notDetermined';
  const preAlert = (name: PageName) =>
    (name === 'visits' && setup.visits.stage === 'start') ||
    (name === 'notifications' && setup.notifications.state !== 'working' && notificationsUnasked);
  const next = () => pager.goTo(pager.index + 1);
  const move = (i: number) => {
    if (i > pager.index && preAlert(page)) return;
    pager.goTo(i);
  };

  const visitFix: SetupFix | null = setup.visits.stage === 'needsAlways' && askedAlways ? 'OPEN_SETTINGS' : setup.visits.fix;
  const run = (fix: SetupFix) => {
    switch (fix) {
      case 'ADD_SHORTCUT':
        if (SHORTCUT_LINK !== null) void Linking.openURL(SHORTCUT_LINK);
        return;
      case 'OPEN_SHORTCUTS':
        void Linking.openURL('shortcuts://');
        return;
      case 'ASK_ALWAYS':
        setAskedAlways(true);
        void visits.turnOn();
        return;
      case 'ASK_LOCATION':
      case 'START_RECORDING':
        void visits.turnOn();
        return;
      case 'ASK_NOTIFICATIONS':
        setBusy(true);
        void setNotifications(true).finally(() => setBusy(false));
        return;
      case 'OPEN_SETTINGS':
        void Linking.openSettings();
        return;
    }
  };
  const fixAction = (fix: SetupFix): Action => ({ label: FIX_LABEL[fix], onPress: () => run(fix), hint: FIX_HINT[fix] });
  const nextAction: Action = { label: 'Next', onPress: next };

  /** The capsules under the dots for the current page: the fix first, then a way on where one is allowed. */
  const actions = (name: PageName): Action[] => {
    if (name === 'done') return [{ label: 'Done', onPress: close }];
    if (name === 'applePay') {
      const pay = setup.applePay;
      if (pay.state === 'working' || pay.fix === null) return [nextAction];
      const more: Action[] = [];
      if (pay.fix === 'ADD_SHORTCUT') more.push(fixAction('OPEN_SHORTCUTS'));
      if (pay.canDismiss) more.push({ label: 'I haven’t paid', onPress: dismissApplePayQuiet, hint: 'Hides this until the next purchase reaches OX' });
      return [fixAction(pay.fix), ...more];
    }
    const s = setup[name];
    const fix = name === 'visits' ? visitFix : s.fix;
    if (s.state === 'working' || fix === null) return [nextAction];
    return preAlert(name) ? [fixAction(fix)] : [fixAction(fix), nextAction];
  };

  const current = actions(page);

  return (
    <PagedScreen>
      <TopBar
        onBack={pager.index > 0 ? () => pager.goTo(pager.index - 1) : undefined}
        trailing={
          page === 'applePay' && setup.applePay.state !== 'working' ? (
            <TopCapsule label="Skip" onPress={next} hint="Moves on to visits; Apple Pay stays not working yet" />
          ) : null
        }
      />
      <Pages pager={pager} swipeable={false} initial={initial}>
        <Page width={pager.width} current={page === 'applePay'}>
          <Goal setup={setup} />
          <PageTitle
            title="Record Apple Pay purchases"
            line="A Shortcuts automation hands OX each purchase’s merchant and amount. Never the card name."
            current={page === 'applePay'}
          />
          <StatusCard state={setup.applePay.state} line={applePayLine(setup)} />
          <ShortcutSteps />
        </Page>

        <Page width={pager.width} current={page === 'visits'}>
          <Goal setup={setup} />
          <PageTitle
            title="Learn where your places are"
            line="iOS tells OX when you stay somewhere for a few minutes. Visits stay on this iPhone."
            current={page === 'visits'}
          />
          <StatusCard state={setup.visits.state} line={visitsLine(setup)} />
          {OxPlaces.enabled() ? (
            <Footnote>OX also asks Apple Maps to name the shops near each stop. You can turn this off in Visit recording.</Footnote>
          ) : null}
        </Page>

        <Page width={pager.width} current={page === 'notifications'}>
          <Goal setup={setup} />
          <CardStack active={page === 'notifications'}>
            <NotificationStack />
          </CardStack>
          <PageTitle title="Hear when a routine changes" line="Posted by this iPhone, never through a server." current={page === 'notifications'} />
          <StatusCard state={setup.notifications.state} line={setup.notifications.line} />
        </Page>

        <Page width={pager.width} current={page === 'done'}>
          <PageTitle
            title={setup.complete ? 'OX is ready' : 'Almost ready'}
            line="Pay as usual. Places appear on home after your first purchase."
            current={page === 'done'}
          />
          <Card>
            <CardContent style={styles.rows}>
              {(['applePay', 'visits', 'notifications'] as const).map((name, i) => (
                <View key={name}>
                  {i > 0 ? <Separator /> : null}
                  <DoneRow title={TITLES[name]} state={setup[name].state} onOpen={() => pager.goTo(i)} />
                </View>
              ))}
            </CardContent>
          </Card>
        </Page>
      </Pages>
      <BottomBar>
        <PageDots index={pager.index} count={ORDER.length} onChange={move} />
        {current.map((action, i) => (
          <Button
            key={action.label}
            variant={i === 0 ? 'default' : 'secondary'}
            disabled={busy}
            onPress={action.onPress}
            accessibilityHint={action.hint}>
            {action.label}
          </Button>
        ))}
      </BottomBar>
    </PagedScreen>
  );
}

/** The one goal, and how far it is: "1 of 2 working". Notifications don't count (W5). */
function Goal({ setup }: { setup: SetupSteps }) {
  return (
    <View style={styles.goal}>
      <Text variant="muted">OX is ready when Apple Pay and visits are working.</Text>
      <Progress value={setup.working / setup.total} label={`Setup: ${setup.working} of ${setup.total} working`} />
      <Text variant="footnote" accessibilityElementsHidden importantForAccessibility="no">
        {`${setup.working} of ${setup.total} working`}
      </Text>
    </View>
  );
}

/** The step's state, one line saying why, read by VoiceOver as one element. */
function StatusCard({ state, line }: { state: StepState; line: string | null }) {
  return (
    <Card accessible accessibilityLabel={line === null ? stateWord(state) : `${stateWord(state)}. ${line}`}>
      <CardContent>
        <StateMark state={state} />
        {line !== null ? <Text variant="muted">{line}</Text> : null}
      </CardContent>
    </Card>
  );
}

/** Done's rows: a step that works is a plain row; one that doesn't opens its page. */
function DoneRow({ title, state, onOpen }: { title: string; state: StepState; onOpen: () => void }) {
  const leading = <StateSymbol state={state} />;
  if (state !== 'working') {
    return <LinkRow title={title} description={stateWord(state)} leading={leading} onPress={onOpen} accessibilityHint="Opens this step" />;
  }
  return (
    <View accessible accessibilityLabel={`${title}. ${stateWord(state)}`} style={styles.doneRow}>
      {leading}
      <View style={styles.doneText}>
        <Text variant="heading">{title}</Text>
        <Text variant="muted">{stateWord(state)}</Text>
      </View>
    </View>
  );
}

/** "First purchase: Coral - Ps54 · €20.00 · today at 13:05" once Apple Pay works, otherwise the step's own line. */
function applePayLine(setup: SetupSteps): string | null {
  const pay = setup.applePay;
  if (pay.state !== 'working') return pay.line;
  const first = pay.firstPurchase;
  if (first === null) return null;
  return `First purchase: ${first.merchant} · ${formatAmount(first.amountMinor, first.currency)} · ${relativeWhen(first.atMillis)}`;
}

function visitsLine(setup: SetupSteps): string | null {
  const v = setup.visits;
  if (v.stage !== 'recording') return v.line;
  return v.lastVisitAt === null ? 'No stop recorded yet' : `Last stop recorded: ${relativeWhen(v.lastVisitAt)}`;
}

const styles = StyleSheet.create({
  unreadable: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing[5] },
  goal: { gap: spacing[2] },
  rows: { gap: 0 },
  doneRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3] },
  doneText: { flex: 1, gap: 2 },
});
