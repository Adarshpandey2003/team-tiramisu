// index.css first: it declares the cascade-layer order before any theme stylesheet loads.
import './index.css'

import { LinkProvider } from '@astryxdesign/core/Link'
import { Theme } from '@astryxdesign/core/theme'
import { ToastViewport } from '@astryxdesign/core/Toast'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.tsx'
import { defaultThemeSlug, themes } from './astryx-themes'
import { useColorMode } from './hooks/useColorMode'
import { RouterLink } from './lib/RouterLink'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
})

function ThemeRoot({ children }: { children: ReactNode }) {
  const { mode } = useColorMode()
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      {children}
    </Theme>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ThemeRoot>
          <LinkProvider component={RouterLink}>
            <ToastViewport>
              <App />
            </ToastViewport>
          </LinkProvider>
        </ThemeRoot>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
