import { StyleSheet, View } from 'react-native';

import { Text } from './text';
import { radius, useTheme } from './theme';

/**
 * A letter tile: "OX" marks OX itself, a place gets its first letter. Decorative, hidden from
 * VoiceOver because the name always appears beside it. `inverted` for use on a Hero.
 */
export function Monogram({ label, size = 40, inverted = false }: { label: string; size?: number; inverted?: boolean }) {
  const theme = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          borderRadius: size >= 48 ? radius.xl : radius.lg,
          backgroundColor: inverted ? theme.primaryForeground : theme.primary,
        },
      ]}>
      <Text
        style={{
          color: inverted ? theme.primary : theme.primaryForeground,
          fontSize: size * (label.length > 1 ? 0.36 : 0.44),
          lineHeight: size * 0.5,
          fontWeight: '800',
          letterSpacing: label.length > 1 ? -0.4 : 0,
        }}>
        {label}
      </Text>
    </View>
  );
}

/** The first letter or digit of a name, for a place's Monogram. */
export const initial = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toUpperCase();

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center' },
});
