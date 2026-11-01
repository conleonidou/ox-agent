import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/**
 * shadcn Alert: a callout for something the user should know (what the agent can and cannot do,
 * a caveat). The `muted` variant uses the muted surface; there are no status colors in this design system.
 */
export function Alert({ variant = 'default', style, ...props }: ViewProps & { variant?: 'default' | 'muted' }) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="summary"
      {...props}
      style={[
        styles.alert,
        { borderColor: theme.border, backgroundColor: variant === 'muted' ? theme.muted : theme.background },
        style,
      ]}
    />
  );
}

export function AlertTitle({ children }: { children: ReactNode }) {
  return <Text variant="heading">{children}</Text>;
}

export function AlertDescription({ children }: { children: ReactNode }) {
  return <Text variant="muted">{children}</Text>;
}

const styles = StyleSheet.create({
  alert: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing[4],
    gap: spacing[1],
  },
});
