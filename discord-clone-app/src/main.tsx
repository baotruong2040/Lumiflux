import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme/tokens.css'
import './styles/global.css'
import App from './App.tsx'
import { applyThemeToDocument, useThemeStore } from './theme/themeStore'

const initialThemeState = useThemeStore.getState()
applyThemeToDocument(initialThemeState.theme, initialThemeState.customTheme)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
