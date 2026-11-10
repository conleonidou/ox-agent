import { router, Stack } from 'expo-router';
import { StyleSheet, useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { LifeGraphProvider } from '@/state/life-graph';
import { themeFor, useTheme } from '@/ui';

/** Deep links into a sheet or a place still open over home. */
export const unstable_settings = { anchor: 'index' };

/**
 * Navigation chrome lives in the native header, so iOS draws its buttons as Liquid Glass circles
 * with SF Symbols and the bar's scroll-edge effect (HIG Toolbars: prefer system symbols without
 * borders; HIG Layout: prefer scroll-edge effects to solid backgrounds beneath controls).
 */
const action = (label: string, name: 'creditcard' | 'location' | 'sparkles', href: '/wallet-setup' | '/visit-setup' | '/example') => ({
  type: 'action' as const,
  label,
  icon: { type: 'sfSymbol' as const, name },
  state: 'off' as const,
  onPress: () => router.push(href),
});

/**
 * Home's bar: a More menu for the screens that are opened rarely (how OX records, and the example),
 * so home's content is only what OX knows (owner, 10 November 2026; HIG Menus: a More button for
 * items that don't need prominence), then the Privacy Center.
 */
const homeItems = () => [
  {
    type: 'menu' as const,
    label: 'More',
    icon: { type: 'sfSymbol' as const, name: 'ellipsis' as const },
    accessibilityLabel: 'More',
    menu: {
      items: [
        action('Apple Pay recording', 'creditcard', '/wallet-setup'),
        action('Visit recording', 'location', '/visit-setup'),
        action('Fictional example', 'sparkles', '/example'),
      ],
    },
  },
  {
    type: 'button' as const,
    label: 'Privacy',
    icon: { type: 'sfSymbol' as const, name: 'hand.raised' as const },
    accessibilityLabel: 'Privacy Center',
    onPress: () => router.push('/privacy'),
  },
];

/** A sheet's dismissal, on the leading edge as a Close symbol (HIG Sheets, Modality). */
const closeItems = () => [
  {
    type: 'button' as const,
    label: 'Close',
    icon: { type: 'sfSymbol' as const, name: 'xmark' as const },
    accessibilityLabel: 'Close',
    onPress: () => router.back(),
  },
];

export default function RootLayout() {
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  // A sheet's page takes Dark Mode's elevated background, so it advances over home (HIG Dark Mode).
  const sheet = {
    headerLargeTitle: false,
    presentation: 'formSheet' as const,
    sheetGrabberVisible: true,
    sheetCornerRadius: 28,
    contentStyle: { backgroundColor: themeFor(scheme, true).background },
    unstable_headerLeftItems: closeItems,
  };
  return (
    <GestureHandlerRootView style={styles.root}>
      <KeyboardProvider>
        <LifeGraphProvider>
          <StatusBar style="auto" />
          <Stack
            screenOptions={{
              headerLargeTitle: true,
              headerTransparent: true,
              headerShadowVisible: false,
              headerLargeTitleShadowVisible: false,
              headerTintColor: theme.foreground,
              contentStyle: { backgroundColor: theme.background },
            }}>
            <Stack.Screen name="index" options={{ title: 'OX', unstable_headerRightItems: homeItems }} />
            <Stack.Screen name="example" options={{ title: 'Fictional example', headerBackTitle: 'Home' }} />
            <Stack.Screen
              name="places"
              options={({ route }) => ({
                title: 'Places',
                // The full list opened from the fictional example goes back to the example.
                headerBackTitle: (route.params as { memory?: string } | undefined)?.memory === 'sample' ? 'Example' : 'Home',
              })}
            />
            <Stack.Screen
              name="relationship/[merchantId]"
              options={({ route }) => ({
                title: '',
                headerLargeTitle: false,
                // A place opened from the full list goes back to it; from the fictional example, to the example.
                headerBackTitle:
                  (route.params as { from?: string } | undefined)?.from === 'places'
                    ? 'Places'
                    : (route.params as { memory?: string } | undefined)?.memory === 'sample'
                      ? 'Example'
                      : 'Home',
              })}
            />
            <Stack.Screen
              name="key-place/[id]"
              options={({ route }) => ({
                title: '',
                headerLargeTitle: false,
                headerBackTitle: (route.params as { memory?: string } | undefined)?.memory === 'sample' ? 'Example' : 'Back',
              })}
            />
            <Stack.Screen name="privacy"options={{ title: 'Privacy', headerBackTitle: 'Home' }} />
            <Stack.Screen name="model-check" options={{ title: 'Model check', headerBackTitle: 'Home' }} />
            <Stack.Screen name="wallet-setup" options={{ ...sheet, title: 'Apple Pay recording', sheetAllowedDetents: [0.6, 1] }} />
            <Stack.Screen name="visit-setup" options={{ ...sheet, title: 'Visit recording', sheetAllowedDetents: [0.6, 1] }} />
            <Stack.Screen name="lead/[merchantId]" options={{ ...sheet, title: 'Subscribe', sheetAllowedDetents: [1] }} />
            <Stack.Screen name="same-place/[merchantId]" options={{ ...sheet, title: 'Same place as…', sheetAllowedDetents: [1] }} />
            {/* One height, so no grabber; the screen sets its own title, Cancel and Done. An opaque bar keeps the map below the title. */}
            <Stack.Screen
              name="move-pin/[merchantId]"
              options={{ ...sheet, title: 'Move pin', sheetAllowedDetents: [1], sheetGrabberVisible: false, headerTransparent: false, headerStyle: { backgroundColor: themeFor(scheme, true).background } }}
            />
            {/* The welcome and the guided setup cover home, which is already loaded behind them (docs/welcome-setup-design.md, 3.2). */}
            <Stack.Screen name="welcome" options={{ presentation: 'fullScreenModal', headerShown: false }} />
            <Stack.Screen name="setup" options={{ presentation: 'fullScreenModal', headerShown: false }} />
            {/* Asking OX unfolds from the bottom over home rather than moving to another screen. */}
            <Stack.Screen name="chat" options={{ ...sheet, title: 'OX', sheetAllowedDetents: [1] }} />
          </Stack>
        </LifeGraphProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
