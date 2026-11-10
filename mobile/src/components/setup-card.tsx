import { useRouter, type Href } from 'expo-router';
import { StyleSheet } from 'react-native';

import type { StepState } from '@/core/setup';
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
  const { mode, setup: steps } = useLifeGraph();
  // Computed on every render: home re-renders when the app returns from Settings or a setup sheet.
  if (mode !== 'personal' || steps === null || steps.complete) return null;

  const rows: Step[] = [
    {
      title: 'Apple Pay recording',
      route: '/wallet-setup',
      state: steps.applePay.state,
      todo: 'A Shortcuts automation hands each Apple Pay purchase to OX. About a minute.',
      done: 'On · purchases are reaching OX.',
      attention: steps.applePay.line ?? undefined,
    },
    {
      title: 'Visit recording',
      route: '/visit-setup',
      state: steps.visits.state,
      todo: 'iOS tells OX where you stay, so it can learn where your places are.',
      done: 'On · recording visits on this iPhone.',
      attention: steps.visits.line ?? undefined,
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Set up OX</CardTitle>
        <CardDescription>{`${steps.working} of ${steps.total} working · nothing leaves this iPhone`}</CardDescription>
      </CardHeader>
      <CardContent style={styles.content}>
        <Progress value={steps.working / steps.total} label={`Setup: ${steps.working} of ${steps.total} steps working`} />
        {rows.map((row, i) => (
          <Item key={row.title}>
            {i > 0 ? <Separator /> : null}
            <ItemContent>
              <ItemTitle>{row.title}</ItemTitle>
              <ItemDescription>{row.state === 'working' ? row.done : row.state === 'notWorking' ? (row.attention ?? row.todo) : row.todo}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button size="sm" variant={row.state === 'working' ? 'secondary' : 'default'} onPress={() => router.push(row.route)}>
                {row.state === 'working' ? 'Review' : row.state === 'notWorking' ? 'Fix' : 'Set up'}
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
