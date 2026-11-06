import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition, useReducedMotion } from 'react-native-reanimated';

import { AnswerRow } from '@/components/key-place-question';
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
 * places OX found near it, each opening its own page. Forget this deletes the answer and nothing
 * derived from it remains; home asks again only after a newer purchase nearby. Unanswered, the page asks the same one-tap question
 * as home.
 */
export default function KeyPlaceDetail() {
  const theme = useTheme();
  const router = useRouter();
  const reduced = useReducedMotion();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { keyPlaces, answerKeyPlace, forgetKeyPlace, memoryParams } = useLifeGraph();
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

      {keyPlace.answer === null ? (
        <Animated.View exiting={FadeOut.duration(150)} style={styles.ask}>
          <Text variant="heading" style={styles.center}>
            Do you spend time there?
          </Text>
          <AnswerRow
            keyPlace={keyPlace}
            deferrable={false}
            onAnswer={(answer) => answerKeyPlace(keyPlace.id, answer)}
          />
        </Animated.View>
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
  ask: { gap: spacing[3] },
  rows: { gap: 0 },
  center: { textAlign: 'center' },
});
