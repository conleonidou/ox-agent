import { StyleSheet, View } from 'react-native';

import { useTheme } from './theme';

/** shadcn Progress: `value` in [0, 1]. `label` is what a screen reader announces. */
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
      <View style={[styles.indicator, { backgroundColor: theme.primary, width: `${clamped * 100}%` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 6, borderRadius: 3, overflow: 'hidden', alignSelf: 'stretch' },
  indicator: { height: '100%', borderRadius: 3 },
});
