import { useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

import { PressableScale } from './motion';
import { Text } from './text';
import { radius, spacing, useTheme } from './theme';

/**
 * A row that slides left to reveal one action, as iOS notifications do: slide, then tap. The action
 * runs only on the tap, never on the slide alone. VoiceOver can't slide the row, so the caller also
 * offers the action as an accessibility action on the row's content.
 */
export function SwipeAction({ label, hint, onAction, children }: { label: string; hint: string; onAction: () => void; children: ReactNode }) {
  const theme = useTheme();
  const swipeable = useRef<SwipeableMethods>(null);
  return (
    <ReanimatedSwipeable
      ref={swipeable}
      friction={1.5}
      rightThreshold={36}
      overshootRight={false}
      childrenContainerStyle={{ backgroundColor: theme.card }}
      renderRightActions={() => (
        <View style={styles.actions}>
          <PressableScale
            style={[styles.action, { backgroundColor: theme.primary }]}
            onPress={() => {
              swipeable.current?.close();
              onAction();
            }}
            accessibilityRole="button"
            accessibilityHint={hint}>
            <Text variant="heading" style={{ color: theme.primaryForeground }}>
              {label}
            </Text>
          </PressableScale>
        </View>
      )}>
      {children}
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  actions: { justifyContent: 'center', paddingLeft: spacing[3] },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing[5], borderRadius: radius.full },
});
