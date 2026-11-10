import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, EASE_OUT, EASE_OUT_CSS, GlassSurface, PressableScale, Text, radius, spacing, useTheme } from '@/ui';

type ScrollViewRef = ComponentRef<typeof ScrollView>;

/**
 * The paged layout shared by the welcome and the guided setup (docs/welcome-setup-design.md, 3.2,
 * 4.2 and 7.2): a top bar with Back and Skip, pages that slide with the finger in a paging
 * ScrollView, page dots centred near the bottom (HIG Page controls: "Center it horizontally near the
 * bottom of the view or window.") and one black capsule.
 *
 * Motion: a button moves the pages with the system scroll animation; with Reduce Motion the pages
 * cross-fade instead (HIG Accessibility: "replacing axis transitions with fades"). Each page's card
 * stack fades and rises 8 pt once, 200 ms, on the UI thread.
 */

/** Text sizes from about AX1 up leave the card stacks out, so the title and line keep the space. */
const LARGE_TEXT = 1.6;
const FADE_OUT_MS = 120;
const FADE_IN_MS = 200;

export function useLargeText(): boolean {
  return useWindowDimensions().fontScale >= LARGE_TEXT;
}

export type Pager = {
  ref: RefObject<ScrollViewRef | null>;
  index: number;
  width: number;
  goTo(index: number): void;
  /** For a pager the finger moves: keeps `index` on the page most in view. */
  onScroll(e: NativeSyntheticEvent<NativeScrollEvent>): void;
  fade: SharedValue<number>;
};

export function usePager(count: number, initial = 0): Pager {
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const ref = useRef<ScrollViewRef>(null);
  const [index, setIndex] = useState(initial);
  const fade = useSharedValue(1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const goTo = useCallback(
    (next: number) => {
      const i = Math.max(0, Math.min(count - 1, next));
      if (!reduced) {
        ref.current?.scrollTo({ x: i * width, animated: true });
        setIndex(i);
        return;
      }
      fade.set(withTiming(0, { duration: FADE_OUT_MS, easing: EASE_OUT }));
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        ref.current?.scrollTo({ x: i * width, animated: false });
        setIndex(i);
        fade.set(withTiming(1, { duration: FADE_IN_MS, easing: EASE_OUT }));
      }, FADE_OUT_MS);
    },
    [count, reduced, width, fade],
  );

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const i = Math.round(e.nativeEvent.contentOffset.x / width);
      if (i >= 0 && i < count) setIndex(i);
    },
    [count, width],
  );

  return { ref, index, width, goTo, onScroll, fade };
}

/** The pages side by side. `swipeable` lets the finger move them (the welcome); setup moves by buttons. */
export function Pages({ pager, swipeable, initial = 0, children }: { pager: Pager; swipeable: boolean; initial?: number; children: ReactNode }) {
  const { ref, width, onScroll, fade } = pager;
  return (
    <PagesView scrollRef={ref} width={width} onScroll={swipeable ? onScroll : undefined} fade={fade} swipeable={swipeable} initial={initial}>
      {children}
    </PagesView>
  );
}

function PagesView({
  scrollRef,
  width,
  onScroll,
  fade,
  swipeable,
  initial,
  children,
}: {
  scrollRef: RefObject<ScrollViewRef | null>;
  width: number;
  onScroll: Pager['onScroll'] | undefined;
  fade: SharedValue<number>;
  swipeable: boolean;
  initial: number;
  children: ReactNode;
}) {
  const style = useAnimatedStyle(() => ({ opacity: fade.get() }));
  return (
    <Animated.View style={[styles.pages, style]}>
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        scrollEnabled={swipeable}
        bounces={false}
        showsHorizontalScrollIndicator={false}
        contentOffset={{ x: initial * width, y: 0 }}
        onScroll={onScroll}
        scrollEventThrottle={32}>
        {children}
      </ScrollView>
    </Animated.View>
  );
}

/**
 * One page. Only the current page is visible to VoiceOver, so swiping through elements never
 * wanders into the next page. The page scrolls vertically when its text is too large to fit.
 */
export function Page({ width, current, centered = false, children }: { width: number; current: boolean; centered?: boolean; children: ReactNode }) {
  return (
    <View style={{ width }} accessibilityElementsHidden={!current} importantForAccessibility={current ? 'auto' : 'no-hide-descendants'}>
      <ScrollView contentContainerStyle={[styles.page, centered && styles.centered]} showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
    </View>
  );
}

/**
 * The page's large title and its one grey line. The title is a header and takes VoiceOver focus
 * when its page appears (7.2).
 */
export function PageTitle({ title, line, current, centered = false }: { title: string; line: string; current: boolean; centered?: boolean }) {
  const ref = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    if (!current) return;
    // After the page has moved into place, so focus lands on the title in view.
    const t = setTimeout(() => {
      if (ref.current !== null) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
    }, 350);
    return () => clearTimeout(t);
  }, [current]);
  return (
    <View style={styles.titleBlock}>
      <Text ref={ref} variant="display" accessibilityRole="header" style={centered && styles.center}>
        {title}
      </Text>
      <Text variant="muted" style={[styles.line, centered && styles.center]}>
        {line}
      </Text>
    </View>
  );
}

/**
 * The illustration above a welcome page's title: real cards with fictional content, hidden from
 * VoiceOver (the title and line say the same), left out at the largest text sizes. It fades and
 * rises 8 pt the first time its page is current; with Reduce Motion it only fades.
 */
export function CardStack({ active, children }: { active: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const large = useLargeText();
  const shown = useSharedValue(0);
  useEffect(() => {
    if (active) shown.set(withTiming(1, { duration: FADE_IN_MS, easing: EASE_OUT }));
  }, [active, shown]);
  const style = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ translateY: reduced ? 0 : (1 - shown.get()) * 8 }],
  }));
  if (large) return null;
  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={[styles.stack, style]}>
      {children}
    </Animated.View>
  );
}

/**
 * The top bar: a round glass Back from the second page, and a trailing capsule (Skip). Both are
 * 44 pt targets (HIG Accessibility, iOS: 44×44 pt).
 */
export function TopBar({ onBack, trailing }: { onBack?: () => void; trailing?: ReactNode }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.top, { paddingTop: insets.top + spacing[2] }]}>
      {onBack !== undefined ? (
        <PressableScale accessibilityRole="button" accessibilityLabel="Back" onPress={onBack}>
          <GlassSurface interactive style={styles.round}>
            <SymbolView name="chevron.left" size={18} weight="semibold" type="monochrome" tintColor={theme.foreground} />
          </GlassSurface>
        </PressableScale>
      ) : (
        <View style={styles.round} />
      )}
      {trailing ?? null}
    </View>
  );
}

/** The grey Skip capsule at the top right, 44 pt high. */
export function TopCapsule({ label, onPress, hint }: { label: string; onPress: () => void; hint?: string }) {
  return (
    <Button size="sm" variant="secondary" style={styles.capsule} onPress={onPress} accessibilityHint={hint}>
      {label}
    </Button>
  );
}

/**
 * The page dots, one adjustable element for VoiceOver: "Page, 2 of 4", and swiping up or down moves
 * pages. `onChange` may refuse a move (setup's permission pages).
 */
export function PageDots({ index, count, onChange }: { index: number; count: number; onChange(index: number): void }) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Page"
      accessibilityValue={{ text: `${index + 1} of ${count}` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment' && index < count - 1) onChange(index + 1);
        if (e.nativeEvent.actionName === 'decrement' && index > 0) onChange(index - 1);
      }}
      style={styles.dots}>
      {Array.from({ length: count }, (_, i) => (
        <Animated.View
          key={i}
          style={[
            styles.dot,
            {
              backgroundColor: i === index ? theme.foreground : theme.input,
              transitionProperty: 'backgroundColor',
              transitionDuration: '200ms',
              transitionTimingFunction: EASE_OUT_CSS,
            },
          ]}
        />
      ))}
    </View>
  );
}

/** The dots and the capsule(s), above the home indicator. */
export function BottomBar({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, spacing[4]) }]}>{children}</View>;
}

/** The whole screen: the page colour behind everything. */
export function PagedScreen({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.screen, { backgroundColor: theme.background }]}>{children}</View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  pages: { flex: 1 },
  page: { flexGrow: 1, paddingHorizontal: spacing[5], paddingTop: spacing[4], paddingBottom: spacing[6], gap: spacing[5] },
  centered: { justifyContent: 'center' },
  titleBlock: { gap: spacing[2] },
  line: { fontSize: 17, lineHeight: 22 },
  center: { textAlign: 'center' },
  stack: { alignSelf: 'stretch', paddingHorizontal: spacing[2], paddingBottom: spacing[3] },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing[4] },
  round: { width: 44, height: 44, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  capsule: { minHeight: 44 },
  dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing[2], minHeight: 44, alignSelf: 'center', paddingHorizontal: spacing[3] },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bottom: { paddingHorizontal: spacing[5], paddingTop: spacing[2], gap: spacing[2] },
});
