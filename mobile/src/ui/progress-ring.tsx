import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { radius, useTheme } from './theme';

/**
 * A thin ring around its child that fills clockwise from the top: `value` in [0, 1], ink on a grey
 * track (HIG Progress indicators: circles fill clockwise). Drawn with plain views, since the app has
 * no vector drawing: each half of the arc is a half ring turned into view behind a clip. Decorative;
 * the row that holds it says the progress in its accessibility label.
 */
export function ProgressRing({ value, size = 48, stroke = 2.5, children }: { value: number; size?: number; stroke?: number; children?: ReactNode }) {
  const theme = useTheme();
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const box = { width: size, height: size };
  const half = { width: size / 2, height: size };
  const ring = [styles.ring, box, { borderWidth: stroke, borderColor: theme.foreground }];
  // The first half turn shows in the right half, the second in the left.
  const first = Math.min(clamped, 0.5) * 360;
  const second = Math.max(clamped - 0.5, 0) * 360;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.center, box]}>
      <View style={[styles.fill, styles.ring, { borderWidth: stroke, borderColor: theme.border }]} />
      {clamped >= 1 ? (
        <View style={[styles.fill, ring]} />
      ) : (
        <>
          {first > 0 ? (
            <View style={[styles.clip, half, { left: size / 2 }]}>
              <View style={[styles.turn, box, { left: -size / 2, transform: [{ rotate: `${first}deg` }] }]}>
                <View style={[styles.clip, half, styles.left]}>
                  <View style={ring} />
                </View>
              </View>
            </View>
          ) : null}
          {second > 0 ? (
            <View style={[styles.clip, half, styles.left]}>
              <View style={[styles.turn, box, styles.left, { transform: [{ rotate: `${second}deg` }] }]}>
                <View style={[styles.clip, half, { left: size / 2 }]}>
                  <View style={[styles.turn, ring, { left: -size / 2 }]} />
                </View>
              </View>
            </View>
          ) : null}
        </>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  fill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
  ring: { borderRadius: radius.full },
  clip: { position: 'absolute', top: 0, overflow: 'hidden' },
  turn: { position: 'absolute', top: 0 },
  left: { left: 0 },
});
