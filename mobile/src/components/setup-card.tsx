import { useRouter, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { StateSymbol } from '@/components/setup-status';
import type { ApplePayStep, SetupStepName, StepState, VisitsStep } from '@/core/setup';
import { useLifeGraph } from '@/state/life-graph';
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, LinkRow, Progress, Separator, spacing } from '@/ui';

type Row = { name: SetupStepName; title: string; review: Href; state: StepState; line: string };

/** One short line per row, led by the state's word, so the state never rests on the symbol alone. */
function applePayRow(step: ApplePayStep): string {
  if (step.reason === 'QUIET' && step.quiet !== null) return `No purchase has reached OX in ${step.quiet.days} days.`;
  if (step.state === 'working') return 'Working · purchases are reaching OX.';
  if (step.reason === 'UNREAD') return 'Not working · a purchase reached OX, but OX couldn’t read it.';
  return 'Not working yet · pay once with Apple Pay to check it.';
}

function visitsRow(step: VisitsStep): string {
  if (step.state === 'working') return 'Working · recording visits on this iPhone.';
  if (step.state === 'notWorking') return `Not working. ${step.line ?? ''}`.trim();
  return step.stage === 'ready' ? 'Not working yet · location is set up.' : 'Not working yet · iOS tells OX where you stay.';
}

/**
 * "Set up OX" on home (docs/welcome-setup-design.md, W9 and W10): Apple Pay and visits with their
 * state, until both work. Continue setup opens the guided setup at the first step that isn't
 * working; a row that isn't working opens its own step, and one that works opens its sheet to
 * review. When Apple Pay has gone quiet and visits work, the card comes back with that one row and
 * I haven't paid, which hides it until the next purchase reaches OX.
 */
export function SetupCard() {
  const router = useRouter();
  const { mode, setup: steps, dismissApplePayQuiet } = useLifeGraph();
  // Computed on every render: home re-renders when the app returns from Settings or a setup sheet.
  if (mode !== 'personal' || steps === null || steps.complete) return null;

  const quiet = steps.applePay.reason === 'QUIET';
  const quietOnly = quiet && steps.visits.state === 'working';
  const rows: Row[] = [
    { name: 'applePay', title: 'Apple Pay', review: '/wallet-setup', state: steps.applePay.state, line: applePayRow(steps.applePay) },
    { name: 'visits', title: 'Visits', review: '/visit-setup', state: steps.visits.state, line: visitsRow(steps.visits) },
  ];
  const shown = quietOnly ? rows.slice(0, 1) : rows;
  const open = (step: SetupStepName | 'done') => router.push({ pathname: '/setup', params: { step } });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{quietOnly ? 'Check Apple Pay' : 'Set up OX'}</CardTitle>
        <CardDescription>
          {quietOnly ? 'If you’ve paid with Apple Pay since, the OX automation may have stopped.' : `${steps.working} of ${steps.total} working`}
        </CardDescription>
      </CardHeader>
      <CardContent style={styles.content}>
        {quietOnly ? null : <Progress value={steps.working / steps.total} label={`Setup: ${steps.working} of ${steps.total} working`} />}
        <View>
          {shown.map((row, i) => (
            <View key={row.name}>
              {i > 0 ? <Separator /> : null}
              <LinkRow
                title={row.title}
                description={row.line}
                leading={<StateSymbol state={row.state} />}
                onPress={() => (row.state === 'working' ? router.push(row.review) : open(row.name))}
                accessibilityHint={row.state === 'working' ? 'Opens its settings to review' : 'Opens this step of the setup'}
              />
            </View>
          ))}
        </View>
      </CardContent>
      <CardFooter style={styles.footer}>
        <Button onPress={() => open(steps.firstNotWorking)}>{quietOnly ? 'Check Apple Pay' : 'Continue setup'}</Button>
        {quiet ? (
          <Button variant="secondary" onPress={dismissApplePayQuiet} accessibilityHint="Hides this until the next purchase reaches OX">
            I haven’t paid
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing[2] },
  footer: { flexDirection: 'column', alignItems: 'stretch', gap: spacing[2] },
});
