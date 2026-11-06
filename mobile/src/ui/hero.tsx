import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import { GlyphRing } from './glyph';
import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/**
 * A screen's headline card: what OX says now, or what a place's routine is. A white card like the
 * others, set apart by its larger type and its row of stats. Never itself tappable.
 */
export function Hero({ style, ...props }: ViewProps) {
  const theme = useTheme();
  return <View {...props} style={[styles.hero, { backgroundColor: theme.card }, style]} />;
}

/**
 * The top of a detail page or sheet, on the page itself: a large glyph inside a thin grey ring, a
 * small capitalised caption above a large bold title, and a secondary line. The title is the
 * screen's heading for VoiceOver (HIG VoiceOver: give each screen a unique, succinct title).
 */
export function DetailHeader({
  glyph,
  caption,
  title,
  children,
}: {
  glyph: string;
  caption?: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.detail}>
      <GlyphRing label={glyph} />
      <View style={styles.detailText}>
        {caption !== undefined ? (
          <Text variant="eyebrow" style={styles.center}>
            {caption}
          </Text>
        ) : null}
        <Text variant="title" accessibilityRole="header" style={styles.center}>
          {title}
        </Text>
        {children !== undefined ? (
          <Text variant="muted" style={styles.center}>
            {children}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** A big bold number over a small capitalised caption; read by VoiceOver as one element. */
export function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={styles.stat}>
      <Text variant="stat" numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text variant="eyebrow" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Stats in a row (three at most), divided by hairlines. */
export function StatRow({ style, children, ...props }: ViewProps) {
  const theme = useTheme();
  const items = Array.isArray(children) ? children.filter(Boolean) : [children];
  return (
    <View {...props} style={[styles.row, style]}>
      {items.map((child, i) => (
        <View key={i} style={[styles.cell, i === 0 && styles.first, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: theme.border }]}>
          {child}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.card, borderCurve: 'continuous', padding: spacing[5], gap: spacing[4] },
  detail: { alignItems: 'center', gap: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[1] },
  detailText: { alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[2] },
  center: { textAlign: 'center' },
  stat: { gap: 2 },
  row: { flexDirection: 'row' },
  cell: { flex: 1, paddingHorizontal: spacing[3], justifyContent: 'center' },
  first: { paddingLeft: 0 },
});
