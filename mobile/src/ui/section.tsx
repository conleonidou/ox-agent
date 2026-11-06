import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Chevron } from './glyph';
import { PressableScale } from './motion';
import { Text } from './text';
import { spacing } from './theme';

/**
 * A section header on the grouped page, in bold Title 2, with an optional secondary line. When it
 * opens something it gets a trailing chevron and becomes one button (HIG VoiceOver: use titles and
 * headings to convey hierarchy).
 */
export function SectionHeader({
  title,
  description,
  onPress,
  accessibilityHint,
}: {
  title: string;
  description?: ReactNode;
  onPress?: () => void;
  accessibilityHint?: string;
}) {
  const body = (
    <View style={styles.text}>
      <View style={styles.titleRow}>
        <Text variant="section" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {onPress !== undefined ? <Chevron /> : null}
      </View>
      {description !== undefined ? <Text variant="muted">{description}</Text> : null}
    </View>
  );
  if (onPress === undefined) return <View style={styles.header}>{body}</View>;
  return (
    <PressableScale style={styles.header} onPress={onPress} accessibilityRole="button" accessibilityLabel={title} accessibilityHint={accessibilityHint}>
      {body}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing[1] },
  text: { gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  title: { flexShrink: 1 },
});
