import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

type Variant = 'default' | 'secondary' | 'outline';

/** shadcn Badge variants, monochrome. Use instead of custom styled labels. */
export function Badge({ variant = 'default', children }: { variant?: Variant; children: ReactNode }) {
  const theme = useTheme();
  const background =
    variant === 'default' ? theme.primary : variant === 'secondary' ? theme.secondary : 'transparent';
  const foreground =
    variant === 'default' ? theme.primaryForeground : variant === 'secondary' ? theme.secondaryForeground : theme.foreground;
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: background, borderColor: variant === 'outline' ? theme.border : background },
      ]}>
      <Text style={[styles.label, { color: foreground }]}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: 2,
  },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
});
