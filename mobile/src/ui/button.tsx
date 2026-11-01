import type { ReactNode } from 'react';
import { Pressable, StyleSheet, type PressableProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

type Variant = 'default' | 'secondary' | 'outline' | 'ghost';

/** shadcn Button variants, monochrome, on Pressable. Pressed state dims the button. */
export function Button({
  variant = 'default',
  size = 'default',
  children,
  style,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & {
  variant?: Variant;
  /** `sm` for secondary actions in rows and suggestion chips; still a 36pt target with hit slop. */
  size?: 'default' | 'sm';
  children: ReactNode;
  style?: PressableProps['style'];
}) {
  const theme = useTheme();
  const background =
    variant === 'default' ? theme.primary : variant === 'secondary' ? theme.secondary : 'transparent';
  const foreground =
    variant === 'default' ? theme.primaryForeground : variant === 'secondary' ? theme.secondaryForeground : theme.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={size === 'sm' ? 4 : undefined}
      {...props}
      style={(state) => [
        styles.button,
        size === 'sm' && styles.small,
        { backgroundColor: background, borderColor: variant === 'outline' ? theme.border : background },
        variant === 'ghost' && styles.ghost,
        (state.pressed || props.disabled) && styles.pressed,
        typeof style === 'function' ? style(state) : style,
      ]}>
      <Text style={[styles.label, size === 'sm' && styles.smallLabel, { color: foreground }]}>{children}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    alignItems: 'center',
    justifyContent: 'center',
  },
  small: { minHeight: 36, paddingHorizontal: spacing[3], borderRadius: radius.md },
  ghost: { paddingHorizontal: 0, alignSelf: 'flex-start' },
  pressed: { opacity: 0.6 },
  label: { fontSize: 16, lineHeight: 20, fontWeight: '600' },
  smallLabel: { fontSize: 15, lineHeight: 20 },
});
