# Lumiflux App (Web & Tauri 2 Desktop)

**English** | [Root README (EN)](../README.md) | [Tài liệu gốc (VI)](../README.vi.md)

Cross-platform client for **Lumiflux**, built with **React 19, TypeScript, Vite, TanStack Query, Zustand, Zod, and Tauri 2**. Both the browser build and desktop app share 100% of API, WebSocket (`GatewayClient`), state, and UI code.

---

## Stack & Structure

```text
discord-clone-app/
├── src/
│   ├── app/          # Root providers and route guards
│   ├── core/         # httpClient (single-flight 401 refresh), GatewayClient (Zod + RESYNC), StorageAdapter
│   ├── features/     # auth, workspace (guilds/channels/members), chat, realtime
│   ├── theme/        # tokens.css (WCAG AA dark theme variables)
│   └── styles/       # global.css
├── src-tauri/        # Tauri 2 Rust shell, capabilities, and CSP config
├── scripts/          # run-tests.mjs (bundles tests via Rolldown and runs node:test)
└── tests/            # Automated unit & WCAG AA contrast suites
```

---

## Environment Setup

Create `.env.development` in `discord-clone-app/`:

```env
VITE_API_URL=http://localhost:8080
VITE_WS_URL=ws://localhost:8080
```

Make sure the Go backend (`discord-clone-api`) is running before logging in or connecting to WebSocket.

---

## Scripts

```bash
npm install        # Install dependencies
npm run dev        # Start Vite web dev server (http://127.0.0.1:5173)
npm run lint       # Run oxlint across src/, tests/, and scripts/
npm test           # Run frontend unit & WCAG contrast tests
npm run build      # Typecheck (tsc -b) and build production bundle (dist/)
npx tauri dev      # Launch Tauri 2 desktop window in dev mode
npx tauri build    # Package Tauri 2 desktop installers
```
