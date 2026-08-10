import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { UnauthorizedError } from './lib/api'
import { registerServiceWorker } from './lib/pwa'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // The atlas is fetched once and mutated locally; refetching on every
      // focus would be wasted bandwidth on a phone.
      refetchOnWindowFocus: false,
      staleTime: 5 * 60 * 1000,
      retry: (count, error) => {
        // Never retry a 401 — that means the session lapsed and the passcode
        // screen should appear immediately rather than after three attempts.
        if (error instanceof UnauthorizedError) return false
        return count < 2
      },
    },
  },
})

registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
