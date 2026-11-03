import { Stack, useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { LifeGraphProvider } from '@/state/life-graph';
import { PressableScale, Text, useTheme } from '@/ui';

/** Deep links into a sheet or a place still open over home. */
export const unstable_settings = { anchor: 'index' };

/**
 * Navigation chrome lives in the native header: wayfinding without taking content space. iOS draws
 * the header button's glass capsule itself, so the label adds no stroke of its own.
 */
function PrivacyButton() {
  const router = useRouter();
  return (
    <PressableScale onPress={() => router.push('/privacy')} accessibilityRole="button" accessibilityLabel="Privacy Center" hitSlop={8}>
      <Text variant="heading" style={styles.headerAction}>
        Privacy
      </Text>
    </PressableScale>
  );
}

export default function RootLayout() {
  const theme = useTheme();
  return (
    <GestureHandlerRootView style={styles.root}>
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
            <Stack.Screen name="index" options={{ title: 'OX', headerRight: PrivacyButton }} />
            <Stack.Screen name="example" options={{ title: 'Fictional example', headerBackTitle: 'Home' }} />
            <Stack.Screen
              name="relationship/[merchantId]"
              options={({ route }) => ({
                title: '',
                headerLargeTitle: false,
                // A place opened from the fictional example goes back to the example.
                headerBackTitle: (route.params as { memory?: string } | undefined)?.memory === 'sample' ? 'Example' : 'Home',
              })}
            />
            <Stack.Screen name="privacy" options={{ title: 'Privacy', headerBackTitle: 'Home' }} />
            <Stack.Screen name="model-check" options={{ title: 'Model check', headerBackTitle: 'Home' }} />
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
              name="visit-setup"
              options={{
                title: 'Visit recording',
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
                sheetAllowedDetents: [1],
                sheetGrabberVisible: true,
                sheetCornerRadius: 24,
              }}
            />
            {/* Asking OX unfolds from the bottom over home rather than moving to another screen. */}
            <Stack.Screen
              name="chat"
              options={{
                title: 'OX',
                headerLargeTitle: false,
                presentation: 'formSheet',
                sheetAllowedDetents: [1],
                sheetGrabberVisible: true,
                sheetCornerRadius: 24,
              }}
            />
          </Stack>
        </LifeGraphProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerAction: { paddingHorizontal: 8 },
});
