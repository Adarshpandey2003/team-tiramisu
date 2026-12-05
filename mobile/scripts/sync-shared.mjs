#!/usr/bin/env node
// Re-copies the web frontend's non-DOM code (contract types, API client, formatting, hooks, case logic) into
// src/shared/, so the crew app and the web crew page run the same logic.
//
//   node scripts/sync-shared.mjs            copy from ../frontend/src (or $TIB_FRONTEND_SRC)
//   node scripts/sync-shared.mjs --check    exit 1 if a copy is out of date (no writes)
//
// The copies are verbatim except for the PATCHES below: the web calls relative /api and ws:// URLs on its own
// origin; the phone needs the configurable laptop URL and a request timeout (src/config/backend.ts). Each patch must match exactly once,
// so an upstream change that breaks it fails loudly instead of silently drifting.
// Not copied: DOM/Astryx components; they are rebuilt in React Native under src/components/ with the same names.
// src/shared/components/ambulance/InlineError.tsx is such an RN rebuild (the copies import it); never overwritten.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// mobile/ lives inside the team-tiramisu repo, next to frontend/.
const src = resolve(process.env.TIB_FRONTEND_SRC ?? join(root, '..', 'frontend', 'src'))
const dest = join(root, 'src', 'shared')
const check = process.argv.includes('--check')

const FILES = [
  'api/types.ts',
  'api/client.ts',
  'lib/format.ts',
  'lib/geo.ts',
  'hooks/useSocket.ts',
  'hooks/useNow.ts',
  'hooks/useHospitals.ts',
  'components/ambulance/caseCache.ts',
  'components/ambulance/useUnitCases.ts',
  'components/ambulance/useRace.ts',
  'components/ambulance/useAssistant.ts',
]

/** file -> [{find, replace}] applied after copying; `addImport` is inserted below the header. */
const PATCHES = {
  'api/client.ts': {
    addImport: "import { backendFetch } from '../../config/backend'",
    edits: [{ find: 'res = await fetch(url, init)', replace: 'res = await backendFetch(url, init)' }],
  },
  'hooks/useSocket.ts': {
    addImport: "import { backendLocation } from '../../config/backend'",
    edits: [
      { find: "const proto = window.location.protocol === 'https:'", replace: "const proto = backendLocation().protocol === 'https:'" },
      { find: '${window.location.host}', replace: '${backendLocation().host}' },
    ],
  },
}

const header = (file, patched) =>
  [
    `// GENERATED COPY of team-tiramisu/frontend/src/${file} by scripts/sync-shared.mjs — do not edit here.`,
    `// Edit it in team-tiramisu/frontend, then run \`npm run sync-shared\`.${patched ? ' RN patch: backend URL from src/config/backend.ts.' : ''}`,
    '',
  ].join('\n')

function render(file) {
  let text = readFileSync(join(src, file), 'utf8').replace(/\r\n/g, '\n')
  const patch = PATCHES[file]
  if (patch) {
    for (const { find, replace } of patch.edits) {
      const n = text.split(find).length - 1
      if (n !== 1) throw new Error(`${file}: patch target found ${n} times (expected 1): ${find}`)
      text = text.replace(find, () => replace)
    }
  }
  return header(file, !!patch) + (patch ? `${patch.addImport}\n` : '') + text
}

if (!existsSync(src)) {
  console.error(`Web frontend not found at ${src}. Set TIB_FRONTEND_SRC to team-tiramisu/frontend/src.`)
  process.exit(1)
}

let stale = 0
for (const file of FILES) {
  const out = join(dest, file)
  const next = render(file)
  const prev = existsSync(out) ? readFileSync(out, 'utf8') : null
  if (prev === next) continue
  stale++
  if (check) {
    console.log(`out of date: src/shared/${file}`)
    continue
  }
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, next)
  console.log(`copied ${file}`)
}
if (check && stale) process.exit(1)
console.log(stale ? (check ? '' : `${stale} file(s) updated.`) : 'src/shared is up to date.')
