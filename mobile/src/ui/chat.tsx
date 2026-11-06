import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/**
 * shadcn chat primitives, reimplemented for React Native: Message (one row, `align` end = you),
 * MessageContent > MessageHeader / Bubble > BubbleContent / MessageFooter, and Marker for system
 * notes and day dividers.
 */
type Align = 'start' | 'end';

export function Message({ align = 'start', style, ...props }: ViewProps & { align?: Align }) {
  return <View {...props} style={[styles.message, align === 'end' ? styles.end : styles.start, style]} />;
}

export function MessageContent({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.content, style]} />;
}

export function MessageHeader({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.meta, style]} />;
}

export function MessageFooter({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.meta, style]} />;
}

type BubbleVariant = 'default' | 'muted' | 'outline';

export function Bubble({
  variant = 'muted',
  align = 'start',
  style,
  ...props
}: ViewProps & { variant?: BubbleVariant; align?: Align }) {
  const theme = useTheme();
  // OX's own bubbles are cards on the page; yours are the one filled shape in the conversation.
  const background = variant === 'default' ? theme.primary : variant === 'muted' ? theme.muted : theme.card;
  return (
    <View
      {...props}
      style={[
        styles.bubble,
        align === 'end' ? styles.bubbleEnd : styles.bubbleStart,
        { backgroundColor: background },
        style,
      ]}
    />
  );
}

/** Text inside a Bubble; `inverted` for the default (primary) surface. */
export function BubbleContent({ children, inverted = false }: { children: ReactNode; inverted?: boolean }) {
  const theme = useTheme();
  return <Text style={inverted ? { color: theme.primaryForeground } : undefined}>{children}</Text>;
}

/** A centered system note or divider, e.g. a day or "OX answers from this iPhone". */
export function Marker({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.marker} accessibilityRole="text">
      <View style={[styles.rule, { backgroundColor: theme.border }]} />
      <Text variant="footnote" style={styles.markerText}>
        {children}
      </Text>
      <View style={[styles.rule, { backgroundColor: theme.border }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  message: { flexDirection: 'row', maxWidth: '88%' },
  start: { alignSelf: 'flex-start' },
  end: { alignSelf: 'flex-end' },
  content: { gap: spacing[1], flexShrink: 1 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  bubble: {
    borderRadius: radius['2xl'],
    borderCurve: 'continuous',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    gap: spacing[2],
  },
  bubbleStart: { alignSelf: 'flex-start', borderTopLeftRadius: radius.sm },
  bubbleEnd: { alignSelf: 'flex-end', borderTopRightRadius: radius.sm },
  marker: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[2] },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  markerText: { textAlign: 'center', flexShrink: 1 },
});
