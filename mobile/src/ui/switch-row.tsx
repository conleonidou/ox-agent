import { StyleSheet, Switch, View } from 'react-native';

import { haptic } from './motion';
import { Text } from './text';
import { spacing, useTheme } from './theme';

/**
 * An on/off setting as iOS Settings shows it: the label on the left, a switch on the right, at
 * least 44 pt tall, and an optional line under it saying what the setting does (HIG Toggles: "Use
 * the switch style only in a list row, where the row gives context"; Writing: "explain what the
 * setting does when on"). VoiceOver reads the switch as "<label>, switch button, on/off".
 *
 * Monochrome: the track is the primary ink when on, with the thumb in its foreground so the two
 * states differ by fill and position, never by colour alone (HIG Toggles: "Make state differences
 * obvious").
 */
export function SwitchRow({
  label,
  value,
  onValueChange,
  disabled,
  hint,
  children,
}: {
  label: string;
  value: boolean;
  onValueChange: (on: boolean) => void;
  disabled?: boolean;
  hint?: string;
  children?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Text variant="heading" style={styles.label} importantForAccessibility="no" accessibilityElementsHidden>
          {label}
        </Text>
        <Switch
          value={value}
          disabled={disabled}
          onValueChange={(on) => {
            haptic.select();
            onValueChange(on);
          }}
          trackColor={{ false: theme.muted, true: theme.primary }}
          ios_backgroundColor={theme.muted}
          thumbColor={value ? theme.primaryForeground : undefined}
          accessibilityLabel={label}
          accessibilityHint={hint}
        />
      </View>
      {children !== undefined ? <Text variant="muted">{children}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 2, paddingVertical: spacing[1] },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  label: { flex: 1 },
});
