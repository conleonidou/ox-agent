import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/**
 * shadcn Card composition: Card > CardHeader (CardTitle, CardDescription) > CardContent > CardFooter.
 * A card holds information, so it is a flat muted surface with no stroke: in this app a stroke or a
 * fill of its own means "tap me" (buttons, place cards, the Ask OX bar).
 */
export function Card({ style, ...props }: ViewProps) {
  const theme = useTheme();
  return (
    <View
      {...props}
      style={[styles.card, { backgroundColor: theme.muted }, style]}
    />
  );
}

export function CardHeader({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.header, style]} />;
}

export function CardTitle({ children }: { children: ReactNode }) {
  return (
    <Text variant="heading" accessibilityRole="header">
      {children}
    </Text>
  );
}

export function CardDescription({ children }: { children: ReactNode }) {
  return <Text variant="muted">{children}</Text>;
}

export function CardContent({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.section, style]} />;
}

export function CardFooter({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.footer, style]} />;
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius['2xl'],
    paddingVertical: spacing[5],
    gap: spacing[4],
  },
  header: { paddingHorizontal: spacing[5], gap: spacing[1] },
  section: { paddingHorizontal: spacing[5], gap: spacing[2] },
  footer: { paddingHorizontal: spacing[5], flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
