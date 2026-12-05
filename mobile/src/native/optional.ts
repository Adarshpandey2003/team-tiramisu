// Native modules that only exist in the development build (not in Expo Go): llama.rn, expo-speech-recognition and
// MapLibre (the 3D navigation map).
// They are required lazily and guarded, so the same JS runs in Expo Go (backend assistant, typed questions) and in
// the dev build (MedGemma on the phone, spoken questions).
import Constants, { ExecutionEnvironment } from 'expo-constants'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { TurboModuleRegistry } from 'react-native'

type LlamaModule = typeof import('llama.rn')
type SpeechModule = typeof import('expo-speech-recognition')
export type MapLibreModule = typeof import('@maplibre/maplibre-react-native')

/** Running inside the Expo Go app from the store (no custom native code). */
export const IS_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient

let llama: LlamaModule | null | undefined
let speech: SpeechModule | null | undefined
let mapLibre: MapLibreModule | null | undefined

/** llama.rn, or null in Expo Go / a build without it. */
export function loadLlama(): LlamaModule | null {
  if (llama !== undefined) return llama
  llama = null
  if (IS_EXPO_GO || !TurboModuleRegistry.get('RNLlama')) return llama
  try {
    llama = require('llama.rn') as LlamaModule
  } catch {
    llama = null
  }
  return llama
}

/** expo-speech-recognition, or null in Expo Go (its import throws there: requireNativeModule). */
export function loadSpeech(): SpeechModule | null {
  if (speech !== undefined) return speech
  speech = null
  // Look the native module up without throwing first: requiring the package when it is missing (Expo Go) makes
  // expo-modules-core throw "Cannot find native module 'ExpoSpeechRecognition'" during module init.
  if (IS_EXPO_GO || !requireOptionalNativeModule('ExpoSpeechRecognition')) return speech
  try {
    speech = require('expo-speech-recognition') as SpeechModule
  } catch {
    speech = null
  }
  return speech
}

/** @maplibre/maplibre-react-native (3D tilted navigation camera), or null in Expo Go / a build without it. Its index
 * calls TurboModuleRegistry.getEnforcing('MLRNCameraModule') at import, which throws where the native side is missing. */
export function loadMapLibre(): MapLibreModule | null {
  if (mapLibre !== undefined) return mapLibre
  mapLibre = null
  if (IS_EXPO_GO || !TurboModuleRegistry.get('MLRNCameraModule')) return mapLibre
  try {
    mapLibre = require('@maplibre/maplibre-react-native') as MapLibreModule
  } catch {
    mapLibre = null
  }
  return mapLibre
}
