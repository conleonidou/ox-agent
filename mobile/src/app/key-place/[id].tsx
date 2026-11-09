import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, LinearTransition, useReducedMotion } from 'react-native-reanimated';

import { useLifeGraph } from '@/state/life-graph';
import {
  Button,
  Card,
  CardContent,
  DetailHeader,
  EASE_OUT,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  LinkRow,
  Monogram,
  PressableScale,
  Separator,
  Text,
  haptic,
  initial,
  spacing,
  useTheme,
} from '@/ui';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The line under the key place's name: what the person said, else what OX knows. */
function standing(answer: 'YES' | 'NO' | null, places: number, purchases: number): string {
  if (answer === 'YES') return 'A place you spend time';
  if (answer === 'NO') return 'You said you don’t spend time here';
  return `Near ${places === 1 ? 'one of your places' : `${places} of your places`} · ${plural(purchases, 'purchase')}`;
}

/**
 * A key place (docs/key-places-design.md, section 6): the landmark, the person's answer, and the
 * places OX found near it, each opening its own page. An information page: OX asks its question in
 * the chat, so while one is open a quiet line leads there. Forget this deletes the answer and nothing
 * derived from it remains; OX asks again only after a newer purchase nearby.
 */
export default function KeyPlaceDetail() {
  const theme = useTheme();
  const router = useRouter();
  const reduced = useReducedMotion();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { keyPlaces, openQuestions, forgetKeyPlace, memoryParams } = useLifeGraph();
  const keyPlace = keyPlaces.find((k) => k.id === id);
  const layout = reduced ? undefined : LinearTransition.duration(220).easing(EASE_OUT);

  if (keyPlace === undefined) {
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
        <Empty>
          <EmptyHeader>
            <EmptyMedia label="OX" />
            <EmptyTitle>No longer in your memory</EmptyTitle>
            <EmptyDescription>Its places may have been removed.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="secondary" onPress={() => router.back()}>
              Go back
            </Button>
          </EmptyContent>
        </Empty>
      </ScrollView>
    );
  }

  const name = keyPlace.landmark.name;
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
      <Animated.View key={keyPlace.answer ?? 'open'} entering={FadeIn.duration(200)}>
        <DetailHeader glyph={initial(name)} title={name}>
          {standing(keyPlace.answer, keyPlace.places.length, keyPlace.purchases)}
        </DetailHeader>
      </Animated.View>

      {openQuestions.some((q) => q.about === 'key-place' && q.keyPlaceId === keyPlace.id) ? (
        <PressableScale
          style={styles.toChat}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="OX asked about this in the chat"
          accessibilityHint="Opens the conversation"
          onPress={() => router.push({ pathname: '/chat', params: memoryParams })}>
          <Text variant="muted" style={styles.center}>
            OX asked about this in the chat
          </Text>
          <Text variant="muted" style={styles.chevron} importantForAccessibility="no" accessibilityElementsHidden>
            ›
          </Text>
        </PressableScale>
      ) : null}

      <Animated.View layout={layout}>
        {keyPlace.places.length > 0 ? (
          <Card>
            <CardContent style={styles.rows}>
              {keyPlace.places.map((place, i) => (
                <View key={place.merchantId}>
                  {i > 0 ? <Separator /> : null}
                  <LinkRow
                    title={place.name}
                    leading={<Monogram label={initial(place.name)} />}
                    accessibilityHint="Opens this place"
                    onPress={() => router.push({ pathname: '/relationship/[merchantId]', params: { merchantId: place.merchantId, ...memoryParams } })}
                  />
                </View>
              ))}
            </CardContent>
          </Card>
        ) : (
          <Text variant="muted" style={styles.center}>
            None of your places are near it now.
          </Text>
        )}
      </Animated.View>

      {keyPlace.answer !== null ? (
        <Animated.View layout={layout} entering={FadeIn.duration(200)}>
          <Button
            variant="secondary"
            onPress={() => {
              haptic.remove();
              forgetKeyPlace(keyPlace.id);
            }}
            accessibilityHint="Deletes your answer">
            Forget this
          </Button>
        </Animated.View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[8], gap: spacing[5] },
  // A 44 pt row around the one quiet line, centred under the header.
  toChat: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[1] },
  chevron: { fontSize: 18, lineHeight: 20 },
  rows: { gap: 0 },
  center: { textAlign: 'center' },
});
