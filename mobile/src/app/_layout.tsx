import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { LifeGraphProvider } from '@/state/life-graph';
import { useTheme } from '@/ui';

export default function RootLayout() {
  const theme = useTheme();
  return (
    <LifeGraphProvider>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerLargeTitle: true,
          headerShadowVisible: false,
          headerLargeTitleShadowVisible: false,
          headerTintColor: theme.foreground,
          contentStyle: { backgroundColor: theme.background },
        }}>
        <Stack.Screen name="index" options={{ title: 'OX Agent' }} />
        <Stack.Screen name="relationship/[merchantId]" options={{ title: '', headerLargeTitle: false, headerBackTitle: 'Memory' }} />
        <Stack.Screen name="privacy" options={{ title: 'Privacy Center' }} />
        <Stack.Screen name="wallet-setup" options={{ title: 'Apple Pay recording', headerLargeTitle: false, headerBackTitle: 'Memory' }} />
        <Stack.Screen name="chat" options={{ title: 'OX Agent', headerLargeTitle: false, headerTransparent: false, headerBackTitle: 'Memory' }} />
      </Stack>
    </LifeGraphProvider>
  );
}
