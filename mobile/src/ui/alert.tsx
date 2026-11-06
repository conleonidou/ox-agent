import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/**
 * shadcn Alert: a callout for something the user should know (what the agent can and cannot do,
 * a caveat): a card-like surface without a stroke. `muted` sits a step quieter, in grey on a card or
 * the page; there are no status colors in this design system.
 */
export function Alert({ variant = 'default', style, ...props }: ViewProps & { variant?: 'default' | 'muted' }) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="summary"
      {...props}
      style={[
        styles.alert,
        { backgroundColor: variant === 'muted' ? theme.muted : theme.card },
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
    borderRadius: radius['2xl'],
    borderCurve: 'continuous',
    padding: spacing[5],
    gap: spacing[1],
  },
});
