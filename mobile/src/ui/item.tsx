import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { Chevron } from './glyph';
import { PressableScale } from './motion';
import { Text } from './text';
import { spacing } from './theme';

/**
 * shadcn Item: a list row of ItemContent (ItemTitle, ItemDescription) and ItemActions, with generous
 * vertical padding so each row reads as one unit inside its card.
 */
export function Item({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.item, style]} />;
}

export function ItemContent({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.content, style]} />;
}

export function ItemTitle({ children }: { children: ReactNode }) {
  return <Text variant="heading">{children}</Text>;
}

export function ItemDescription({ children }: { children: ReactNode }) {
  return <Text variant="muted">{children}</Text>;
}

export function ItemActions({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.actions, style]} />;
}

const styles = StyleSheet.create({
  item: { gap: spacing[3], paddingVertical: spacing[3] },
  content: { gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2], alignItems: 'center' },
  link: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3] },
  linkText: { flex: 1, gap: 2 },
});

/**
 * A row that opens something: an optional leading glyph, a title and a secondary line, and a
 * trailing chevron (HIG Lists and tables: a disclosure indicator for drill-down). The whole row is
 * one button and at least 44pt tall.
 */
export function LinkRow({
  title,
  description,
  leading,
  onPress,
  accessibilityHint,
}: {
  title: string;
  description?: string;
  leading?: ReactNode;
  onPress: () => void;
  accessibilityHint?: string;
}) {
  return (
    <PressableScale
      style={styles.link}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={description === undefined ? title : `${title}. ${description}`}
      accessibilityHint={accessibilityHint}>
      {leading}
      <View style={styles.linkText}>
        <Text variant="heading">{title}</Text>
        {description !== undefined ? <Text variant="muted">{description}</Text> : null}
      </View>
      <Chevron />
    </PressableScale>
  );
}
