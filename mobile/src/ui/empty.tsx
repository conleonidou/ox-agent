import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/** shadcn Empty: Empty > EmptyHeader (EmptyMedia, EmptyTitle, EmptyDescription) > EmptyContent. */
export function Empty({ style, ...props }: ViewProps) {
  const theme = useTheme();
  return <View {...props} style={[styles.empty, { borderColor: theme.border }, style]} />;
}

export function EmptyHeader({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.header, style]} />;
}

/** A short glyph or monogram in a muted tile; decorative. */
export function EmptyMedia({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.media, { backgroundColor: theme.muted }]}>
      <Text variant="heading">{children}</Text>
    </View>
  );
}

export function EmptyTitle({ children }: { children: ReactNode }) {
  return (
    <Text variant="heading" accessibilityRole="header" style={styles.center}>
      {children}
    </Text>
  );
}

export function EmptyDescription({ children }: { children: ReactNode }) {
  return (
    <Text variant="muted" style={styles.center}>
      {children}
    </Text>
  );
}

export function EmptyContent({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.content, style]} />;
}

const styles = StyleSheet.create({
  empty: {
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
    padding: spacing[6],
    gap: spacing[4],
    alignItems: 'center',
  },
  header: { gap: spacing[2], alignItems: 'center' },
  media: { width: 44, height: 44, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
  content: { gap: spacing[2], alignSelf: 'stretch' },
});
