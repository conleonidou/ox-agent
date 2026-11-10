import type { ComponentRef, Ref } from 'react';
import { StyleSheet, TextInput, type TextInputProps } from 'react-native';

import { radius, spacing, useTheme } from './theme';

/** shadcn Input, monochrome, on TextInput. `ref` reaches the native field, so a screen can focus it. */
export function Input({ style, ...props }: TextInputProps & { ref?: Ref<ComponentRef<typeof TextInput>> }) {
  const theme = useTheme();
  return (
    <TextInput
      placeholderTextColor={theme.mutedForeground}
      selectionColor={theme.foreground}
      {...props}
      style={[styles.input, { color: theme.foreground, borderColor: theme.input, backgroundColor: theme.card }, style]}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 44,
    borderRadius: radius.xl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    fontSize: 17,
    lineHeight: 22,
  },
});
