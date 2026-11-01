import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { Text } from './text';
import { spacing } from './theme';

/** shadcn Item: a list row of ItemContent (ItemTitle, ItemDescription) and ItemActions. */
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
  item: { gap: spacing[3], paddingVertical: spacing[2] },
  content: { gap: spacing[1] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2], alignItems: 'center' },
});
