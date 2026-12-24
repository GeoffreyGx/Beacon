import type { ReactNode } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useAlertsSync } from '../lib/alerts';
import { useAnalytics } from '../lib/analytics';
import { useAutoUpdate } from '../lib/appUpdate';
// Also defines the background timetable task: must be imported at startup.
import { useEdtTaskSync, useNotificationTaps } from '../lib/edtBackground';
import { I18nProvider, t } from '../lib/i18n';
import { useMockApi } from '../lib/mockApi';
import { allowsLandscape, LandscapeProvider } from '../lib/orientation';
import { SessionProvider } from '../lib/sessionContext';
import { AppThemeProvider, useAppTheme } from '../lib/theme';

export default function RootLayout() {
  useAnalytics();
  useAutoUpdate();
  useAlertsSync();
  useEdtTaskSync();
  useNotificationTaps();
  return (
    <I18nProvider>
      <AppThemeProvider>
        <MockApiGate>
          <SessionProvider>
            <ThemedStack />
          </SessionProvider>
        </MockApiGate>
      </AppThemeProvider>
    </I18nProvider>
  );
}

/**
 * Development builds: waits for the mock API setting (mockApi.ts) before anything can make a request, so a
 * mock session never reaches the real services (and the reverse). Release builds render at once.
 */
function MockApiGate({ children }: { children: ReactNode }) {
  const { loaded } = useMockApi();
  return loaded ? children : null;
}

function ThemedStack() {
  const { scheme, colors } = useAppTheme();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  // Only Mon EDT and Salles follow the device's rotation; every other screen is locked in portrait.
  const landscape = allowsLandscape(useSegments());
  // Navigation theme drives native headers, the tab bar and screen backgrounds.
  const navTheme = {
    ...base,
    colors: {
      ...base.colors,
      background: colors.bg,
      card: colors.bg,
      text: colors.text,
      border: colors.border,
      primary: colors.primary,
    },
  };

  return (
    <ThemeProvider value={navTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <LandscapeProvider value={landscape}>
        <Stack screenOptions={{ orientation: 'portrait' }}>
          <Stack.Screen
            name="(tabs)"
            options={{ headerShown: false, title: 'Beacon', orientation: landscape ? 'default' : 'portrait' }}
          />
          <Stack.Screen name="login" options={{ title: t('nav.login') }} />
          <Stack.Screen name="izly-login" options={{ title: t('nav.izlyLogin') }} />
          <Stack.Screen name="card" options={{ title: t('nav.card') }} />
          <Stack.Screen name="settings" options={{ title: t('nav.settings') }} />
          <Stack.Screen name="privacy" options={{ title: t('nav.privacy') }} />
          <Stack.Screen name="changes" options={{ title: t('nav.changes') }} />
          <Stack.Screen name="itinerary" options={{ title: t('nav.itinerary') }} />
        </Stack>
      </LandscapeProvider>
    </ThemeProvider>
  );
}
