// Root: fonts (Figtree + JetBrains Mono, as the web's tib theme), react-query, settings, the on-device model.
// Per-weight imports: the packages' index would bundle every weight (~4 MB of fonts).
import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular'
import { Figtree_500Medium } from '@expo-google-fonts/figtree/500Medium'
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold'
import { Figtree_700Bold } from '@expo-google-fonts/figtree/700Bold'
import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono/400Regular'
import { JetBrainsMono_600SemiBold } from '@expo-google-fonts/jetbrains-mono/600SemiBold'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useState } from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { LlmProvider } from '../llm/LlmProvider'
import { SettingsProvider } from '../settings/SettingsProvider'
import { FONTS, FontsReady, useFont, useTheme } from '../theme/tokens'

/** The navigator renders at once; screens that need the stored settings wait for them themselves (index). */
function Screens() {
  const { c, dark } = useTheme()
  const titleFont = useFont('semibold')
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.surface },
          headerTintColor: c.textPrimary,
          headerTitleStyle: { fontFamily: titleFont.fontFamily, fontWeight: titleFont.fontWeight },
          contentStyle: { backgroundColor: c.body },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="crew" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ title: 'Sign in' }} />
        <Stack.Screen name="model" options={{ title: 'On-device model' }} />
      </Stack>
    </>
  )
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    [FONTS.regular]: Figtree_400Regular,
    [FONTS.medium]: Figtree_500Medium,
    [FONTS.semibold]: Figtree_600SemiBold,
    [FONTS.bold]: Figtree_700Bold,
    [FONTS.mono]: JetBrainsMono_400Regular,
    [FONTS.monoSemibold]: JetBrainsMono_600SemiBold,
  })
  // One client per app run; the shared hooks (useUnitCases, useHospitals, useRace) rely on it.
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }))

  // Never block on fonts (they come from Metro, which can be slow over a tunnel): system font until they are in.
  if (fontError) console.warn('Fonts not loaded, using the system font')
  return (
    <FontsReady.Provider value={fontsLoaded && !fontError}>
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <SettingsProvider>
          <LlmProvider>
            <Screens />
          </LlmProvider>
        </SettingsProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
    </FontsReady.Provider>
  )
}
