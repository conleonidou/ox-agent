import type { ComponentRef, Ref } from 'react';
import { StyleSheet, Text as RNText, type TextProps } from 'react-native';

import { useTheme } from './theme';

type Variant = 'stat' | 'display' | 'title' | 'section' | 'lead' | 'cardTitle' | 'heading' | 'body' | 'muted' | 'footnote';

/**
 * Typography with semantic colors only; text always lives in a Text component. `ref` reaches the
 * native text, so a screen can move VoiceOver focus to its title.
 */
export function Text({
  variant = 'body',
  inverted = false,
  style,
  ...props
}: TextProps & { variant?: Variant; inverted?: boolean; ref?: Ref<ComponentRef<typeof RNText>> }) {
  const theme = useTheme();
  const quiet = variant === 'muted' || variant === 'footnote';
  // `inverted` for text on a primary surface (a filled Monogram, your own chat bubble).
  const color = inverted ? (quiet ? theme.primaryMuted : theme.primaryForeground) : quiet ? theme.mutedForeground : theme.foreground;
  return <RNText {...props} style={[styles[variant], { color }, style]} />;
}

/**
 * The iOS Dynamic Type styles at their default (Large) size (HIG Typography, iOS sizes), with
 * Apple's size-specific tracking: tight on large text, near zero on body, slightly open on small
 * caps. Hierarchy comes from weight and size together, never from light weights. Text scales with
 * the person's text size setting.
 * - `display` Large Title 34/41 bold, `title` Title 1 28/34 bold, `section` Title 2 22/28 bold
 *   (section headers on the page), `cardTitle` Title 3 20/25 semibold (a card's own title).
 * - `heading` Headline 17/22 semibold, `body` Body 17/22, `muted` Subhead 15/20, `footnote` Footnote
 *   13/18 (also a stat's label). No capitalised eyebrow captions (owner decision, 6 November 2026).
 */
const styles = StyleSheet.create({
  stat: { fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.6, fontVariant: ['tabular-nums'] },
  display: { fontSize: 34, lineHeight: 41, fontWeight: '700', letterSpacing: -0.8 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.6 },
  section: { fontSize: 22, lineHeight: 28, fontWeight: '700', letterSpacing: -0.4 },
  lead: { fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: -0.4 },
  cardTitle: { fontSize: 20, lineHeight: 25, fontWeight: '600', letterSpacing: -0.4 },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.4 },
  body: { fontSize: 17, lineHeight: 22, letterSpacing: -0.4 },
  muted: { fontSize: 15, lineHeight: 20, letterSpacing: -0.2 },
  footnote: { fontSize: 13, lineHeight: 18, letterSpacing: -0.1 },
});
