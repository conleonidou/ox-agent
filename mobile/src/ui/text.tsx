import { StyleSheet, Text as RNText, type TextProps } from 'react-native';

import { useTheme } from './theme';

type Variant = 'display' | 'title' | 'heading' | 'body' | 'muted' | 'eyebrow';

/** Typography with semantic colors only; text always lives in a Text component. */
export function Text({ variant = 'body', style, ...props }: TextProps & { variant?: Variant }) {
  const theme = useTheme();
  const color = variant === 'muted' || variant === 'eyebrow' ? theme.mutedForeground : theme.foreground;
  return <RNText {...props} style={[styles[variant], { color }, style]} />;
}

/**
 * Apple's type discipline: tracking is size-specific (tight on large text, near zero on body,
 * slightly open on small caps) and leading tightens as size grows. Hierarchy comes from weight
 * and size together. Sizes follow iOS Dynamic Type defaults, and text scales with the user's setting.
 */
const styles = StyleSheet.create({
  display: { fontSize: 34, lineHeight: 40, fontWeight: '700', letterSpacing: -0.8 },
  title: { fontSize: 28, lineHeight: 33, fontWeight: '700', letterSpacing: -0.6 },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.4 },
  body: { fontSize: 17, lineHeight: 24, letterSpacing: -0.4 },
  muted: { fontSize: 15, lineHeight: 20, letterSpacing: -0.2 },
  eyebrow: { fontSize: 12, lineHeight: 16, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase' },
});
