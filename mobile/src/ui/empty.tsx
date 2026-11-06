import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { GlyphRing } from './glyph';
import { Text } from './text';
import { spacing } from './theme';

/**
 * shadcn Empty: Empty > EmptyHeader (EmptyMedia, EmptyTitle, EmptyDescription) > EmptyContent.
 * Centred on the page: an outline glyph, a short bold title, a secondary explanation, and at most
 * one capsule button as the next step (HIG Writing: provide clear next steps on any blank screen).
 */
export function Empty({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.empty, style]} />;
}

export function EmptyHeader({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.header, style]} />;
}

/** The empty state's glyph, a letter or "OX" in a thin ring; decorative. */
export function EmptyMedia({ label }: { label: string }) {
  return <GlyphRing label={label} size={72} />;
}

export function EmptyTitle({ children }: { children: ReactNode }) {
  return (
    <Text variant="cardTitle" accessibilityRole="header" style={styles.center}>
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
  empty: { paddingHorizontal: spacing[6], paddingVertical: spacing[8], gap: spacing[5], alignItems: 'center' },
  header: { gap: spacing[2], alignItems: 'center' },
  center: { textAlign: 'center' },
  content: { gap: spacing[2], alignItems: 'center' },
});
