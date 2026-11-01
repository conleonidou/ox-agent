import * as Haptics from 'expo-haptics';
import { useState, type ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cubicBezier, Easing, useReducedMotion } from 'react-native-reanimated';

/**
 * Motion foundations (Emil Kowalski / Apple): every value here is a deliberate choice.
 * - Strong ease-out for UI; never ease-in. Press feedback 120ms, state changes 200–250ms.
 * - Only transform and opacity animate, except a childless absolute fill (Progress).
 * - Reduce Motion keeps the meaning (an opacity change) and drops the movement (scale).
 */
export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
/** The same curve for Reanimated CSS transitions, which take a cubicBezier() rather than a string. */
export const EASE_OUT_CSS = cubicBezier(0.23, 1, 0.32, 1);

/**
 * Feedback on press-in, commit on press-out: the surface scales to 0.97 in 120ms the moment a
 * finger lands, so the app visibly hears the touch before anything else happens.
 */
export function PressableScale({
  children,
  style,
  disabled,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      pressRetentionOffset={16}
      disabled={disabled}
      {...props}
      onPressIn={(e) => {
        setPressed(true);
        props.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        setPressed(false);
        props.onPressOut?.(e);
      }}>
      <Animated.View
        style={[
          style,
          {
            transitionProperty: reduced ? 'opacity' : ['transform', 'opacity'],
            transitionDuration: '120ms',
            transitionTimingFunction: EASE_OUT_CSS,
          },
          pressed && (reduced ? { opacity: 0.7 } : { transform: [{ scale: 0.97 }] }),
          disabled && { opacity: 0.5 },
        ]}>
        {children}
      </Animated.View>
    </Pressable>
  );
}

/**
 * One haptic per user action, on the same frame as its visual, never the only feedback.
 * - `commit`: the user confirmed something (a place, a send).
 * - `remove`: a destructive action fired.
 * - `select`: a value or suggestion was picked.
 */
export const haptic = {
  commit: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
  remove: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}),
  select: () => void Haptics.selectionAsync().catch(() => {}),
};
