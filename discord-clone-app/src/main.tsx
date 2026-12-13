import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme/tokens.css'
import './styles/global.css'
import App from './App.tsx'
import { applyThemeToDocument, useThemeStore } from './theme/themeStore'

applyThemeToDocument(useThemeStore.getState().theme)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
