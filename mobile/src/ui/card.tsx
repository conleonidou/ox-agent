import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/**
 * shadcn Card composition: Card > CardHeader (CardTitle, CardDescription) > CardContent > CardFooter.
 * A card is a white (raised grey in Dark Mode) surface on the grouped page, with large continuous
 * corners and no stroke: grouping comes from the surface and the space around it (HIG Layout, group
 * related information with negative space and containers). Tappable things say so themselves, with a
 * chevron or a filled capsule.
 */
export function Card({ style, ...props }: ViewProps) {
  const theme = useTheme();
  return <View {...props} style={[styles.card, { backgroundColor: theme.card }, style]} />;
}

export function CardHeader({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.header, style]} />;
}

export function CardTitle({ children }: { children: ReactNode }) {
  return (
    <Text variant="cardTitle" accessibilityRole="header">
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
    borderRadius: radius.card,
    borderCurve: 'continuous',
    paddingVertical: spacing[5],
    gap: spacing[4],
  },
  header: { paddingHorizontal: spacing[5], gap: spacing[1] },
  section: { paddingHorizontal: spacing[5], gap: spacing[2] },
  footer: { paddingHorizontal: spacing[5], flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
});
