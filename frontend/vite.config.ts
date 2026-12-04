import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { mockBackend } from './mock/server.ts'

const backend = process.env.TIB_BACKEND ?? 'http://localhost:8000'

// `npm run dev` proxies /api and /ws to the FastAPI backend.
// `npm run dev:mock` serves them from an in-memory mock (mock/), for UI work without the backend.
export default defineConfig(({ mode }) => {
  const mock = mode === 'mock'
  return {
    plugins: [react(), tailwindcss(), mock && mockBackend()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: mock
        ? undefined
        : {
            '/api': backend,
            '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
          },
    },
  }
})
