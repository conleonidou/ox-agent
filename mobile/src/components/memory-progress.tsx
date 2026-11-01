import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { formatDate } from '@/core/presentation';
import { useLifeGraph } from '@/state/life-graph';
import { Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Separator, Text, spacing } from '@/ui';

/**
 * "Building your memory": how personal memory is growing from Apple Pay purchases, with new places
 * to confirm. Everything is counted on this iPhone.
 */
export function MemoryProgressCard() {
  const router = useRouter();
  const { progress, confirmPlace, dismissPlace } = useLifeGraph();
  if (progress === null) return null;
  const { purchases, lastPurchaseMillis, newPlaces, learning, routineAfter } = progress;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Building your memory</CardTitle>
        <CardDescription>
          {purchases === 0
            ? 'No Apple Pay purchases recorded yet. Set up the Wallet automation once and each new purchase is added here.'
            : `${purchases} Apple Pay ${purchases === 1 ? 'purchase' : 'purchases'} recorded · last ${formatDate(lastPurchaseMillis!)}`}
        </CardDescription>
      </CardHeader>
      {newPlaces.length > 0 ? (
        <>
          <Separator />
          <CardContent>
            <Text variant="heading">New places</Text>
            <Text variant="muted">Confirm a place once and its purchases start building a routine.</Text>
          </CardContent>
          {newPlaces.map((place) => (
            <CardContent key={place.normalizedName} style={styles.place}>
              <Text>{place.displayName}</Text>
              <Text variant="muted">{`${place.purchases} ${place.purchases === 1 ? 'purchase' : 'purchases'} · last ${formatDate(place.lastSeenMillis)}`}</Text>
              <View style={styles.row}>
                <Button
                  variant="secondary"
                  onPress={() => confirmPlace(place.normalizedName, place.displayName)}
                  accessibilityLabel={`I shop at ${place.displayName}`}>
                  I shop here
                </Button>
                <Button
                  variant="ghost"
                  onPress={() => dismissPlace(place.normalizedName)}
                  accessibilityLabel={`${place.displayName} is not a place I shop; delete its purchases`}>
                  Not a place I shop
                </Button>
              </View>
            </CardContent>
          ))}
        </>
      ) : null}
      {learning.length > 0 ? (
        <>
          <Separator />
          <CardContent>
            <Text variant="heading">Learning</Text>
            {learning.map((m) => (
              <Text key={m.merchantId} variant="muted">
                {`${m.name}: ${m.purchases} ${m.purchases === 1 ? 'purchase' : 'purchases'} so far; a routine needs about ${routineAfter} at a steady pace`}
              </Text>
            ))}
          </CardContent>
        </>
      ) : null}
      <CardFooter style={styles.footer}>
        {purchases === 0 ? (
          <Button onPress={() => router.push('/wallet-setup')}>Set up Apple Pay recording</Button>
        ) : (
          <Button variant="outline" onPress={() => router.push('/wallet-setup')}>
            Apple Pay recording
          </Button>
        )}
        <Badge variant="outline">From setup onward</Badge>
        <Text variant="muted">iPhone does not let apps read earlier purchases or messages, so memory starts when recording starts.</Text>
      </CardFooter>
    </Card>
  );
}

const styles = StyleSheet.create({
  place: { gap: spacing[1] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2], alignItems: 'center' },
  footer: { flexDirection: 'column', gap: spacing[2], alignItems: 'flex-start' },
});
