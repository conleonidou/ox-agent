import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import type { IntelligenceEntry } from '@/core/model';
import { MemoryProgressCard } from '@/components/memory-progress';
import { analysisOf, formatConfidence, formatDate, formatInterval, recency, stateLabel, typeLabel } from '@/core/presentation';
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
  Separator,
  Text,
  spacing,
  useTheme,
} from '@/ui';

function RelationshipCard({ entry, onOpen }: { entry: IntelligenceEntry; onOpen: (merchantId: string) => void }) {
  const r = entry.relationship;
  const analysis = analysisOf({ merchantId: entry.merchant.id, relationship: r, events: entry.events });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Shows why the agent reached this conclusion"
      onPress={() => onOpen(entry.merchant.id)}
      style={({ pressed }) => pressed && styles.pressed}>
      <Card>
        <CardHeader>
          <CardTitle>{entry.merchant.displayName}</CardTitle>
          <Text variant="heading">{`${typeLabel(r.relationshipType)} · ${stateLabel(r.state)}`}</Text>
        </CardHeader>
        <Separator />
        <CardContent>
          <Text>{`${r.features.eventCount90d} purchases in the last 90 days`}</Text>
          <Text variant="muted">{`Last interaction: ${formatDate(r.lastSeenAtMillis)}`}</Text>
          <Text variant="muted">{`Gap at evaluation: ${recency(r)}`}</Text>
          <Text variant="muted">{`Usual interval: ${formatInterval(analysis?.expectedIntervalHours ?? null)}`}</Text>
          <Text variant="muted">{`Confidence: ${formatConfidence(r.confidence)} · heuristic`}</Text>
        </CardContent>
        <CardFooter>
          <Text variant="eyebrow">{`Evaluated ${formatDate(r.updatedAtMillis)}`}</Text>
        </CardFooter>
        <CardFooter>
          <Text variant="heading">Why this conclusion? →</Text>
        </CardFooter>
      </Card>
    </Pressable>
  );
}

function Header() {
  const router = useRouter();
  const { mode, entries, error, exploreSample, showPersonal, retry } = useLifeGraph();
  return (
    <View style={styles.header}>
      <View style={styles.intro}>
        <Text variant="eyebrow">Local memory</Text>
        <Text variant="title">What My Agent Knows</Text>
        <Text variant="muted">
          Your purchases, patterns and the evidence behind them stay on this iPhone. Nothing is sent anywhere.
        </Text>
      </View>
      <View style={styles.actions}>
        <Button onPress={() => router.push('/chat')}>Message your agent</Button>
        <Button variant="outline" onPress={() => router.push('/privacy')}>
          Privacy Center
        </Button>
      </View>
      {mode === 'sample' ? (
        <Card>
          <CardHeader>
            <Badge variant="secondary">Fictional</Badge>
            <CardTitle>Coffee Lab sample</CardTitle>
            <CardDescription>
              Fictional purchases · evaluated 27 March 2026. Kept separate from your personal memory.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button variant="secondary" onPress={showPersonal}>
              Back to my memory
            </Button>
          </CardFooter>
        </Card>
      ) : null}
      {mode === 'personal' ? <MemoryProgressCard /> : null}
      {error !== null ? (
        <View style={styles.intro}>
          <Text>{error}</Text>
          <Button onPress={retry}>Try again</Button>
        </View>
      ) : entries.length === 0 ? (
        <View style={styles.intro}>
          <Text variant="heading">No relationships yet</Text>
          <Text variant="muted">Relationships appear here when local purchase observations are available.</Text>
          {mode === 'personal' ? <Button onPress={exploreSample}>Explore Coffee Lab sample</Button> : null}
        </View>
      ) : null}
    </View>
  );
}

function Footer() {
  const { mode, entries, exploreSample } = useLifeGraph();
  if (mode !== 'personal' || entries.length === 0) return null;
  return (
    <View style={styles.footer}>
      <Button variant="outline" onPress={exploreSample}>
        Explore Coffee Lab sample
      </Button>
    </View>
  );
}

export default function Timeline() {
  const theme = useTheme();
  const router = useRouter();
  const { entries } = useLifeGraph();
  return (
    <FlashList
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      data={entries}
      keyExtractor={(entry) => entry.merchant.id}
      ListHeaderComponent={Header}
      ListFooterComponent={Footer}
      ItemSeparatorComponent={Gap}
      renderItem={({ item }) => (
        <RelationshipCard entry={item} onOpen={(merchantId) => router.push(`/relationship/${encodeURIComponent(merchantId)}`)} />
      )}
    />
  );
}

function Gap() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  content: { padding: spacing[5] },
  header: { gap: spacing[6], paddingBottom: spacing[6] },
  intro: { gap: spacing[2] },
  actions: { gap: spacing[3] },
  gap: { height: spacing[4] },
  footer: { paddingTop: spacing[6] },
  pressed: { opacity: 0.7 },
});
