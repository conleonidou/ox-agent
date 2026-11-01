import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { LifeGraphProvider } from '@/state/life-graph';
import { Button, useTheme } from '@/ui';

/** Navigation chrome lives in the native header: wayfinding without taking content space. */
function PrivacyButton() {
  const router = useRouter();
  return (
    <Button size="sm" variant="ghost" onPress={() => router.push('/privacy')} accessibilityLabel="Privacy Center">
      Privacy
    </Button>
  );
}

export default function RootLayout() {
  const theme = useTheme();
  return (
    <KeyboardProvider>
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
          <Stack.Screen name="index" options={{ title: 'OX Agent', headerRight: PrivacyButton }} />
          <Stack.Screen name="relationship/[merchantId]" options={{ title: '', headerLargeTitle: false, headerBackTitle: 'Home' }} />
          <Stack.Screen name="privacy" options={{ title: 'Privacy', headerBackTitle: 'Home' }} />
          <Stack.Screen
            name="wallet-setup"
            options={{
              title: 'Apple Pay recording',
              headerLargeTitle: false,
              presentation: 'formSheet',
              sheetAllowedDetents: [0.6, 1],
              sheetGrabberVisible: true,
              sheetCornerRadius: 24,
            }}
          />
          <Stack.Screen
            name="lead/[merchantId]"
            options={{
              title: 'Subscribe',
              headerLargeTitle: false,
              presentation: 'formSheet',
              sheetAllowedDetents: [0.85, 1],
              sheetGrabberVisible: true,
              sheetCornerRadius: 24,
            }}
          />
          <Stack.Screen name="chat" options={{ title: 'OX Agent', headerLargeTitle: false, headerTransparent: false, headerBackTitle: 'Home' }} />
        </Stack>
      </LifeGraphProvider>
    </KeyboardProvider>
  );
}
