// Where the GGUF lives on the phone, and how it gets there.
//  1. Downloaded in the app (Wi-Fi): <app documents>/models/<file>  (= /data/user/0/com.tiramisu.crew/files/models)
//  2. Pushed over USB with adb (see README): either the app's external files dir
//     /sdcard/Android/data/com.tiramisu.crew/files/models/<file> (plain `adb push`), or copied into (1) with `run-as`.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Directory, File, Paths, type DownloadPauseState } from 'expo-file-system'
import { MODEL_VARIANTS, type ModelVariant } from './catalog'

export const APP_PACKAGE = 'com.tiramisu.crew'
/** Plain `adb push` target (app-specific external storage: no storage permission needed). */
export const ADB_PUSH_DIR = `/sdcard/Android/data/${APP_PACKAGE}/files/models/`
const EXTERNAL_DIR_URI = `file:///storage/emulated/0/Android/data/${APP_PACKAGE}/files/models/`

export const modelsDir = () => new Directory(Paths.document, 'models')

export interface FoundModel {
  uri: string
  bytes: number
  where: 'app' | 'adb'
  /** Known catalog entry, if the file name matches one. */
  variant: ModelVariant | null
  name: string
}

function safeList(dir: Directory): File[] {
  try {
    if (!dir.exists) return []
    return dir.list().filter((e): e is File => e instanceof File)
  } catch {
    return [] // the external dir may not be readable on every Android version: the app dir still works
  }
}

/** Every complete *.gguf in the app dir and the adb-push dir (partial downloads excluded). */
export function findModels(): FoundModel[] {
  const out: FoundModel[] = []
  for (const [dir, where] of [
    [modelsDir(), 'app'],
    [new Directory(EXTERNAL_DIR_URI), 'adb'],
  ] as const) {
    for (const f of safeList(dir)) {
      if (!f.name.toLowerCase().endsWith('.gguf') || /mmproj/i.test(f.name)) continue
      const variant = MODEL_VARIANTS.find((v) => v.file === f.name) ?? null
      const bytes = f.size ?? 0
      if (variant && bytes !== variant.bytes) continue // incomplete copy
      out.push({ uri: f.uri, bytes, where, variant, name: f.name })
    }
  }
  return out
}

/** The model to use: the preferred variant if present, else any GGUF found. */
export function pickModel(preferred: ModelVariant): FoundModel | null {
  const all = findModels()
  return all.find((m) => m.variant?.id === preferred.id) ?? all[0] ?? null
}

export const partFile = (v: ModelVariant) => new File(modelsDir(), `${v.file}.part`)
export const finalFile = (v: ModelVariant) => new File(modelsDir(), v.file)

export function ensureModelsDir(): void {
  const d = modelsDir()
  if (!d.exists) d.create({ intermediates: true, idempotent: true })
}

// A paused download survives an app restart: DownloadTask.savable() is kept here (URL + resume data, no case data).
const PAUSED_KEY = 'tib.crew.modelDownload.v1'

export interface SavedDownload {
  variantId: string
  state: DownloadPauseState
}

export const savePaused = (s: SavedDownload | null) => (s ? AsyncStorage.setItem(PAUSED_KEY, JSON.stringify(s)) : AsyncStorage.removeItem(PAUSED_KEY))

export async function loadPaused(): Promise<SavedDownload | null> {
  try {
    const raw = await AsyncStorage.getItem(PAUSED_KEY)
    return raw ? (JSON.parse(raw) as SavedDownload) : null
  } catch {
    return null
  }
}

export function deleteFile(uri: string): void {
  try {
    const f = new File(uri)
    if (f.exists) f.delete()
  } catch {
    // already gone
  }
}
