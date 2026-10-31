import { Stack } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Separator,
  Text,
  spacing,
  useTheme,
} from '@/ui';

export default function Home() {
  const theme = useTheme();
  return (
    <>
      <Stack.Screen options={{ title: 'OX Agent' }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={styles.content}>
        <View style={styles.intro}>
          <Text variant="eyebrow">Local memory</Text>
          <Text variant="title">What My Agent Knows</Text>
          <Text variant="muted">
            Your purchases, patterns and the evidence behind them stay on this iPhone. Nothing is
            sent anywhere.
          </Text>
        </View>
        <Card>
          <CardHeader>
            <Badge variant="outline">On this iPhone</Badge>
            <CardTitle>Coming next</CardTitle>
            <CardDescription>The agent is being built in small, reviewed steps.</CardDescription>
          </CardHeader>
          <Separator />
          <CardContent>
            <Text>The deterministic core and Privacy Gate</Text>
            <Text>On-device storage with evidence and deletion</Text>
            <Text>The Coffee Lab sample, then your Apple Pay purchases</Text>
          </CardContent>
        </Card>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5], gap: spacing[6] },
  intro: { gap: spacing[2] },
});
