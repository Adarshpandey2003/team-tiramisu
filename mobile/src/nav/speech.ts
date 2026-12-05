// Spoken turn prompts (expo-speech: Android's text-to-speech, works in Expo Go). English, British metres.
import * as Speech from 'expo-speech'

export function say(text: string, interrupt = false): void {
  try {
    if (interrupt) void Speech.stop()
    Speech.speak(text, { language: 'en-GB', rate: 1.0, pitch: 1.0 })
  } catch {
    // no TTS engine: guidance stays on screen
  }
}

export function hush(): void {
  try {
    void Speech.stop()
  } catch {
    // ignore
  }
}

/** "Turn right onto X" -> "turn right onto X" (after "In 500 metres, "). */
export const lowerFirst = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s)
