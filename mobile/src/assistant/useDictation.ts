// Spoken questions for the assistant (expo-speech-recognition, dev build only; Expo Go: typed questions).
// On-device recognition when the offline English pack is installed, so the audio stays on the phone; otherwise the
// phone's online recognizer (marked "cloud", synthetic demo data only) while Android downloads the offline pack.
// Audio is never recorded or stored by this app.
import { useCallback, useEffect, useRef, useState } from 'react'
import { loadSpeech } from '../native/optional'

const LANG = 'en-US'
/** Google's on-device speech service: the one that reports which offline languages are installed. */
const ON_DEVICE_SERVICE = 'com.google.android.as'

export type DictationMode = 'on-device' | 'cloud'

export function useDictation(onText: (text: string, isFinal: boolean) => void) {
  const mod = loadSpeech()
  const [isListening, setListening] = useState(false)
  const [issue, setIssue] = useState<string | null>(null)
  const [mode, setMode] = useState<DictationMode | null>(null)
  const handler = useRef(onText)
  const modeRef = useRef<DictationMode | null>(null)
  const retriedCloud = useRef(false)
  const askedDownload = useRef(false)
  useEffect(() => {
    handler.current = onText
  }, [onText])

  /** Is offline English installed? null = cannot tell (older Android / other service). */
  const offlineEnglishInstalled = useCallback(async (): Promise<boolean | null> => {
    const m = mod?.ExpoSpeechRecognitionModule
    if (!m || !m.supportsOnDeviceRecognition()) return false
    try {
      const { installedLocales } = await m.getSupportedLocales({ androidRecognitionServicePackage: ON_DEVICE_SERVICE })
      if (!installedLocales.length) return null
      return installedLocales.some((l) => l.toLowerCase().replace('_', '-').startsWith('en'))
    } catch {
      return null
    }
  }, [mod])

  /** Ask Android to fetch the offline English pack (Android 14+: queued in the background). Fire and forget. */
  const downloadOffline = useCallback(async (): Promise<string | null> => {
    const m = mod?.ExpoSpeechRecognitionModule
    if (!m) return null
    try {
      const r = await m.androidTriggerOfflineModelDownload({ locale: LANG })
      return r.status === 'download_success'
        ? 'Offline English is installed: speech now stays on the phone.'
        : r.status === 'download_scheduled'
          ? 'Offline English is downloading (may wait for Wi-Fi). Until then the online recognizer is used.'
          : 'Follow the dialog to install offline English.'
    } catch {
      return null
    }
  }, [mod])

  const begin = useCallback(
    (onDevice: boolean) => {
      const m = mod?.ExpoSpeechRecognitionModule
      if (!m) return
      const next: DictationMode = onDevice ? 'on-device' : 'cloud'
      modeRef.current = next
      setMode(next)
      m.start({
        lang: LANG,
        interimResults: true,
        continuous: false,
        requiresOnDeviceRecognition: onDevice,
        ...(onDevice ? { androidRecognitionServicePackage: ON_DEVICE_SERVICE } : {}),
        addsPunctuation: true,
      })
    },
    [mod],
  )

  useEffect(() => {
    const m = mod?.ExpoSpeechRecognitionModule
    if (!m) return
    const subs = [
      m.addListener('start', () => setListening(true)),
      m.addListener('end', () => setListening(false)),
      m.addListener('result', (e) => {
        const text = e.results[0]?.transcript ?? ''
        if (text) handler.current(text, e.isFinal)
      }),
      m.addListener('error', (e) => {
        setListening(false)
        // Offline pack missing or broken: retry once with the online recognizer instead of failing.
        if (modeRef.current === 'on-device' && !retriedCloud.current &&
            (e.error === 'language-not-supported' || e.error === 'service-not-allowed' || e.error === 'network')) {
          retriedCloud.current = true
          setIssue('Offline English is not installed on this phone: using the online recognizer (synthetic data only).')
          if (!askedDownload.current) {
            askedDownload.current = true
            void downloadOffline()
          }
          begin(false)
          return
        }
        setIssue(
          e.error === 'not-allowed'
            ? 'The microphone is blocked. Allow it in the phone settings, or type.'
            : e.error === 'aborted'
              ? null
              : e.error === 'network'
                ? 'The online recognizer needs internet. Type, or install offline English.'
                : 'Nothing was heard. Try again, or type.',
        )
      }),
    ]
    return () => subs.forEach((s) => s.remove())
  }, [mod, begin, downloadOffline])

  const start = useCallback(async () => {
    setIssue(null)
    retriedCloud.current = false
    const m = mod?.ExpoSpeechRecognitionModule
    if (!m) {
      setIssue('Speaking needs the development build. Type your question here.')
      return
    }
    try {
      const perm = await m.requestPermissionsAsync()
      if (!perm.granted) {
        setIssue('The microphone is blocked. Allow it in the phone settings, or type.')
        return
      }
      const installed = await offlineEnglishInstalled()
      if (installed === false) {
        // Use the online recognizer now; ask Android once to fetch the offline pack for next time.
        if (!askedDownload.current) {
          askedDownload.current = true
          void downloadOffline()
        }
        begin(false)
      } else {
        begin(true) // installed, or unknown: try on-device first, the error handler falls back to online
      }
    } catch {
      setIssue('Speech recognition is not available on this phone. Type instead.')
    }
  }, [mod, offlineEnglishInstalled, downloadOffline, begin])

  const stop = useCallback(() => {
    try {
      mod?.ExpoSpeechRecognitionModule.stop()
    } catch {
      // not listening
    }
  }, [mod])

  const abort = useCallback(() => {
    try {
      mod?.ExpoSpeechRecognitionModule.abort()
    } catch {
      // not listening
    }
    setListening(false)
  }, [mod])

  return { available: !!mod, isListening, issue, mode, start, stop, abort, downloadOffline }
}
