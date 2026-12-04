// Unit tests for pure frontend code (formatting, geo, crypto, STT providers, cache helpers).
// Run: npm test   (vitest run). Files: src/**/*.test.ts. Everything runs in plain Node; tests that need
// `window` or `sessionStorage` stub them (jsdom is not needed and is slow to start on Windows).
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Worker threads start much faster than forked processes on Windows (fork start-up can exceed vitest's
    // fixed 60 s worker timeout on a busy laptop with on-access virus scanning).
    pool: 'threads',
    restoreMocks: true,
  },
})
