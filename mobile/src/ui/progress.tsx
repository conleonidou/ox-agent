import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { EASE_OUT_CSS } from './motion';
import { useTheme } from './theme';

/**
 * shadcn Progress: `value` in [0, 1]. `label` is what a screen reader announces. A change in value
 * eases to its new width (250ms) so the user sees what moved; the fill is absolute and childless,
 * so animating its width re-lays-out nothing else.
 */
export function Progress({ value, label }: { value: number; label: string }) {
  const theme = useTheme();
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={[styles.track, { backgroundColor: theme.secondary }]}>
      <Animated.View
        style={[
          styles.indicator,
          {
            backgroundColor: theme.primary,
            width: `${clamped * 100}%`,
            transitionProperty: 'width',
            transitionDuration: '250ms',
            transitionTimingFunction: EASE_OUT_CSS,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 6, borderRadius: 3, overflow: 'hidden', alignSelf: 'stretch' },
  indicator: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 3 },
});
