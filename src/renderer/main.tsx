import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { AppDataProvider } from './app/data'
import './styles/app.css'

function Loading({ error }: { error?: string }) {
  return (
    <div className="grid h-full place-items-center px-8 text-center">
      {error ? (
        <div>
          <p className="font-semibold">MoveClick couldn't start</p>
          <p className="mt-1 max-w-[50ch] text-[13px] text-muted">{error}</p>
        </div>
      ) : (
        <p className="text-muted">Loading</p>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppDataProvider fallback={(error) => <Loading error={error} />}>
      <App />
    </AppDataProvider>
  </StrictMode>
)
