import { SymbolView, type SFSymbol } from 'expo-symbols';
import { StyleSheet, View } from 'react-native';

import { Text } from './text';
import { radius, useTheme } from './theme';

/**
 * The trailing disclosure indicator of a row or header that opens something (HIG Lists and tables:
 * for drill-down, use a disclosure indicator). Decorative: the row itself is the button.
 */
export function Chevron() {
  const theme = useTheme();
  return (
    <Text
      style={[styles.chevron, { color: theme.ring }]}
      accessibilityElementsHidden
      importantForAccessibility="no">
      ›
    </Text>
  );
}

/**
 * A detail page's hero glyph: a large letter (or "OX") inside a thin grey ring, or the SF Symbol of
 * a place's kind when OX knows it, with the letter as fallback. Decorative, hidden from VoiceOver
 * because the name always appears beside it.
 */
export function GlyphRing({ label, size = 88, symbol }: { label: string; size?: number; symbol?: SFSymbol }) {
  const theme = useTheme();
  const inner = size - 16;
  const letter = (
    <Text
      style={{
        color: theme.foreground,
        fontSize: inner * (label.length > 1 ? 0.34 : 0.44),
        lineHeight: inner * 0.5,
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
      style={[styles.ring, { width: size, height: size, borderColor: theme.border }]}>
      <View style={[styles.inner, { width: inner, height: inner, backgroundColor: theme.muted }]}>
        {symbol !== undefined ? (
          <SymbolView name={symbol} size={inner * 0.46} weight="semibold" type="monochrome" tintColor={theme.foreground} fallback={letter} />
        ) : (
          letter
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chevron: { fontSize: 24, lineHeight: 26, fontWeight: '500' },
  ring: { borderWidth: 1.5, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  inner: { borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
});
