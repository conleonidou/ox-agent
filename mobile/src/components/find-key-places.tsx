import { Alert as NativeAlert, StyleSheet, View } from 'react-native';

import { useLifeGraph } from '@/state/life-graph';
import { Button, SwitchRow, haptic, spacing } from '@/ui';

/** The disclosure of docs/key-places-design.md, section 8, word for word. */
export const FIND_KEY_PLACES_LINE =
  'Sends each place’s rounded position, once, to Apple Maps to find a university, airport, stadium or convention centre nearby. Never when, how long or what you bought.';

/**
 * The Find key places switch, off until the person turns it on (decision K6), with its one line, and
 * Delete key places once there is anything to delete. Shared by the visit sheet and the Privacy
 * Center so the two never drift apart.
 */
export function FindKeyPlaces() {
  const { findKeyPlaces, setFindKeyPlaces, deleteKeyPlaces, keyPlaces } = useLifeGraph();
  const confirmDelete = () =>
    NativeAlert.alert('Delete key places?', 'Every landmark OX found and every answer you gave are deleted. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        onPress: () => {
          haptic.remove();
          deleteKeyPlaces();
        },
      },
    ]);
  return (
    <View style={styles.wrap}>
      <SwitchRow
        label="Find key places"
        value={findKeyPlaces}
        onValueChange={setFindKeyPlaces}
        hint="Looks for a university, airport, stadium or convention centre near your places">
        {FIND_KEY_PLACES_LINE}
      </SwitchRow>
      {findKeyPlaces || keyPlaces.length > 0 ? (
        <Button size="sm" variant="secondary" style={styles.delete} onPress={confirmDelete} accessibilityHint="Asks before deleting every landmark and answer">
          Delete key places
        </Button>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing[3] },
  delete: { alignSelf: 'flex-start' },
});
