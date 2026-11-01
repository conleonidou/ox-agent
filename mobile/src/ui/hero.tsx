import { StyleSheet, View, type ViewProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/**
 * The one inverted surface on a screen: its headline (what OX says, what a place's routine is).
 * Text inside uses `inverted`. It is never itself tappable, so it never competes with buttons.
 */
export function Hero({ style, ...props }: ViewProps) {
  const theme = useTheme();
  return <View {...props} style={[styles.hero, { backgroundColor: theme.primary }, style]} />;
}

/**
 * A number and its label. Stats are information, so they sit on a flat muted tile with no stroke,
 * unlike buttons. `inverted` for a stat inside a Hero.
 */
export function Stat({ value, label, inverted = false }: { value: string; label: string; inverted?: boolean }) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.stat, { backgroundColor: inverted ? 'transparent' : theme.muted }, inverted && styles.statInverted]}>
      <Text variant="stat" inverted={inverted} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text variant="muted" inverted={inverted} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function StatRow({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.row, style]} />;
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius['2xl'], padding: spacing[5], gap: spacing[4] },
  stat: { flex: 1, borderRadius: radius.xl, paddingHorizontal: spacing[4], paddingVertical: spacing[3], gap: 2 },
  statInverted: { paddingHorizontal: 0, paddingVertical: 0 },
  row: { flexDirection: 'row', gap: spacing[3] },
});
