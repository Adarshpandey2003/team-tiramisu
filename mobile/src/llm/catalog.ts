// The MedGemma 4B instruct GGUF builds the model manager offers. Checked on 2026-12-04 via
// https://huggingface.co/api/models?search=medgemma-4b&filter=gguf : unsloth/medgemma-4b-it-GGUF is NOT gated
// (direct download, HTTP 200, no token). Google's original google/medgemma-4b-it is gated.
// License: Health AI Developer Foundations terms (https://developers.google.com/health-ai-developer-foundations/terms):
// read them before use; not for clinical decisions.

export interface ModelVariant {
  id: string
  label: string
  description: string
  repo: string
  file: string
  /** Exact size in bytes (Hugging Face LFS metadata). */
  bytes: number
  sha256: string
}

export const MODEL_VARIANTS: ModelVariant[] = [
  {
    id: 'q4_k_m',
    label: 'MedGemma 4B · Q4_K_M',
    description: 'Recommended: about 2.5 GB, fast enough on a flagship phone.',
    repo: 'unsloth/medgemma-4b-it-GGUF',
    file: 'medgemma-4b-it-Q4_K_M.gguf',
    bytes: 2_489_894_720,
    sha256: 'd842e8d2aca3fc5e613c5f9255e693768eeccae729e5c2653159eb79afe751f3',
  },
  {
    id: 'q8_0',
    label: 'MedGemma 4B · Q8_0',
    description: 'Higher quality, about 4.1 GB and slower. Needs 12 GB RAM phones.',
    repo: 'unsloth/medgemma-4b-it-GGUF',
    file: 'medgemma-4b-it-Q8_0.gguf',
    bytes: 4_130_402_880,
    sha256: 'd49d917bccd3e569ddf282ea597f1e255eb3b891254cc5c931d669e646bd77cf',
  },
]

export const DEFAULT_VARIANT = MODEL_VARIANTS[0]

export const variantById = (id: string | null | undefined): ModelVariant => MODEL_VARIANTS.find((v) => v.id === id) ?? DEFAULT_VARIANT

export const downloadUrl = (v: ModelVariant) => `https://huggingface.co/${v.repo}/resolve/main/${v.file}`

/** Display name in the answer badge. */
export const modelName = (v: ModelVariant) => `MedGemma 4B (${v.id.toUpperCase()})`

export const fmtBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${b} B`)
