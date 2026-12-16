import { AppProviders } from './app/providers'
import { AppRouter } from './app/router'
import { PixelCursor } from './cursor/PixelCursor'

export function App() {
  return (
    <AppProviders>
      <AppRouter />
      <PixelCursor />
    </AppProviders>
  )
}

export default App
