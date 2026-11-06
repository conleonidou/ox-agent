import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';

import { EASE_OUT, EASE_OUT_CSS, PressableScale } from './motion';
import { Text } from './text';
import { spacing, useTheme } from './theme';

/**
 * Secondary explanation kept one tap away (HIG Disclosure controls): a row with a descriptive label
 * ("Provide a descriptive label indicating what is disclosed or hidden") and a
 * chevron that turns to point down when open, and the text below it. The text is in the tree only
 * while open, so VoiceOver reads it right after the expanded button. Motion: the chevron turns in
 * 200ms and the text fades in over 180ms, both ease-out; Reduce Motion keeps the fade only.
 */
export function Disclosure({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.wrap}>
      <PressableScale
        style={styles.row}
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint ?? (open ? 'Hides the details' : 'Shows the details')}
        accessibilityState={{ expanded: open }}>
        <Text variant="muted" style={[styles.label, { color: theme.foreground }]}>
          {label}
        </Text>
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            {
              transitionProperty: 'transform',
              transitionDuration: reduced ? '0ms' : '200ms',
              transitionTimingFunction: EASE_OUT_CSS,
            },
            { transform: [{ rotate: open ? '90deg' : '0deg' }] },
          ]}>
          <Text style={[styles.chevron, { color: theme.ring }]}>›</Text>
        </Animated.View>
      </PressableScale>
      {open ? (
        <Animated.View entering={FadeIn.duration(180).easing(EASE_OUT)} style={styles.body}>
          {children}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing[1] },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  label: { flex: 1, fontWeight: '600' },
  chevron: { fontSize: 22, lineHeight: 24, fontWeight: '500' },
  body: { gap: spacing[2], paddingBottom: spacing[1] },
});
