// On-device MedGemma (llama.cpp via llama.rn): find / download the GGUF, load it, run the assistant prompt, unload.
// One context for the whole app (a 4B model takes ~3 GB of RAM: never two). Prompts and answers are never logged.
import { useKeepAwake } from 'expo-keep-awake'
import { DownloadTask, File } from 'expo-file-system'
import type { LlamaContext } from 'llama.rn'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'
import { IS_EXPO_GO, loadLlama } from '../native/optional'
import { useSettings } from '../settings/SettingsProvider'
import { downloadUrl, modelName, variantById, type ModelVariant } from './catalog'
import { deleteFile, ensureModelsDir, finalFile, loadPaused, partFile, pickModel, savePaused, type FoundModel } from './modelFiles'
import { REPLY_SCHEMA, type ChatMessage } from './prompt'

/** `unsupported`: Expo Go (or a build without llama.rn): the backend answers. */
export type LlmStatus = 'unsupported' | 'checking' | 'absent' | 'downloading' | 'paused' | 'downloaded' | 'loading' | 'ready' | 'error'

export interface LoadInfo {
  gpu: boolean
  reasonNoGPU: string
  loadMs: number
  nCtx: number
  nThreads: number
  gpuLayers: number
  desc: string
}

export interface Llm {
  status: LlmStatus
  /** llama.rn is in this build (false in Expo Go). */
  supported: boolean
  isExpoGo: boolean
  variant: ModelVariant
  model: FoundModel | null
  download: { written: number; total: number } | null
  loadProgress: number
  error: string | null
  info: LoadInfo | null
  /** Name for the answer badge. */
  name: string
  refresh: () => void
  startDownload: () => void
  pauseDownload: () => void
  resumeDownload: () => void
  cancelDownload: () => void
  removeModel: () => void
  load: () => Promise<void>
  unload: () => Promise<void>
  /** Runs one chat completion constrained to the {reply, suggestions} JSON schema. Throws if not ready. */
  generate: (messages: ChatMessage[], opts: { signal?: AbortSignal; onToken?: (n: number) => void; timeoutMs?: number }) => Promise<string>
}

const Ctx = createContext<Llm | null>(null)

// Gemma's end-of-turn markers.
const STOP = ['<end_of_turn>', '<eos>']
/** Free the model only after this long in the background (or on Android's low-memory warning). */
const BACKGROUND_UNLOAD_MS = 10 * 60_000

/** Gemma 3 chat format by hand (the jinja template folds the system prompt into the first user turn the same way). */
function gemmaPrompt(messages: ChatMessage[]): string {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const turns = messages.filter((m) => m.role !== 'system')
  return (
    turns
      .map((m, i) => `<start_of_turn>${m.role === 'assistant' ? 'model' : 'user'}\n${i === 0 && system ? `${system}\n\n` : ''}${m.content}<end_of_turn>\n`)
      .join('') + '<start_of_turn>model\n'
  )
}

function KeepAwake() {
  useKeepAwake('tib-model-download')
  return null
}

export function LlmProvider({ children }: { children: ReactNode }) {
  const { llm: prefs, hfToken, loaded: settingsLoaded } = useSettings()
  const variant = variantById(prefs.variantId)
  const supported = !!loadLlama()
  const [status, setStatus] = useState<LlmStatus>(supported ? 'checking' : 'unsupported')
  const [model, setModel] = useState<FoundModel | null>(null)
  const [download, setDownload] = useState<{ written: number; total: number } | null>(null)
  const [loadProgress, setLoadProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<LoadInfo | null>(null)
  const ctx = useRef<LlamaContext | null>(null)
  const task = useRef<DownloadTask | null>(null)
  const busy = useRef(false)

  const refresh = useCallback(() => {
    if (ctx.current || task.current) return
    const found = pickModel(variant)
    setModel(found)
    void loadPaused().then((p) => {
      if (task.current || ctx.current) return
      if (!found && p && p.variantId === variant.id) {
        const part = partFile(variant)
        setDownload({ written: part.exists ? (part.size ?? 0) : 0, total: variant.bytes })
        setStatus('paused')
      } else {
        setStatus(found ? 'downloaded' : 'absent')
      }
    })
  }, [variant])

  useEffect(() => {
    // Expo Go: the model files can still be downloaded (plain expo-file-system), but not run.
    if (settingsLoaded && supported) refresh()
  }, [settingsLoaded, supported, refresh])

  const finish = useCallback(
    async (file: File | null, v: ModelVariant) => {
      if (!file) return // paused: savable state is stored by pauseDownload
      const part = partFile(v)
      const size = part.exists ? (part.size ?? 0) : 0
      if (size !== v.bytes) throw new Error(`Download incomplete (${size} of ${v.bytes} bytes). Try again.`)
      const dest = finalFile(v)
      if (dest.exists) dest.delete()
      part.move(dest)
      await savePaused(null)
      task.current = null
      setDownload(null)
      setModel(pickModel(v))
      setStatus('downloaded')
    },
    [],
  )

  const fail = useCallback((err: unknown) => {
    task.current = null
    const msg = err instanceof Error ? err.message : String(err)
    setError(/abort|cancel/i.test(msg) ? null : msg)
    setStatus((s) => (s === 'downloading' ? 'absent' : s))
    refresh()
  }, [refresh])

  const run = useCallback(
    (t: DownloadTask, v: ModelVariant, resume: boolean) => {
      task.current = t
      setStatus('downloading')
      setError(null)
      ;(resume ? t.resumeAsync() : t.downloadAsync()).then((f) => finish(f, v)).catch(fail)
    },
    [finish, fail],
  )

  const onProgress = useCallback((p: { bytesWritten: number; totalBytes: number }) => setDownload({ written: p.bytesWritten, total: p.totalBytes > 0 ? p.totalBytes : variant.bytes }), [variant])
  const headers = useMemo(() => (hfToken ? { Authorization: `Bearer ${hfToken}` } : undefined), [hfToken])

  const startDownload = useCallback(() => {
    if (task.current) return
    ensureModelsDir()
    const part = partFile(variant)
    if (part.exists) part.delete()
    setDownload({ written: 0, total: variant.bytes })
    run(File.createDownloadTask(downloadUrl(variant), part, { headers, onProgress }), variant, false)
  }, [variant, headers, onProgress, run])

  const pauseDownload = useCallback(() => {
    const t = task.current
    if (!t) return
    void t
      .pauseAsync()
      .then(() => savePaused({ variantId: variant.id, state: t.savable() }))
      .then(() => {
        task.current = null
        setStatus('paused')
      })
      .catch(fail)
  }, [variant, fail])

  const resumeDownload = useCallback(() => {
    if (task.current) return
    void loadPaused().then((p) => {
      if (!p || p.variantId !== variant.id) return startDownload()
      try {
        run(DownloadTask.fromSavable(p.state, { headers, onProgress }), variant, true)
      } catch {
        startDownload() // resume data unusable: start over
      }
    })
  }, [variant, headers, onProgress, run, startDownload])

  const cancelDownload = useCallback(() => {
    task.current?.cancel()
    task.current = null
    deleteFile(partFile(variant).uri)
    void savePaused(null)
    setDownload(null)
    setStatus('absent')
  }, [variant])

  const unload = useCallback(async () => {
    const c = ctx.current
    ctx.current = null
    setInfo(null)
    try {
      await c?.stopCompletion()
      await c?.release()
      await loadLlama()?.releaseAllLlama()
    } catch {
      // already released
    }
    setStatus(pickModel(variant) ? 'downloaded' : 'absent')
  }, [variant])

  const removeModel = useCallback(() => {
    void (async () => {
      await unload()
      if (model) deleteFile(model.uri)
      setModel(null)
      refresh()
    })()
  }, [model, unload, refresh])

  const load = useCallback(async () => {
    const lib = loadLlama()
    if (busy.current || ctx.current || !lib) return
    const m = pickModel(variant)
    if (!m) {
      setStatus('absent')
      return
    }
    busy.current = true
    setModel(m)
    setStatus('loading')
    setError(null)
    setLoadProgress(0)
    const t0 = Date.now()
    try {
      const c = await lib.initLlama(
        {
          model: m.uri,
          n_ctx: prefs.nCtx,
          n_batch: 512,
          n_threads: prefs.nThreads,
          n_gpu_layers: prefs.gpuLayers,
          use_mlock: false, // do not pin ~2.5–4 GB in RAM; mmap pages it in
          use_mmap: true,
          ctx_shift: false,
        },
        (p) => setLoadProgress(p),
      )
      ctx.current = c
      setInfo({ gpu: c.gpu, reasonNoGPU: c.reasonNoGPU, loadMs: Date.now() - t0, nCtx: prefs.nCtx, nThreads: prefs.nThreads, gpuLayers: prefs.gpuLayers, desc: c.model.desc })
      setStatus('ready')
    } catch (err) {
      setError(`Could not load the model: ${err instanceof Error ? err.message : String(err)}`)
      setStatus('error')
    } finally {
      busy.current = false
    }
  }, [variant, prefs])

  // Keep the model across short trips to the background (screen off, notification shade, system dialogs such as
  // the speech-language prompt): only free it after BACKGROUND_UNLOAD_MS in the background or when Android reports
  // low memory, and load it again when the app returns if it was freed that way. (12 GB phones hold it easily.)
  const autoUnloaded = useRef(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const clear = () => {
      if (timer) clearTimeout(timer)
      timer = null
    }
    const freeForOs = () => {
      clear()
      if (!ctx.current) return
      autoUnloaded.current = true
      void unload()
    }
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') {
        clear()
        if (ctx.current) timer = setTimeout(freeForOs, BACKGROUND_UNLOAD_MS)
      } else if (s === 'active') {
        clear()
        if (autoUnloaded.current) {
          autoUnloaded.current = false
          void load()
        }
      }
    })
    const mem = AppState.addEventListener('memoryWarning', () => {
      if (AppState.currentState !== 'active') freeForOs()
    })
    return () => {
      clear()
      sub.remove()
      mem.remove()
    }
  }, [unload, load])

  const generate = useCallback<Llm['generate']>(async (messages, { signal, onToken, timeoutMs = 90_000 }) => {
    const c = ctx.current
    if (!c) throw new Error('model not loaded')
    let tokens = 0
    const stop = () => void c.stopCompletion().catch(() => undefined)
    const timer = setTimeout(stop, timeoutMs)
    signal?.addEventListener('abort', stop)
    const common = {
      n_predict: 450,
      temperature: 0.2,
      top_p: 0.9,
      stop: STOP,
      response_format: { type: 'json_schema' as const, json_schema: { strict: true, schema: REPLY_SCHEMA } },
    }
    const onTok = () => onToken?.(++tokens)
    try {
      let res
      try {
        // The GGUF's own (Gemma 3) chat template via jinja.
        res = await c.completion({ ...common, messages, jinja: true }, onTok)
      } catch (err) {
        if (signal?.aborted) throw err
        res = await c.completion({ ...common, prompt: gemmaPrompt(messages) }, onTok)
      }
      if (signal?.aborted) throw new Error('aborted')
      if (res.interrupted && !res.text) throw new Error('timed out')
      return res.content || res.text
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
    }
  }, [])

  const value: Llm = {
    status,
    supported,
    isExpoGo: IS_EXPO_GO,
    variant,
    model,
    download,
    loadProgress,
    error,
    info,
    name: model?.variant ? modelName(model.variant) : model ? model.name.replace(/\.gguf$/i, '') : modelName(variant),
    refresh,
    startDownload,
    pauseDownload,
    resumeDownload,
    cancelDownload,
    removeModel,
    load,
    unload,
    generate,
  }

  return (
    <Ctx.Provider value={value}>
      {status === 'downloading' && <KeepAwake />}
      {children}
    </Ctx.Provider>
  )
}

export function useLlm(): Llm {
  const v = useContext(Ctx)
  if (!v) throw new Error('useLlm outside LlmProvider')
  return v
}
