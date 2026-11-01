import { useRouter } from 'expo-router';
import { Alert as NativeAlert, StyleSheet } from 'react-native';

import { formatDate } from '@/core/presentation';
import { useLifeGraph } from '@/state/life-graph';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Progress,
  Separator,
  Text,
  spacing,
} from '@/ui';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * "Building your memory": how personal memory is growing from Apple Pay purchases. New places wait
 * for the user's decision, each action states its consequence, and progress toward a routine is
 * shown against the engine's real threshold. Everything is counted on this iPhone.
 */
export function MemoryProgressCard() {
  const router = useRouter();
  const { progress, confirmPlace, dismissPlace } = useLifeGraph();
  if (progress === null) return null;
  const { purchases, lastPurchaseMillis, newPlaces, learning, routineAfter } = progress;
  if (purchases === 0) return null;

  const confirmDismiss = (normalizedName: string, displayName: string, count: number) =>
    NativeAlert.alert(
      `Forget ${displayName}?`,
      `${plural(count, 'purchase')} at this place will be deleted from your memory. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', onPress: () => dismissPlace(normalizedName) },
      ],
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Building your memory</CardTitle>
        <CardDescription>{`${plural(purchases, 'Apple Pay purchase')} recorded · last ${formatDate(lastPurchaseMillis!)}`}</CardDescription>
      </CardHeader>

      {newPlaces.length > 0 ? (
        <>
          <Separator />
          <CardContent>
            <Badge variant="default">{`${newPlaces.length} new ${newPlaces.length === 1 ? 'place' : 'places'} to confirm`}</Badge>
            <Text variant="muted">Your agent only learns from places you confirm, so it never guesses who you paid.</Text>
            {newPlaces.map((place) => (
              <Item key={place.normalizedName}>
                <ItemContent>
                  <ItemTitle>{place.displayName}</ItemTitle>
                  <ItemDescription>{`${plural(place.purchases, 'purchase')} · last ${formatDate(place.lastSeenMillis)}`}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    size="sm"
                    onPress={() => confirmPlace(place.normalizedName, place.displayName)}
                    accessibilityHint="Starts learning a routine from these purchases">
                    I shop here
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={() => confirmDismiss(place.normalizedName, place.displayName, place.purchases)}
                    accessibilityHint="Asks before deleting these purchases">
                    Not a place I shop
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </CardContent>
        </>
      ) : null}

      {learning.length > 0 ? (
        <>
          <Separator />
          <CardContent>
            <Text variant="heading">Learning</Text>
            {learning.map((m) => (
              <Item key={m.merchantId} style={styles.learning}>
                <ItemContent>
                  <ItemTitle>{m.name}</ItemTitle>
                  <ItemDescription>
                    {m.purchases >= routineAfter
                      ? 'Enough purchases; a routine appears once they follow a steady pace'
                      : `${m.purchases} of about ${routineAfter} purchases at a steady pace`}
                  </ItemDescription>
                </ItemContent>
                <Progress value={m.purchases / routineAfter} label={`${m.name}: ${m.purchases} of about ${routineAfter} purchases`} />
              </Item>
            ))}
          </CardContent>
        </>
      ) : null}

      <CardFooter style={styles.footer}>
        <Button size="sm" variant="ghost" onPress={() => router.push('/wallet-setup')}>
          Apple Pay recording settings
        </Button>
        <Text variant="muted">Recording started when you set it up; earlier purchases can’t be read on iPhone.</Text>
      </CardFooter>
    </Card>
  );
}

const styles = StyleSheet.create({
  learning: { gap: spacing[2] },
  footer: { flexDirection: 'column', alignItems: 'flex-start', gap: spacing[1] },
});
