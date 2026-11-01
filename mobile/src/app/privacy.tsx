import { ScrollView, StyleSheet, View } from 'react-native';

import { Card, CardContent, CardDescription, CardHeader, CardTitle, Text, spacing, useTheme } from '@/ui';

/** States only what is true of this build. Update it in the same change as any behaviour it describes. */
const SECTIONS: readonly { title: string; body: string }[] = [
  {
    title: 'On this iPhone only',
    body: 'Your purchases, the relationships the agent derives from them and the evidence behind each conclusion are stored in a private database on this iPhone. The app contains no networking code: nothing is sent to us, merchants or anyone else.',
  },
  {
    title: 'Not in backups',
    body: 'Your memory is excluded from iCloud and computer backups. It is not restored on a new or reset iPhone.',
  },
  {
    title: 'Deterministic conclusions',
    body: 'Relationships, gaps and explanations come from fixed rules over your local records, never from a language model. Every conclusion lists the purchases it relies on, and deleting a purchase removes what was derived from it.',
  },
  {
    title: 'Sample data',
    body: 'The Coffee Lab sample is fictional and kept in a separate store. Exploring it never adds to or changes your personal memory.',
  },
  {
    title: 'Sources',
    body: 'No purchase source is connected yet. Apple Pay purchases will only be recorded after you set up the Wallet automation yourself.',
  },
];

export default function PrivacyCenter() {
  const theme = useTheme();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}>
      <View style={styles.intro}>
        <Text variant="muted">How OX Agent handles your information in this version.</Text>
      </View>
      {SECTIONS.map((s) => (
        <Card key={s.title}>
          <CardHeader>
            <CardTitle>{s.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <CardDescription>{s.body}</CardDescription>
          </CardContent>
        </Card>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5], gap: spacing[4] },
  intro: { gap: spacing[2] },
});
