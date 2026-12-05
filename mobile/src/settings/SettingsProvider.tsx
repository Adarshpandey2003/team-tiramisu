// Crew settings: backend URL, unit, on-device model preferences (AsyncStorage) and an optional Hugging Face token
// (SecureStore). No case data is ever stored here.
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { DEFAULT_API_URL, normalizeBaseUrl, setBackendBaseUrl } from '../config/backend'

export interface LlmPrefs {
  variantId: string
  /** Context window in tokens (prompt with facts ≈ 1.5–2.5k tokens). */
  nCtx: number
  /** CPU threads: the performance cores (Snapdragon 8 Elite: 2 prime + 6 performance). */
  nThreads: number
  /** 0 = CPU only (ARM NEON/i8mm path, the safe default); 99 = all layers on the Adreno GPU via OpenCL (experimental). */
  gpuLayers: number
}

export const DEFAULT_LLM_PREFS: LlmPrefs = { variantId: 'q4_k_m', nCtx: 4096, nThreads: 6, gpuLayers: 0 }

interface Stored {
  backendUrl: string
  unitId: string
  llm: LlmPrefs
  /** Navigation voice prompts off ("Start driving"). Never silences the new-case alarm. */
  navMuted: boolean
}

export interface Settings extends Stored {
  loaded: boolean
  hfToken: string
  setBackendUrl: (url: string) => void
  setUnitId: (id: string) => void
  setLlm: (patch: Partial<LlmPrefs>) => void
  setNavMuted: (muted: boolean) => void
  setHfToken: (token: string) => Promise<void>
}

const KEY = 'tib.crew.settings.v1'
/** Storage must never hold up the first screen: after this, start from the defaults. */
const LOAD_TIMEOUT_MS = 2500
const withTimeout = <T,>(p: Promise<T>, fallback: T): Promise<T> =>
  Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), LOAD_TIMEOUT_MS))])
const TOKEN_KEY = 'tib.hfToken'

const Ctx = createContext<Settings | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState(false)
  const [stored, setStored] = useState<Stored>({ backendUrl: DEFAULT_API_URL, unitId: '', llm: DEFAULT_LLM_PREFS, navMuted: false })
  const [hfToken, setToken] = useState('')

  useEffect(() => {
    void (async () => {
      try {
        const raw = await withTimeout(AsyncStorage.getItem(KEY), null)
        if (raw) {
          const s = JSON.parse(raw) as Partial<Stored>
          const next: Stored = {
            backendUrl: normalizeBaseUrl(s.backendUrl ?? '') || DEFAULT_API_URL,
            unitId: s.unitId ?? '',
            llm: { ...DEFAULT_LLM_PREFS, ...s.llm },
            navMuted: s.navMuted === true,
          }
          setBackendBaseUrl(next.backendUrl)
          setStored(next)
        }
        setToken((await withTimeout(SecureStore.getItemAsync(TOKEN_KEY), null)) ?? '')
      } catch {
        // unreadable settings: start from the defaults
      } finally {
        setLoaded(true)
      }
    })()
  }, [])

  const save = useCallback((update: (s: Stored) => Stored) => {
    setStored((prev) => {
      const next = update(prev)
      setBackendBaseUrl(next.backendUrl)
      void AsyncStorage.setItem(KEY, JSON.stringify(next))
      return next
    })
  }, [])

  const value = useMemo<Settings>(
    () => ({
      ...stored,
      loaded,
      hfToken,
      setBackendUrl: (url) => save((s) => ({ ...s, backendUrl: normalizeBaseUrl(url) || DEFAULT_API_URL })),
      setUnitId: (unitId) => save((s) => ({ ...s, unitId })),
      setLlm: (patch) => save((s) => ({ ...s, llm: { ...s.llm, ...patch } })),
      setNavMuted: (navMuted) => save((s) => ({ ...s, navMuted })),
      setHfToken: async (token) => {
        const t = token.trim()
        if (t) await SecureStore.setItemAsync(TOKEN_KEY, t)
        else await SecureStore.deleteItemAsync(TOKEN_KEY)
        setToken(t)
      },
    }),
    [stored, loaded, hfToken, save],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSettings(): Settings {
  const s = useContext(Ctx)
  if (!s) throw new Error('useSettings outside SettingsProvider')
  return s
}
