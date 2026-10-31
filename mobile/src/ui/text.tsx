import { StyleSheet, Text as RNText, type TextProps } from 'react-native';

import { useTheme } from './theme';

type Variant = 'title' | 'heading' | 'body' | 'muted' | 'eyebrow';

/** Typography with semantic colors only; text always lives in a Text component. */
export function Text({ variant = 'body', style, ...props }: TextProps & { variant?: Variant }) {
  const theme = useTheme();
  const color = variant === 'muted' || variant === 'eyebrow' ? theme.mutedForeground : theme.foreground;
  return <RNText {...props} style={[styles[variant], { color }, style]} />;
}

const styles = StyleSheet.create({
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.4 },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 24 },
  muted: { fontSize: 15, lineHeight: 20 },
  eyebrow: { fontSize: 12, lineHeight: 16, fontWeight: '600', letterSpacing: 1, textTransform: 'uppercase' },
});
