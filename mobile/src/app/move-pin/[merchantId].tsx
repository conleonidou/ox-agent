import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Fragment, useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Keyboard, ScrollView, StyleSheet, View, type TextInput } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Animated, { FadeIn, FadeInUp, FadeOut, ReduceMotion, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NO_RESULTS, offsetWords, searchWords, shifted, type PinDirection, type PinPoint } from '@/components/pin-moves';
import { PLACE_SEARCH_POLICY, type MapArea } from '@/core/privacy';
import { PIN_PICKER_SPAN_M, type PinPickerStart, type PinSearchResult } from '@/core/visits';
import { PinPickerView } from '@/platform/places';
import { useLifeGraph } from '@/state/life-graph';
import { EASE_OUT, Elevated, Empty, EmptyDescription, EmptyHeader, EmptyTitle, PressableScale, SearchField, Separator, Text, haptic, radius, spacing, useTheme } from '@/ui';

const HINT = 'Drag the map to place the pin.';
const NOT_SAVED = 'Couldn’t save the pin. Try again.';
const SEARCH = 'Search for a place';

/** The least and most the map shows when VoiceOver zooms it, in metres across. */
const SPAN_M = { min: 100, max: 100_000 } as const;

/** A second search waits out the check's spacing rather than being refused (TOO_SOON), with a margin for the clocks. */
const SEARCH_SPACING_MS = PLACE_SEARCH_POLICY.minSpacingMs + 250;

/** VoiceOver's alternatives to dragging and pinching the map. */
const ACTIONS = [
  { name: 'north', label: 'Move north' },
  { name: 'south', label: 'Move south' },
  { name: 'east', label: 'Move east' },
  { name: 'west', label: 'Move west' },
  { name: 'zoomIn', label: 'Zoom in' },
  { name: 'zoomOut', label: 'Zoom out' },
] as const;

/** Spoken after what VoiceOver is already saying, not over it. */
const announce = (words: string) => AccessibilityInfo.announceForAccessibilityWithOptions(words, { queue: true });

/**
 * The person moves a place's pin (docs/places-map-design.md, decision G7): the map moves under a
 * marker fixed at its centre, and Done stores the point under it. A sheet at full height, since it is
 * one short task the person finishes before going back to the place (HIG Sheets), with Cancel
 * leading and Done trailing. Done is inactive until the map has moved (HIG Sheets: Done inactive
 * while the task is incomplete).
 *
 * The search field above the map (decision G8) is inline, next to the one view it acts on (HIG
 * Search fields, iOS). It starts empty, OX never fills it in, and it asks Apple Maps only when the
 * person taps Search on the keyboard. The words and the answers live in this screen's state and
 * nowhere else. A result moves the map; the person then places the pin by dragging, as before.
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
  const reduced = useReducedMotion();
  const { merchantId } = useLocalSearchParams<{ merchantId: string }>();
  const { entries, mapDecision, placePins, pinPickerStart, setPlacePin, searchForPin } = useLifeGraph();
  // Read once: saving reloads the pins, and the map must not jump or the title change on the way out.
  const [start, setStart] = useState<(PinPickerStart & { seq?: number }) | null>(() => pinPickerStart(merchantId));
  const [title] = useState(() => (placePins.has(merchantId) ? 'Move pin' : 'Add pin'));
  /** Where the map first rested, and where it rests now. */
  const [first, setFirst] = useState<PinPoint | null>(null);
  const [centre, setCentre] = useState<PinPoint | null>(null);
  const [failed, setFailed] = useState(false);

  /** The search: the typed words, the last answers, and the one line about the last search, if any. */
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<readonly PinSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchLine, setSearchLine] = useState<string | null>(null);
  /** The area the map shows, which a search is of. */
  const area = useRef<MapArea | null>(null);
  /** The latest search asked for; an answer to any other is ignored. */
  const latest = useRef({ id: 0, words: '', at: 0 });
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const [mapHeight, setMapHeight] = useState(0);
  const keyboard = useKeyboardState((k) => (k.isVisible ? k.height : 0));

  useEffect(
    () => () => {
      latest.current.id = -1;
      if (waiting.current !== null) clearTimeout(waiting.current);
    },
    [],
  );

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
  const bottom = Math.max(insets.bottom, spacing[4]);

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

  /** Search was tapped on the keyboard, with words in the field. */
  const search = (words: string) => {
    if (searching && words === latest.current.words) return;
    const id = latest.current.id + 1;
    const wait = latest.current.at + SEARCH_SPACING_MS - Date.now();
    const of: MapArea = area.current ?? { latE4: start.latE4, lonE4: start.lonE4, spanM: start.spanM };
    if (waiting.current !== null) clearTimeout(waiting.current);
    const ask = () => {
      waiting.current = null;
      latest.current.at = Date.now();
      void searchForPin(words, of).then((outcome) => {
        if (latest.current.id !== id) return;
        const found = 'results' in outcome ? outcome.results : [];
        setSearching(false);
        setResults(found);
        setOpen(found.length > 0);
        setSearchLine(found.length > 0 ? null : searchWords(outcome));
        announce(searchWords(outcome));
      });
    };
    latest.current = { id, words, at: latest.current.at };
    setSearching(true);
    setSearchLine(null);
    setFailed(false);
    if (wait > 0) waiting.current = setTimeout(ask, wait);
    else ask();
  };

  const clear = () => {
    latest.current.id += 1;
    if (waiting.current !== null) clearTimeout(waiting.current);
    waiting.current = null;
    setQuery('');
    setResults([]);
    setOpen(false);
    setSearching(false);
    setSearchLine(null);
    field.current?.focus();
  };

  /** A result was tapped: the map moves there, and the person places the pin by dragging. */
  const pick = (result: PinSearchResult) => {
    haptic.select();
    setStart({ ...start, latE4: result.latE4, lonE4: result.lonE4, spanM: PIN_PICKER_SPAN_M.pin, seq: (start.seq ?? 0) + 1 });
    setOpen(false);
    Keyboard.dismiss();
    announce(`Map moved to ${result.title}`);
  };

  const line = failed ? NOT_SAVED : searchLine;
  // The list covers the top of the map, never the part the keyboard leaves, and never all of it.
  const hidden = Math.max(0, keyboard - bottom);
  const listHeight = mapHeight === 0 ? 280 : Math.max(120, Math.min(mapHeight * 0.6, mapHeight - hidden - spacing[2] - spacing[3]));

  return (
    <View style={[styles.fill, { backgroundColor: theme.background, paddingBottom: bottom }]}>
      <Stack.Screen
        options={{
          title,
          unstable_headerLeftItems: () => [{ type: 'button', label: 'Cancel', onPress: () => router.back() }],
          unstable_headerRightItems: () => [
            { type: 'button', label: 'Done', variant: 'prominent', tintColor: theme.primary, labelStyle: { color: theme.primaryForeground }, disabled: !moved, onPress: save },
          ],
        }}
      />
      <View style={styles.top}>
        <SearchField
          ref={field}
          value={query}
          onChangeText={setQuery}
          onSubmit={search}
          onClear={clear}
          busy={searching}
          placeholder={SEARCH}
          maxLength={PLACE_SEARCH_POLICY.maxQueryLength}
          // The last answers come back with the field, so a second one can be tried without asking again.
          onFocus={() => setOpen(results.length > 0)}
        />
        <Text variant={line === null || line === NO_RESULTS ? 'muted' : 'body'} style={styles.hint}>
          {line ?? HINT}
        </Text>
      </View>
      <View style={styles.fill} onLayout={({ nativeEvent }) => setMapHeight(nativeEvent.layout.height)}>
        <View
          style={styles.fill}
          // While the answers cover the marker, VoiceOver goes from the field straight to them.
          accessible={!open}
          accessibilityElementsHidden={open}
          importantForAccessibility={open ? 'no-hide-descendants' : 'yes'}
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
              area.current = { ...at, spanM: nativeEvent.spanM };
              setFirst((was) => was ?? at);
              setCentre(at);
              setFailed(false);
              // Moving the map puts the answers away; they come back with the field.
              setOpen(false);
            }}
          />
        </View>
        {open ? (
          // In from the field it belongs to and out faster, opacity and a short move only (transform
          // and opacity run on the UI thread); with Reduce Motion, the fade alone.
          <Animated.View
            entering={
              reduced
                ? FadeIn.duration(180).reduceMotion(ReduceMotion.Never)
                : FadeInUp.duration(180)
                    .easing(EASE_OUT)
                    .withInitialValues({ transform: [{ translateY: -6 }] })
            }
            exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.Never)}
            style={[styles.results, { maxHeight: listHeight, backgroundColor: theme.card, borderColor: theme.border }]}>
            {/* No bounce, so a pull down at the top of the list is the sheet's, not the list's. */}
            <ScrollView bounces={false} keyboardShouldPersistTaps="handled">
              {results.map((result, i) => (
                <Fragment key={`${result.title}|${result.subtitle}|${result.latE4}|${result.lonE4}`}>
                  {i > 0 ? <Separator /> : null}
                  <PressableScale
                    style={styles.result}
                    onPress={() => pick(result)}
                    accessibilityRole="button"
                    accessibilityLabel={result.subtitle === '' ? result.title : `${result.title}. ${result.subtitle}`}
                    accessibilityHint="Moves the map here">
                    <Text>{result.title}</Text>
                    {result.subtitle !== '' ? <Text variant="muted">{result.subtitle}</Text> : null}
                  </PressableScale>
                </Fragment>
              ))}
            </ScrollView>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { paddingHorizontal: spacing[4], paddingTop: spacing[2], gap: spacing[2] },
  hint: { textAlign: 'center', paddingBottom: spacing[3] },
  // A card like the home map: large continuous corners, no stroke, with the sheet around it to drag by.
  map: { flex: 1, marginHorizontal: spacing[4], borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
  // Over the top of the map, inset from its edges; a thin stroke keeps it apart from the map (HIG Maps).
  results: {
    position: 'absolute',
    top: spacing[2],
    left: spacing[4] + spacing[2],
    right: spacing[4] + spacing[2],
    borderRadius: radius.xl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  result: { minHeight: 44, justifyContent: 'center', gap: 2, paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
});
