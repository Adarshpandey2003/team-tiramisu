# Time Is Brain: frontend

React 19 + Vite 8 + TypeScript + Tailwind v4. The pages are Dispatch, Ambulance, Hospital and Region.

Setup, running (`python scripts/dev.py` from the repo root), configuration and the demo walkthrough are in the
[root README](../README.md). The shared components, hooks and API client are documented in
[docs/frontend-kit.md](../docs/frontend-kit.md), and the backend contract in [docs/api-contract.md](../docs/api-contract.md).

```powershell
npm install
npm run dev        # http://localhost:5173, proxies /api and /ws to TIB_BACKEND (default http://localhost:8000)
npm test           # vitest unit tests (src/**/*.test.ts)
npx tsc -p tsconfig.app.json --noEmit
npx oxlint src
```
