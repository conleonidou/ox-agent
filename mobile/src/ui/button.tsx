import type { ReactNode } from 'react';
import { StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { PressableScale } from './motion';
import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

type Variant = 'default' | 'secondary' | 'outline' | 'ghost';

/** shadcn Button variants, monochrome. Scales to 0.97 on press-in (see PressableScale). */
export function Button({
  variant = 'default',
  size = 'default',
  children,
  style,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & {
  variant?: Variant;
  /** `sm` for secondary actions in rows and suggestion chips; still a 44pt target with hit slop. */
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
        { backgroundColor: background, borderColor: variant === 'outline' ? theme.border : background },
        variant === 'ghost' && styles.ghost,
        style,
      ]}>
      <Text style={[styles.label, size === 'sm' && styles.smallLabel, { color: foreground }]}>{children}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    alignItems: 'center',
    justifyContent: 'center',
  },
  small: { minHeight: 36, paddingHorizontal: spacing[3], borderRadius: radius.md },
  ghost: { paddingHorizontal: 0, alignSelf: 'flex-start' },
  label: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.2 },
  smallLabel: { fontSize: 15, lineHeight: 20, letterSpacing: -0.1 },
});
