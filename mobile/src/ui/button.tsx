import type { ReactNode } from 'react';
import { Pressable, StyleSheet, type PressableProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

type Variant = 'default' | 'secondary' | 'outline' | 'ghost';

/** shadcn Button variants, monochrome, on Pressable. Pressed state dims the button. */
export function Button({
  variant = 'default',
  children,
  style,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & { variant?: Variant; children: ReactNode; style?: PressableProps['style'] }) {
  const theme = useTheme();
  const background =
    variant === 'default' ? theme.primary : variant === 'secondary' ? theme.secondary : 'transparent';
  const foreground =
    variant === 'default' ? theme.primaryForeground : variant === 'secondary' ? theme.secondaryForeground : theme.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      {...props}
      style={(state) => [
        styles.button,
        { backgroundColor: background, borderColor: variant === 'outline' ? theme.border : background },
        variant === 'ghost' && styles.ghost,
        (state.pressed || props.disabled) && styles.pressed,
        typeof style === 'function' ? style(state) : style,
      ]}>
      <Text style={[styles.label, { color: foreground }]}>{children}</Text>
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
  ghost: { paddingHorizontal: 0, alignSelf: 'flex-start' },
  pressed: { opacity: 0.6 },
  label: { fontSize: 16, lineHeight: 20, fontWeight: '600' },
});
