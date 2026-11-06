import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { PressableScale } from './motion';
import { Text } from './text';
import { radius, useTheme } from './theme';

let glass: boolean | undefined;
/** Liquid Glass draws only on iOS 26 and later, where its runtime API exists; elsewhere a solid surface. */
export function hasGlass(): boolean {
  if (glass === undefined) {
    try {
      glass = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
    } catch {
      glass = false;
    }
  }
  return glass;
}

/**
 * A control floating above content (the Ask OX bar): Liquid Glass where iOS has it, so the content
 * scrolling beneath stays visible, else a solid card surface with a hairline edge and a soft shadow
 * (HIG Materials: Liquid Glass for controls and navigation floating above content, regular variant
 * when the control holds text; never in the content layer).
 */
export function GlassSurface({ style, children, interactive = false }: { style?: StyleProp<ViewStyle>; children: ReactNode; interactive?: boolean }) {
  const theme = useTheme();
  if (hasGlass()) {
    return (
      <GlassView glassEffectStyle="regular" isInteractive={interactive} style={style}>
        {children}
      </GlassView>
    );
  }
  return (
    <View
      style={[
        styles.fallback,
        { backgroundColor: theme.card, borderColor: theme.border, shadowColor: theme.foreground },
        style,
      ]}>
      {children}
    </View>
  );
}

type IconVariant = 'filled' | 'secondary' | 'glass';

/**
 * A circular, glyph-only button (send, close). `filled` is the primary action; `secondary` a grey
 * circle; `glass` floats over content. Always a 44pt target (HIG Accessibility: 44x44 pt default
 * control size on iOS) and always named for VoiceOver, since the glyph has no words.
 */
export function IconButton({
  glyph,
  accessibilityLabel,
  variant = 'secondary',
  size = 44,
  style,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & {
  glyph: string;
  accessibilityLabel: string;
  variant?: IconVariant;
  /** Visual diameter; below 44 the hit slop makes up the rest. */
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const slop = Math.max(0, Math.ceil((44 - size) / 2));
  const shape = { width: size, height: size, borderRadius: radius.full };
  const color = variant === 'filled' ? theme.primaryForeground : theme.foreground;
  const label = (
    <Text style={[styles.glyph, { color, fontSize: size * 0.45, lineHeight: size * 0.55 }]} accessibilityElementsHidden importantForAccessibility="no">
      {glyph}
    </Text>
  );
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={accessibilityLabel} hitSlop={slop} {...props} style={style}>
      {variant === 'glass' ? (
        <GlassSurface interactive style={[shape, styles.center]}>
          {label}
        </GlassSurface>
      ) : (
        <View style={[shape, styles.center, { backgroundColor: variant === 'filled' ? theme.primary : theme.secondary }]}>{label}</View>
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  fallback: {
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  glyph: { fontWeight: '700', textAlign: 'center' },
});
