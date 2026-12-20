import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import lumifluxLogo from '../../../assets/icon.png'
import { useThemeStore } from '../../../theme/themeStore'
import {
  AlertCircleIcon,
  EyeIcon,
  EyeOffIcon,
  HashIcon,
  InviteCodeIcon,
  MoonIcon,
  SunIcon,
  UsersIcon,
} from '../../workspace/components/Icons'
import { formatAuthErrorMessage, loginSchema } from '../schemas/authSchemas'
import { useAuthStore } from '../store/authStore'
import './AuthPages.css'

export function LoginPage() {
  const navigate = useNavigate()
  const loginAction = useAuthStore((s) => s.login)
  const theme = useThemeStore((s) => s.theme)
  const customTheme = useThemeStore((s) => s.customTheme)
  const toggleTheme = useThemeStore((s) => s.toggleTheme)

  const loginInputRef = useRef<HTMLInputElement | null>(null)
  const passwordInputRef = useRef<HTMLInputElement | null>(null)

  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'login' | 'password', string>>>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    document.title = 'Đăng nhập | Lumiflux'
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setServerError(null)

    const parsed = loginSchema.safeParse({ login, password })
    if (!parsed.success) {
      const nextErrors: Partial<Record<'login' | 'password', string>> = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0]
        if ((key === 'login' || key === 'password') && !nextErrors[key]) {
          nextErrors[key] = issue.message
        }
      }
      setFieldErrors(nextErrors)
      if (nextErrors.login) {
        loginInputRef.current?.focus()
      } else if (nextErrors.password) {
        passwordInputRef.current?.focus()
      }
      return
    }

    setFieldErrors({})
    setSubmitting(true)
    try {
      await loginAction(parsed.data)
      navigate('/app', { replace: true })
    } catch (err) {
      setServerError(formatAuthErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  const isLight = theme === 'lumiflux-light' || (theme === 'custom' && customTheme?.base === 'light')

  return (
    <div className="auth-page">
      <header className="auth-topbar">
        <div className="auth-brand-mark">
          <img
            src={lumifluxLogo}
            alt=""
            className="auth-brand-logo"
            width={28}
            height={28}
          />
          <span>Lumiflux</span>
        </div>

        <button
          type="button"
          className="auth-theme-btn"
          onClick={toggleTheme}
          aria-pressed={isLight}
          aria-label={isLight ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
        >
          {isLight ? <MoonIcon /> : <SunIcon />}
          <span>{isLight ? 'Giao diện tối' : 'Giao diện sáng'}</span>
        </button>
      </header>

      <main id="main-content" className="auth-main">
        <div className="auth-split">
          <section className="auth-context" aria-label="Giới thiệu không gian làm việc">
            <div className="auth-context-head">
              <p className="auth-kicker">Không gian chat nhóm Web &amp; Desktop</p>
              <h2 className="auth-context-title">
                Trao đổi tập trung theo từng máy chủ và kênh văn bản.
              </h2>
              <p className="auth-context-desc">
                Phiên làm việc đồng bộ lịch sử tin nhắn, trạng thái trực tuyến và danh sách thành
                viên theo thời gian thực qua WebSocket.
              </p>
            </div>

            <ul className="auth-cap-list">
              <li className="auth-cap-item">
                <HashIcon className="auth-cap-icon" width={17} height={17} />
                <span>Tổ chức kênh văn bản theo máy chủ với lịch sử phân trang con trỏ.</span>
              </li>
              <li className="auth-cap-item">
                <UsersIcon className="auth-cap-icon" width={17} height={17} />
                <span>Theo dõi trạng thái trực tuyến và thao tác đang nhập theo thời gian thực.</span>
              </li>
              <li className="auth-cap-item">
                <InviteCodeIcon className="auth-cap-icon" width={17} height={17} />
                <span>Tạo mã mời giới hạn lượt hoặc thời hạn để thêm thành viên vào nhóm.</span>
              </li>
            </ul>
          </section>

          <section className="auth-form-panel" aria-labelledby="login-heading">
            <header className="auth-header">
              <h1 id="login-heading" className="auth-title">
                Đăng nhập Lumiflux
              </h1>
              <p className="auth-subtitle">
                Nhập tên đăng nhập hoặc email để tiếp tục vào các kênh của bạn.
              </p>
            </header>

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              {serverError && (
                <div className="auth-alert" role="alert">
                  <AlertCircleIcon />
                  <span>{serverError}</span>
                </div>
              )}

              <div className="auth-field">
                <label className="auth-label" htmlFor="login-identifier">
                  Username hoặc Email
                </label>
                <input
                  ref={loginInputRef}
                  id="login-identifier"
                  name="login"
                  type="text"
                  autoComplete="username"
                  className={`auth-input${fieldErrors.login ? ' auth-input-invalid' : ''}`}
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  placeholder="ten_dang_nhap hoặc email@example.com"
                  aria-invalid={Boolean(fieldErrors.login)}
                  aria-describedby={fieldErrors.login ? 'login-identifier-error' : undefined}
                  disabled={submitting}
                  required
                />
                {fieldErrors.login && (
                  <p id="login-identifier-error" className="auth-field-error" role="alert">
                    <AlertCircleIcon width={14} height={14} />
                    <span>{fieldErrors.login}</span>
                  </p>
                )}
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="login-password">
                  Mật khẩu
                </label>
                <div className="auth-input-wrap">
                  <input
                    ref={passwordInputRef}
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    className={`auth-input auth-input-with-toggle${fieldErrors.password ? ' auth-input-invalid' : ''}`}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu của bạn"
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                    disabled={submitting}
                    required
                  />
                  <button
                    type="button"
                    className="auth-password-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-pressed={showPassword}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    disabled={submitting}
                  >
                    {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p id="login-password-error" className="auth-field-error" role="alert">
                    <AlertCircleIcon width={14} height={14} />
                    <span>{fieldErrors.password}</span>
                  </p>
                )}
              </div>

              <button type="submit" className="auth-submit" disabled={submitting}>
                {submitting ? 'Đang đăng nhập...' : 'Đăng nhập vào không gian chat'}
              </button>
            </form>

            <footer className="auth-footer">
              <span>Chưa có tài khoản?</span>
              <Link to="/register">Tạo tài khoản mới</Link>
            </footer>
          </section>
        </div>
      </main>
    </div>
  )
}
