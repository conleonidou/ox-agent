import { useRouter, type Href } from 'expo-router';
import { StyleSheet } from 'react-native';

import { setupSteps, type StepState } from '@/core/setup/steps';
import { OxLocation } from '@/platform/visits';
import { useLifeGraph } from '@/state/life-graph';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Progress,
  Separator,
  spacing,
} from '@/ui';

type Step = { title: string; route: Href; state: StepState; todo: string; done: string; attention?: string };

/**
 * "Set up OX": the two ways OX learns, in order, until both are on. It sits at the top of personal
 * home and leaves once setup is complete; each step stays reachable from the home footer afterwards.
 */
export function SetupCard() {
  const router = useRouter();
  const { mode, progress, unread } = useLifeGraph();
  if (mode !== 'personal') return null;
  // Read on every render: home re-renders when the app returns from Settings or a setup sheet.
  const steps = setupSteps({ purchases: progress?.purchases ?? 0, unreadPurchases: unread.length, visits: OxLocation.status() });
  if (steps.complete) return null;

  const rows: Step[] = [
    {
      title: 'Apple Pay recording',
      route: '/wallet-setup',
      state: steps.applePay,
      todo: 'A Shortcuts automation hands each Apple Pay purchase to OX. About a minute.',
      done: 'On · purchases are reaching OX.',
    },
    {
      title: 'Visit recording',
      route: '/visit-setup',
      state: steps.visits,
      todo: 'iOS tells OX where you stay, so it can learn where your places are.',
      done: 'On · recording visits on this iPhone.',
      attention: 'Stopped · OX needs Always and Precise Location again.',
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Set up OX</CardTitle>
        <CardDescription>{`${steps.done} of ${steps.total} done · nothing leaves this iPhone`}</CardDescription>
      </CardHeader>
      <CardContent style={styles.content}>
        <Progress value={steps.done / steps.total} label={`Setup: ${steps.done} of ${steps.total} steps done`} />
        {rows.map((row, i) => (
          <Item key={row.title}>
            {i > 0 ? <Separator /> : null}
            <ItemContent>
              <ItemTitle>{row.title}</ItemTitle>
              <ItemDescription>{row.state === 'done' ? row.done : row.state === 'needsAttention' ? row.attention! : row.todo}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button size="sm" variant={row.state === 'done' ? 'secondary' : 'default'} onPress={() => router.push(row.route)}>
                {row.state === 'done' ? 'Review' : row.state === 'needsAttention' ? 'Fix' : 'Set up'}
              </Button>
            </ItemActions>
          </Item>
        ))}
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing[3] },
});
