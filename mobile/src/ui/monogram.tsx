import { SymbolView, type SFSymbol } from 'expo-symbols';
import { StyleSheet, View } from 'react-native';

import { Text } from './text';
import { radius, useTheme } from './theme';

/**
 * A row's leading glyph, a letter in a circle: a place gets its first letter on grey, and "OX" marks
 * OX itself, filled. A place whose kind OX knows shows that kind's SF Symbol instead (outline, as HIG
 * SF Symbols advises for lists), with the letter as its fallback. Decorative, hidden from VoiceOver
 * because the name always appears beside it.
 */
export function Monogram({ label, size = 40, filled = false, symbol }: { label: string; size?: number; filled?: boolean; symbol?: SFSymbol }) {
  const theme = useTheme();
  const letter = (
    <Text
      style={{
        color: filled ? theme.primaryForeground : theme.foreground,
        fontSize: size * (label.length > 1 ? 0.36 : 0.44),
        lineHeight: size * 0.5,
        fontWeight: '700',
        letterSpacing: label.length > 1 ? -0.4 : 0,
      }}>
      {label}
    </Text>
  );
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.tile,
        { width: size, height: size, backgroundColor: filled ? theme.primary : theme.muted },
      ]}>
      {symbol !== undefined ? (
        <SymbolView name={symbol} size={size * 0.5} weight="semibold" type="monochrome" tintColor={filled ? theme.primaryForeground : theme.foreground} fallback={letter} />
      ) : (
        letter
      )}
    </View>
  );
}

/** The first letter or digit of a name, for a place's Monogram. */
export const initial = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toUpperCase();

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.full },
});
