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

import { Text, useTheme } from '@/ui';

/** 60 pt: well over the 44 pt minimum, and a size a thumb finds without looking. */
export const ORB_SIZE = 60;
const BADGE = 16;

/** Press: down to 0.96 at once, back with a short, barely bouncy spring (Apple's duration/bounce model). */
const PRESS = { duration: 260, dampingRatio: 0.82 } as const;
/** At rest the halo breathes once every 6 s: slow enough to read as alive, never as a signal. */
const BREATH_MS = 3_000;

/**
 * OX, as one round control floating at the bottom of home, like Siri's orb: a tap opens the
 * conversation. At rest a faint halo breathes behind it; with Reduce Motion, or when home is not on
 * screen, it is still (HIG Accessibility: reduce automatic and repetitive animation). Everything runs
 * on the UI thread (Reanimated shared values), transform and opacity only.
 *
 * When OX has a question, a dot sits on its top-trailing edge, with the count only when there is more
 * than one. Monochrome by OX's rule: the dot is the orb's own ink, cut out by a ring of the page
 * colour, instead of the system's red badge.
 */
export function OxOrb({ questions, onPress }: { questions: number; onPress: () => void }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const press = useSharedValue(1);
  const breath = useSharedValue(0);
  // With Reduce Motion the press dims instead of scaling, so the touch is still acknowledged.
  const dim = useSharedValue(1);

  useEffect(() => {
    if (reduced || !focused) {
      cancelAnimation(breath);
      breath.set(withTiming(0, { duration: 200 }));
      return;
    }
    breath.set(withRepeat(withTiming(1, { duration: BREATH_MS, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => cancelAnimation(breath);
  }, [reduced, focused, breath]);

  const orb = useAnimatedStyle(() => ({ opacity: dim.get(), transform: [{ scale: press.get() }] }));
  const halo = useAnimatedStyle(() => ({
    opacity: 0.1 + breath.get() * 0.08,
    transform: [{ scale: 1.06 + breath.get() * 0.1 }],
  }));

  const label = questions === 0 ? 'Ask OX' : questions === 1 ? 'Ask OX, OX has a question' : `Ask OX, OX has ${questions} questions`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens the conversation"
      hitSlop={8}
      onPressIn={() => {
        if (reduced) dim.set(withTiming(0.7, { duration: 100 }));
        else press.set(withTiming(0.96, { duration: 100 }));
      }}
      onPressOut={() => {
        if (reduced) dim.set(withTiming(1, { duration: 150 }));
        else press.set(withSpring(1, PRESS));
      }}
      onPress={onPress}
      style={styles.hit}>
      <Animated.View pointerEvents="none" style={[styles.halo, { backgroundColor: theme.primary }, halo]} />
      <Animated.View style={[styles.orb, { backgroundColor: theme.primary, shadowColor: theme.foreground }, orb]}>
        <Text style={[styles.label, { color: theme.primaryForeground }]}>OX</Text>
      </Animated.View>
      {questions > 0 ? (
        <View pointerEvents="none" style={[styles.badge, questions > 1 && styles.counted, { backgroundColor: theme.primary, borderColor: theme.background }]}>
          {questions > 1 ? <Text style={[styles.count, { color: theme.primaryForeground }]}>{String(questions)}</Text> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: { width: ORB_SIZE, height: ORB_SIZE, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: ORB_SIZE, height: ORB_SIZE, borderRadius: ORB_SIZE / 2 },
  orb: {
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: ORB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  label: { fontSize: 19, lineHeight: 22, fontWeight: '700', letterSpacing: -0.4 },
  // Top-trailing, half over the orb's edge, as iOS places a badge.
  badge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counted: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 4, top: -3, right: -3 },
  count: { fontSize: 12, lineHeight: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
