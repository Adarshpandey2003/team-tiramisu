import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Backend runs on :8000 by default. All /api and /ws traffic is proxied so the browser only talks to Vite.
// Override with TIB_BACKEND=http://localhost:8010 (used by automated QA runs on spare ports).
const backend = process.env.TIB_BACKEND ?? 'http://localhost:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
})
