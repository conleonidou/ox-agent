import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/** A quiet caveat under content, marked with a small (i): what a conclusion does not prove, for example. */
export function Footnote({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.row}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.info, { borderColor: theme.mutedForeground }]}>
        <Text style={[styles.i, { color: theme.mutedForeground }]}>i</Text>
      </View>
      <Text variant="footnote" style={styles.text}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  info: { width: 15, height: 15, marginTop: 1.5, borderWidth: 1.2, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  i: { fontSize: 10, lineHeight: 12, fontWeight: '700' },
  text: { flex: 1 },
});
