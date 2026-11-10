import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { offsetWords, shifted, type PinDirection, type PinPoint } from '@/components/pin-moves';
import { PinPickerView } from '@/platform/places';
import { useLifeGraph } from '@/state/life-graph';
import { Elevated, Empty, EmptyDescription, EmptyHeader, EmptyTitle, Text, haptic, radius, spacing, useTheme } from '@/ui';

const HINT = 'Drag the map to place the pin.';
const NOT_SAVED = 'Couldn’t save the pin. Try again.';

/** The least and most the map shows when VoiceOver zooms it, in metres across. */
const SPAN_M = { min: 100, max: 100_000 } as const;

/** VoiceOver's alternatives to dragging and pinching the map. */
const ACTIONS = [
  { name: 'north', label: 'Move north' },
  { name: 'south', label: 'Move south' },
  { name: 'east', label: 'Move east' },
  { name: 'west', label: 'Move west' },
  { name: 'zoomIn', label: 'Zoom in' },
  { name: 'zoomOut', label: 'Zoom out' },
] as const;

/**
 * The person moves a place's pin (docs/places-map-design.md, decision G7): the map moves under a
 * marker fixed at its centre, and Done stores the point under it. A sheet at full height, since it is
 * one short task the person finishes before going back to the place (HIG Sheets), with Cancel
 * leading and Done trailing. Done is inactive until the map has moved (HIG Sheets: Done inactive
 * while the task is incomplete).
 */
export default function MovePinSheet() {
  return (
    <Elevated>
      <MovePin />
    </Elevated>
  );
}

function MovePin() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { merchantId } = useLocalSearchParams<{ merchantId: string }>();
  const { entries, mapDecision, placePins, pinPickerStart, setPlacePin } = useLifeGraph();
  // Read once: saving reloads the pins, and the map must not jump or the title change on the way out.
  const [start, setStart] = useState(() => pinPickerStart(merchantId));
  const [title] = useState(() => (placePins.has(merchantId) ? 'Move pin' : 'Add pin'));
  /** Where the map first rested, and where it rests now. */
  const [first, setFirst] = useState<PinPoint | null>(null);
  const [centre, setCentre] = useState<PinPoint | null>(null);
  const [failed, setFailed] = useState(false);

  const known = entries.some((e) => e.merchant.id === merchantId);
  if (!known || start === null || mapDecision.kind !== 'ALLOW') {
    return (
      <View style={[styles.fill, { backgroundColor: theme.background }]}>
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Not available</EmptyTitle>
            <EmptyDescription>The map isn’t showing.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </View>
    );
  }

  const moved = first !== null && centre !== null && (centre.latE4 !== first.latE4 || centre.lonE4 !== first.lonE4);

  const save = () => {
    if (centre === null) return;
    if (!setPlacePin(merchantId, centre)) {
      setFailed(true);
      AccessibilityInfo.announceForAccessibility(NOT_SAVED);
      return;
    }
    haptic.commit();
    router.back();
  };

  /** A VoiceOver action: re-centres the map a tenth of its width away, or shows half or twice as much. */
  const act = (name: string) => {
    const from = centre ?? start;
    if (name === 'zoomIn' || name === 'zoomOut') {
      const spanM = Math.min(SPAN_M.max, Math.max(SPAN_M.min, name === 'zoomIn' ? start.spanM / 2 : start.spanM * 2));
      setStart({ ...start, ...from, spanM });
      return;
    }
    setStart({ ...start, ...shifted(from, name as PinDirection, start.spanM / 10) });
  };

  return (
    <View style={[styles.fill, { backgroundColor: theme.background, paddingBottom: Math.max(insets.bottom, spacing[4]) }]}>
      <Stack.Screen
        options={{
          title,
          unstable_headerLeftItems: () => [{ type: 'button', label: 'Cancel', onPress: () => router.back() }],
          unstable_headerRightItems: () => [
            { type: 'button', label: 'Done', variant: 'prominent', tintColor: theme.primary, labelStyle: { color: theme.primaryForeground }, disabled: !moved, onPress: save },
          ],
        }}
      />
      <Text variant={failed ? 'body' : 'muted'} style={styles.hint}>
        {failed ? NOT_SAVED : HINT}
      </Text>
      <View
        style={styles.fill}
        accessible
        accessibilityLabel="Map. Drag to place the pin"
        accessibilityValue={{ text: first !== null && centre !== null ? offsetWords(first, centre) : undefined }}
        accessibilityActions={ACTIONS}
        onAccessibilityAction={({ nativeEvent }) => act(nativeEvent.actionName)}>
        <PinPickerView
          style={[styles.map, { backgroundColor: theme.card }]}
          decision={mapDecision}
          start={start}
          cornerRadius={radius.card}
          onCentreChange={({ nativeEvent }) => {
            const at = { latE4: nativeEvent.latE4, lonE4: nativeEvent.lonE4 };
            setFirst((was) => was ?? at);
            setCentre(at);
            setFailed(false);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hint: { textAlign: 'center', paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[3] },
  // A card like the home map: large continuous corners, no stroke, with the sheet around it to drag by.
  map: { flex: 1, marginHorizontal: spacing[4], borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
});
