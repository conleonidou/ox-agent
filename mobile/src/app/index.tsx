import { Stack } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

export default function Home() {
  return (
    <>
      <Stack.Screen options={{ title: 'OX Agent' }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>LOCAL MEMORY</Text>
        <Text style={styles.title}>What My Agent Knows</Text>
        <Text style={styles.body}>
          Your purchases, patterns and the evidence behind them stay on this iPhone. Nothing is
          sent anywhere.
        </Text>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Coming next</Text>
          <Text style={styles.body}>
            The deterministic core, on-device storage and the Coffee Lab sample arrive in the next
            slices.
          </Text>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 16 },
  eyebrow: { fontSize: 12, fontWeight: '600', letterSpacing: 1, color: '#2E6B62' },
  title: { fontSize: 28, fontWeight: '700' },
  body: { fontSize: 17, lineHeight: 24 },
  card: { padding: 20, borderRadius: 16, backgroundColor: '#E3EFEA', gap: 8 },
  cardTitle: { fontSize: 20, fontWeight: '600' },
});
