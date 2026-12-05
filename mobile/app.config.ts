// Tiramisu Crew: the ambulance crew app of Time is Brain (Expo dev build, Android first).
// Native modules (llama.rn, speech recognition, MapLibre) need a development build, not Expo Go.
import type { ConfigContext, ExpoConfig } from 'expo/config'

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Tiramisu Crew',
  slug: 'tiramisu-crew',
  owner: 'avinash12291',
  // EAS project (expo.dev/@avinash12291/tiramisu-crew), created with `eas init`.
  extra: { ...config.extra, eas: { projectId: 'eb18acaf-8e63-43a8-a77a-2d0a5bb89000' } },
  scheme: 'tiramisucrew',
  version: '1.0.0',
  // Phones in portrait, tablets in either.
  orientation: 'default',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'com.tiramisu.crew',
    supportsTablet: true,
  },
  android: {
    package: 'com.tiramisu.crew',
    adaptiveIcon: {
      backgroundColor: '#1b1b1b',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Minimal: the backend over Wi-Fi, the microphone for spoken questions (on-device recognition), the position
    // while "Start driving" is open (foreground only, never stored) and vibration for the new-case alarm.
    permissions: [
      'android.permission.INTERNET',
      'android.permission.RECORD_AUDIO',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.VIBRATE',
    ],
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
    ],
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    'expo-font',
    'expo-secure-store',
    [
      'expo-build-properties',
      {
        android: {
          // The backend runs on a laptop in the same Wi-Fi, over plain http (dev / hackathon only).
          usesCleartextTraffic: true,
          // llama.rn ships arm64-v8a + x86_64 prebuilt libs; phones are arm64 only: smaller APK, faster build.
          buildArchs: ['arm64-v8a'],
        },
      },
    ],
    [
      'expo-speech-recognition',
      {
        microphonePermission: 'Speak a question to the case assistant. Audio is not recorded or stored.',
        speechRecognitionPermission: 'Turn a spoken question into text for the case assistant.',
        androidSpeechServicePackages: ['com.google.android.as', 'com.google.android.googlequicksearchbox'],
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission: 'Turn-by-turn navigation to the patient and the stroke hospital. Your position is not stored.',
        isAndroidBackgroundLocationEnabled: false,
      },
    ],
    // MapLibre Native: the 3D navigation map of the dev build (Expo Go falls back to the Leaflet WebView map).
    '@maplibre/maplibre-react-native',
    // llama.cpp binding: adds <uses-native-library libOpenCL.so / libcdsprpc.so required=false> for the
    // optional Adreno GPU (OpenCL) path. iOS entitlements off: this app targets Android.
    ['llama.rn', { enableEntitlements: false, forceCxx20: true, enableOpenCLAndHexagon: true }],
  ],
  experiments: { typedRoutes: false },
})
