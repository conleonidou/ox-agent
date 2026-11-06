import type { ReactNode } from 'react';
import { StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { PressableScale } from './motion';
import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

type Variant = 'default' | 'secondary' | 'outline';

/**
 * shadcn Button variants as iOS capsules, monochrome. `default` is the solid primary capsule for the
 * one most likely action in a view; `secondary` is a grey fill and `outline` a stroke, for the rest
 * (HIG Buttons: a prominent style for the most likely action, one or two per view; distinguish the
 * preferred choice by style, not size). Every button is a filled or stroked shape, never bare text,
 * and scales to 0.97 on press-in (see PressableScale).
 */
export function Button({
  variant = 'default',
  size = 'default',
  children,
  style,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & {
  variant?: Variant;
  /** `sm` for compact actions inside a card or row; still a 44pt target with hit slop. */
  size?: 'default' | 'sm';
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const background =
    variant === 'default' ? theme.primary : variant === 'secondary' ? theme.secondary : 'transparent';
  const foreground =
    variant === 'default' ? theme.primaryForeground : variant === 'secondary' ? theme.secondaryForeground : theme.foreground;
  return (
    <PressableScale
      accessibilityRole="button"
      hitSlop={size === 'sm' ? 4 : undefined}
      {...props}
      style={[
        styles.button,
        size === 'sm' && styles.small,
        { backgroundColor: background, borderColor: variant === 'outline' ? theme.input : background },
        style,
      ]}>
      <Text style={[styles.label, size === 'sm' && styles.smallLabel, { color: foreground }]}>{children}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 50,
    borderRadius: radius.full,
    borderWidth: 1,
    paddingHorizontal: spacing[5],
    alignItems: 'center',
    justifyContent: 'center',
  },
  small: { minHeight: 36, paddingHorizontal: spacing[4] },
  label: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.4, textAlign: 'center' },
  smallLabel: { fontSize: 15, lineHeight: 20, letterSpacing: -0.2 },
});
