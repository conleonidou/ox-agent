import { StyleSheet, View } from 'react-native';

import { useTheme } from './theme';

/** shadcn Separator: use instead of ad-hoc border lines. */
export function Separator() {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="none"
      style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.border, alignSelf: 'stretch' }}
    />
  );
}
