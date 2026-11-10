import { SymbolView, type SFSymbol } from 'expo-symbols';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import type { StepState } from '@/core/setup';
import { Text, spacing, useTheme } from '@/ui';

/**
 * A setup step's state as a symbol and a word (docs/welcome-setup-design.md, 4.1). The word is
 * always shown, so the state never depends on the symbol alone; the symbol is decorative.
 */
const MARK: Readonly<Record<StepState, { symbol: SFSymbol; word: string }>> = {
  working: { symbol: 'checkmark.circle.fill', word: 'Working' },
  notYet: { symbol: 'circle.dashed', word: 'Not working yet' },
  notWorking: { symbol: 'exclamationmark.circle', word: 'Not working' },
};

export const stateWord = (state: StepState) => MARK[state].word;

/** Ink for Working and Not working, grey for Not working yet. A change cross-fades (200 ms). */
export function StateSymbol({ state, size = 22 }: { state: StepState; size?: number }) {
  const theme = useTheme();
  return (
    <Animated.View key={state} entering={FadeIn.duration(200)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <SymbolView
        name={MARK[state].symbol}
        size={size}
        weight="semibold"
        type="monochrome"
        tintColor={state === 'notYet' ? theme.mutedForeground : theme.foreground}
      />
    </Animated.View>
  );
}

/** The symbol and its word in a row: "✓ Working". */
export function StateMark({ state }: { state: StepState }) {
  return (
    <View style={styles.mark}>
      <StateSymbol state={state} />
      <Text variant="heading">{stateWord(state)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
