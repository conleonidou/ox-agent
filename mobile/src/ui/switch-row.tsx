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
 * Monochrome: the on track is `switchOn` (ink in light mode, mid grey in dark mode) and the thumb
 * keeps the system appearance, so the two states differ by fill and position, never by colour alone
 * (HIG Toggles: "Make state differences obvious"; "Change a switch's default green only if
 * necessary... be sure it contrasts perceptibly with the uncolored appearance").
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
          // React Native's iOS Switch styles itself `alignSelf: 'flex-start'`, which pinned it to the
          // top of the 44 pt row, about 8 pt above the label's centre. Centre it on the label.
          style={styles.switch}
          // Only the on track is set (monochrome). No ios_backgroundColor, which paints a 16 pt-radius
          // box behind the native switch that no longer matches iOS 26+'s wider shape, and no
          // thumbColor, so the thumb keeps the system's appearance.
          trackColor={{ true: theme.switchOn }}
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
  switch: { alignSelf: 'center' },
});
