import { useRouter } from 'expo-router';
import { Alert as NativeAlert, StyleSheet } from 'react-native';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';

import { visitWhen } from '@/components/visit-time';
import { useLifeGraph } from '@/state/life-graph';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  EASE_OUT,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  PressableScale,
  Progress,
  Separator,
  SwipeAction,
  Text,
  haptic,
  spacing,
} from '@/ui';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * A row leaves in 150ms and the rows below close the gap in 200ms with a strong ease-out, so a
 * decision visibly lands instead of the list jumping (purpose: preventing a jarring change).
 * Built once at module scope; the card is not virtualized, so exits never replay on scroll.
 */
const ROW_EXIT = FadeOut.duration(150);
const ROW_REFLOW = LinearTransition.duration(200).easing(EASE_OUT);

/**
 * "Needs you": places seen for the first time wait for one decision. Decisions come before
 * information on the home screen, because they are the only thing here the agent cannot do alone.
 * Sliding a place left offers Dismiss, for a purchase that is yours but not a place to follow (a
 * vending machine): it keeps the purchase and asks again only after the next purchase there.
 */
export function NewPlacesCard() {
  const { progress, confirmPlace, dismissPlace, hidePlace } = useLifeGraph();
  if (progress === null || progress.newPlaces.length === 0) return null;
  const { newPlaces } = progress;

  const confirmDismiss = (normalizedName: string, displayName: string, count: number) =>
    NativeAlert.alert(
      `Forget ${displayName}?`,
      `${plural(count, 'purchase')} at this place will be deleted from your memory. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: () => {
            haptic.remove();
            dismissPlace(normalizedName);
          },
        },
      ],
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{newPlaces.length === 1 ? 'Do you shop here?' : 'Do you shop at these places?'}</CardTitle>
      </CardHeader>
      <CardContent>
        {newPlaces.map((place, i) => (
          <Animated.View key={place.normalizedName} exiting={ROW_EXIT} layout={ROW_REFLOW}>
            {i > 0 ? <Separator /> : null}
            <SwipeAction
              label="Dismiss"
              hint="Keeps the purchase and asks again after the next one here"
              onAction={() => {
                haptic.select();
                hidePlace(place.normalizedName);
              }}>
              <Item>
                <ItemContent
                  accessible
                  accessibilityActions={[{ name: 'dismiss', label: 'Dismiss' }]}
                  onAccessibilityAction={(e) => {
                    if (e.nativeEvent.actionName === 'dismiss') hidePlace(place.normalizedName);
                  }}>
                  <ItemTitle>{place.displayName}</ItemTitle>
                  <ItemDescription>{`${plural(place.purchases, 'purchase')} · last ${visitWhen(place.lastSeenMillis)}`}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    size="sm"
                    onPress={() => {
                      haptic.commit();
                      confirmPlace(place.normalizedName, place.displayName);
                    }}
                    accessibilityHint="Starts learning a routine from these purchases">
                    I shop here
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => confirmDismiss(place.normalizedName, place.displayName, place.purchases)}
                    accessibilityHint="Asks before deleting these purchases">
                    Not mine
                  </Button>
                </ItemActions>
              </Item>
            </SwipeAction>
          </Animated.View>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * Apple Pay purchases the core could not read, with the reason, so a wrongly wired automation is
 * visible instead of silently losing purchases. Nothing here is recorded; dismissing deletes it.
 */
export function UnreadPurchasesCard() {
  const router = useRouter();
  const { mode, unread, forgetUnread } = useLifeGraph();
  if (mode !== 'personal' || unread.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{`OX couldn’t read ${plural(unread.length, 'purchase')}`}</CardTitle>
        <CardDescription>Nothing was recorded. Check how your automation passes Merchant and Amount.</CardDescription>
      </CardHeader>
      <CardContent>
        {unread.map((p, i) => (
          <Animated.View key={p.id} exiting={ROW_EXIT} layout={ROW_REFLOW}>
            {i > 0 ? <Separator /> : null}
            <Item>
              <ItemContent>
                <ItemTitle>{`${p.merchant.trim() || 'No place name'} · ${p.amount.trim() || 'no amount'}`}</ItemTitle>
                <ItemDescription>{`${p.reason} · ${visitWhen(p.receivedAt)}`}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    haptic.remove();
                    forgetUnread(p.id);
                  }}
                  accessibilityHint="Deletes this unread purchase">
                  Dismiss
                </Button>
              </ItemActions>
            </Item>
          </Animated.View>
        ))}
      </CardContent>
      <CardFooter>
        <Button size="sm" variant="secondary" onPress={() => router.push('/wallet-setup')}>
          Apple Pay recording
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Quiet status at the end of the home screen: how memory is growing, with each confirmed place's
 * progress toward the engine's real routine threshold. Everything is counted on this iPhone.
 */
export function LearningCard() {
  const router = useRouter();
  const { progress } = useLifeGraph();
  if (progress === null || progress.purchases === 0) return null;
  const { purchases, lastPurchaseMillis, learning, routineAfter } = progress;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Building your memory</CardTitle>
        <CardDescription>{`${plural(purchases, 'Apple Pay purchase')} recorded · last ${visitWhen(lastPurchaseMillis!)}`}</CardDescription>
      </CardHeader>
      {learning.length > 0 ? (
        <CardContent style={styles.learning}>
          {learning.map((m) => (
            <Animated.View key={m.merchantId} layout={ROW_REFLOW}>
              <PressableScale
                style={styles.row}
                accessibilityRole="button"
                accessibilityHint="Shows what OX has seen so far"
                onPress={() => router.push(`/relationship/${encodeURIComponent(m.merchantId)}`)}>
                <ItemContent>
                  <ItemTitle>{m.name}</ItemTitle>
                  <ItemDescription>
                    {m.purchases >= routineAfter
                      ? 'Enough purchases; a routine appears once they follow a steady pace'
                      : `${m.purchases} of about ${routineAfter} purchases at a steady pace`}
                  </ItemDescription>
                </ItemContent>
                <Progress value={m.purchases / routineAfter} label={`${m.name}: ${m.purchases} of about ${routineAfter} purchases`} />
              </PressableScale>
            </Animated.View>
          ))}
        </CardContent>
      ) : null}
      <CardFooter style={styles.footer}>
        <Button size="sm" variant="secondary" onPress={() => router.push('/wallet-setup')}>
          Apple Pay recording
        </Button>
        <Text variant="muted">Recording started when you set it up; earlier purchases can’t be read on iPhone.</Text>
      </CardFooter>
    </Card>
  );
}

const styles = StyleSheet.create({
  learning: { gap: spacing[4] },
  row: { gap: spacing[2] },
  footer: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: spacing[1],
  },
});
