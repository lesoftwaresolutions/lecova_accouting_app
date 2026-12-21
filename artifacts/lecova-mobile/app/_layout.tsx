import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import DocumentReaderHost from '@/components/DocumentReaderHost';
import {
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_600SemiBold,
  DMSans_700Bold,
} from '@expo-google-fonts/dm-sans';
import {
  Manrope_400Regular,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from '@expo-google-fonts/manrope';
import { useFonts } from 'expo-font';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { AuthProvider, useAuth } from '@/providers/auth-provider';

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

// Screens anyone may open. Every other screen needs a signed-in user and, in
// shared-backend mode, an account the API has accepted. The API enforces this
// again on every request; this guard only stops signed-out users seeing empty
// screens.
const PUBLIC_SEGMENTS = new Set(['', '(auth)', 'account', '+not-found', '_sitemap']);

function useRouteGuard() {
  const { user, loading, configured, accountStatus } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const first = (segments[0] as string | undefined) ?? '';
  useEffect(() => {
    if (PUBLIC_SEGMENTS.has(first)) return;
    if (!configured) { router.replace('/'); return; }
    if (loading || accountStatus === 'loading') return;
    if (!user || (accountStatus !== 'legacy' && accountStatus !== 'ready')) router.replace('/');
  }, [configured, loading, accountStatus, user, first, router]);
}

function RootLayoutNav() {
  useRouteGuard();
  return (
    <Stack screenOptions={{ headerShown: false, headerBackTitle: 'Back' }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="settings" options={{ presentation: 'modal' }} />
      <Stack.Screen name="add-record" options={{ presentation: 'modal' }} />
      <Stack.Screen name="account" />
      <Stack.Screen name="scan" options={{ presentation: 'modal' }} />
      <Stack.Screen name="import" />
      <Stack.Screen name="invoices" />
      <Stack.Screen name="platforms" />
      <Stack.Screen name="vehicles" />
      <Stack.Screen name="reports" />
      <Stack.Screen name="assistant" />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_600SemiBold,
    DMSans_700Bold,
    Manrope_400Regular,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError && Platform.OS !== 'web') return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <KeyboardProvider>
                <RootLayoutNav />
                <DocumentReaderHost />
              </KeyboardProvider>
            </AuthProvider>
          </QueryClientProvider>
        </ErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
