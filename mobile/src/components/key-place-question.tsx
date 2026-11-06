import { StyleSheet, View } from 'react-native';

import type { KeyPlace, KeyPlaceAnswer } from '@/core/visits';
import { Button, haptic, spacing } from '@/ui';

export type Answer = KeyPlaceAnswer;

/**
 * What OX's question rests on, in one quiet line: "Zorbas Hod 1 and Coffee Lab", "Zorbas Hod 1,
 * Coffee Lab and 2 more", or for a single place its purchases, "Coffee Lab · 8 purchases".
 */
export function evidenceLine(keyPlace: KeyPlace): string {
  const names = keyPlace.places.map((p) => p.name);
  if (names.length === 0) return '';
  if (names.length === 1) return `${names[0]} · ${keyPlace.purchases} ${keyPlace.purchases === 1 ? 'purchase' : 'purchases'}`;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/**
 * The answers to OX's question about a key place, each a single tap: nothing to type
 * (docs/key-places-design.md, section 6.1). Yes and No share one style and width so neither reads as
 * the expected answer, since the question is deliberately neutral; Not now is the lighter outline
 * (HIG Buttons: distinguish the preferred choice by style, not size). Each answer gives one haptic on
 * the same frame as its visual (Yes commits a fact; No and Not now are choices).
 */
export function AnswerRow({ keyPlace, onAnswer, deferrable = true }: { keyPlace: KeyPlace; onAnswer: (answer: Answer) => void; deferrable?: boolean }) {
  const name = keyPlace.landmark.name;
  const answer = (a: Answer) => {
    if (a === 'YES') haptic.commit();
    else haptic.select();
    onAnswer(a);
  };
  // Each capsule sits in an equal flex cell: Button's style applies inside its Pressable, so the cell
  // is what takes the width.
  return (
    <View style={styles.row}>
      <View style={styles.cell}>
        <Button size="sm" variant="secondary" style={styles.answer} onPress={() => answer('YES')} accessibilityHint={`OX remembers ${name} as a place you spend time`}>
          Yes
        </Button>
      </View>
      <View style={styles.cell}>
        <Button size="sm" variant="secondary" style={styles.answer} onPress={() => answer('NO')} accessibilityHint={`OX won’t ask about ${name} again`}>
          No
        </Button>
      </View>
      {deferrable ? (
        <View style={styles.cell}>
          <Button size="sm" variant="outline" style={styles.answer} onPress={() => answer('NOT_NOW')} accessibilityHint="OX asks again after your next purchase nearby">
            Not now
          </Button>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // 8 pt apart; each capsule is 36 pt tall with 4 pt of hit slop, a 44 pt target.
  row: { flexDirection: 'row', gap: spacing[2] },
  cell: { flex: 1 },
  answer: { paddingHorizontal: spacing[2] },
});
