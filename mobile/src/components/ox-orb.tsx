import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { BADGE_COLORS, GlassSurface, Text, useTheme } from '@/ui';

/** 60 pt: well over the 44 pt minimum, and a size a thumb finds without looking. */
export const ORB_SIZE = 60;
const BADGE = 20;

/** Press: down to 0.96 at once, back with a short, barely bouncy spring (Apple's duration/bounce model). */
const PRESS = { duration: 260, dampingRatio: 0.82 } as const;
/** At rest the glow breathes once every 6 s: slow enough to read as alive, never as a signal. */
const BREATH_MS = 3_000;
/** With Reduce Motion the glow holds still, halfway through its breath. */
const STILL = 0.5;

/**
 * OX, as one glass orb floating at the bottom of home, in the spirit of Siri's: a tap opens the
 * conversation. The surface is Liquid Glass where iOS has it (solid card elsewhere), and a soft glow
 * of the theme's ink sits behind it, a grey haze in light mode and a luminous white in dark. At rest
 * the glow breathes slowly; a press brightens it and scales the orb to 0.96. With Reduce Motion, or
 * when home is not on screen, the glow is still and a press only dims the orb (HIG Accessibility:
 * reduce automatic and repetitive animation). The animation is on the UI thread and moves only
 * transform and opacity: the glow is a static shadow scaled and faded, never an animated blur.
 *
 * When OX has a question, Apple's notification badge sits on the top-trailing edge, system red with
 * white text, as on an app icon (owner decision, the one exception to the monochrome rule).
 */
export function OxOrb({ questions, onPress }: { questions: number; onPress: () => void }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const press = useSharedValue(1);
  const lit = useSharedValue(0);
  const breath = useSharedValue(STILL);
  const dim = useSharedValue(1);

  useEffect(() => {
    cancelAnimation(breath);
    if (reduced || !focused) {
      breath.set(withTiming(STILL, { duration: 200 }));
      return;
    }
    breath.set(withRepeat(withTiming(1, { duration: BREATH_MS, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => cancelAnimation(breath);
  }, [reduced, focused, breath]);

  const orb = useAnimatedStyle(() => ({ opacity: dim.get(), transform: [{ scale: press.get() }] }));
  const glow = useAnimatedStyle(() => ({
    opacity: 0.35 + breath.get() * 0.25 + lit.get() * 0.3,
    transform: [{ scale: 1 + breath.get() * 0.08 + lit.get() * 0.06 }],
  }));

  const label = questions === 0 ? 'Ask OX' : questions === 1 ? 'Ask OX, OX has a question' : `Ask OX, OX has ${questions} questions`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens the conversation"
      hitSlop={8}
      onPressIn={() => {
        lit.set(withTiming(1, { duration: 120 }));
        if (reduced) dim.set(withTiming(0.7, { duration: 100 }));
        else press.set(withTiming(0.96, { duration: 100 }));
      }}
      onPressOut={() => {
        lit.set(withTiming(0, { duration: 300 }));
        if (reduced) dim.set(withTiming(1, { duration: 150 }));
        else press.set(withSpring(1, PRESS));
      }}
      onPress={onPress}
      style={styles.hit}>
      <Animated.View pointerEvents="none" style={[styles.glow, { backgroundColor: theme.background, shadowColor: theme.foreground }, glow]} />
      <Animated.View style={orb}>
        <GlassSurface interactive style={styles.orb}>
          <Text style={[styles.label, { color: theme.foreground }]}>OX</Text>
        </GlassSurface>
      </Animated.View>
      {questions > 0 ? (
        <View pointerEvents="none" style={[styles.badge, { backgroundColor: BADGE_COLORS.background }]}>
          <Text style={[styles.count, { color: BADGE_COLORS.foreground }]}>{String(questions)}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: { width: ORB_SIZE, height: ORB_SIZE, alignItems: 'center', justifyContent: 'center' },
  // A disc of the page colour casting a wide, soft shadow of the ink: the glow. Only the shadow shows
  // around the orb, a grey haze in light mode and white light in dark mode.
  glow: {
    position: 'absolute',
    width: ORB_SIZE - 8,
    height: ORB_SIZE - 8,
    borderRadius: (ORB_SIZE - 8) / 2,
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
  },
  orb: { width: ORB_SIZE, height: ORB_SIZE, borderRadius: ORB_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 19, lineHeight: 22, fontWeight: '700', letterSpacing: -0.4 },
  // Apple's badge: a red capsule at least as wide as it is tall, over the top-trailing edge.
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: { fontSize: 13, lineHeight: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
