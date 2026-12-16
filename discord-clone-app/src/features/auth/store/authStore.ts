import { create } from 'zustand'
import { ApiError, authApi, configureHttpClientAuth } from '../../../core/api'
import type { AuthResponse, LoginRequest, RegisterRequest, User } from '../../../core/api'
import { secureTokenStorage } from '../../../core/platform'

export const ACCESS_TOKEN_KEY = 'lumiflux.accessToken'
export const REFRESH_TOKEN_KEY = 'lumiflux.refreshToken'

export type AuthStatus = 'idle' | 'hydrating' | 'authenticated' | 'unauthenticated'

export interface AuthState {
  user: User | null
  accessToken: string | null
  refreshToken: string | null
  status: AuthStatus
  setSession: (auth: AuthResponse) => void
  setUser: (user: User) => void
  clearSession: () => void
  hydrate: () => Promise<void>
  login: (payload: LoginRequest) => Promise<AuthResponse>
  register: (payload: RegisterRequest) => Promise<AuthResponse>
  logout: () => Promise<void>
}

let hydrateInFlight: Promise<void> | null = null

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  accessToken: secureTokenStorage.getItemSync(ACCESS_TOKEN_KEY),
  refreshToken: secureTokenStorage.getItemSync(REFRESH_TOKEN_KEY),
  status: 'idle',

  setSession(auth) {
    void secureTokenStorage.setItem(ACCESS_TOKEN_KEY, auth.accessToken)
    void secureTokenStorage.setItem(REFRESH_TOKEN_KEY, auth.refreshToken)
    set({
      user: auth.user,
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      status: 'authenticated',
    })
  },

  setUser(user) {
    set({ user })
  },

  clearSession() {
    void secureTokenStorage.removeItem(ACCESS_TOKEN_KEY)
    void secureTokenStorage.removeItem(REFRESH_TOKEN_KEY)
    set({
      user: null,
      accessToken: null,
      refreshToken: null,
      status: 'unauthenticated',
    })
  },

  async hydrate() {
    if (hydrateInFlight) {
      return hydrateInFlight
    }

    set({ status: 'hydrating' })

    hydrateInFlight = (async () => {
      try {
        const [storedAccess, storedRefresh] = await Promise.all([
          secureTokenStorage.getItem(ACCESS_TOKEN_KEY),
          secureTokenStorage.getItem(REFRESH_TOKEN_KEY),
        ])

        if (!storedAccess && !storedRefresh) {
          set({
            user: null,
            accessToken: null,
            refreshToken: null,
            status: 'unauthenticated',
          })
          return
        }

        set({
          accessToken: storedAccess,
          refreshToken: storedRefresh,
          status: 'hydrating',
        })

        if (storedAccess) {
          const user = await authApi.getMe()
          const latest = get()
          set({
            user,
            accessToken: latest.accessToken ?? storedAccess,
            refreshToken: latest.refreshToken ?? storedRefresh,
            status: 'authenticated',
          })
          return
        }

        if (storedRefresh) {
          const res = await authApi.refresh({ refreshToken: storedRefresh })
          get().setSession(res)
          return
        }

        get().clearSession()
      } catch {
        get().clearSession()
      } finally {
        hydrateInFlight = null
      }
    })()

    return hydrateInFlight
  },

  async login(payload) {
    const res = await authApi.login(payload)
    get().setSession(res)
    return res
  },

  async register(payload) {
    const res = await authApi.register(payload)
    get().setSession(res)
    return res
  },

  async logout() {
    const refreshToken =
      get().refreshToken ?? (await secureTokenStorage.getItem(REFRESH_TOKEN_KEY))
    try {
      if (refreshToken) {
        await authApi.logout({ refreshToken })
      }
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        // Best-effort revoke; clear local session regardless.
      }
    } finally {
      get().clearSession()
    }
  },
}))

configureHttpClientAuth({
  getAccessToken: () =>
    useAuthStore.getState().accessToken ?? secureTokenStorage.getItemSync(ACCESS_TOKEN_KEY),
  getRefreshToken: () =>
    useAuthStore.getState().refreshToken ?? secureTokenStorage.getItemSync(REFRESH_TOKEN_KEY),
  onTokensRefreshed: (auth) => {
    useAuthStore.getState().setSession(auth)
  },
  onAuthFailure: () => {
    useAuthStore.getState().clearSession()
  },
})
