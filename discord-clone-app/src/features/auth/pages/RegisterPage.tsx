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
import { formatAuthErrorMessage, registerSchema } from '../schemas/authSchemas'
import type { RegisterFormValues } from '../schemas/authSchemas'
import { useAuthStore } from '../store/authStore'
import './AuthPages.css'

type RegisterField = keyof RegisterFormValues

export function RegisterPage() {
  const navigate = useNavigate()
  const registerAction = useAuthStore((s) => s.register)
  const theme = useThemeStore((s) => s.theme)
  const customTheme = useThemeStore((s) => s.customTheme)
  const toggleTheme = useThemeStore((s) => s.toggleTheme)

  const usernameInputRef = useRef<HTMLInputElement | null>(null)
  const emailInputRef = useRef<HTMLInputElement | null>(null)
  const displayNameInputRef = useRef<HTMLInputElement | null>(null)
  const passwordInputRef = useRef<HTMLInputElement | null>(null)

  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<RegisterField, string>>>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    document.title = 'Đăng ký | Lumiflux'
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setServerError(null)

    const parsed = registerSchema.safeParse({ username, email, displayName, password })
    if (!parsed.success) {
      const nextErrors: Partial<Record<RegisterField, string>> = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as RegisterField | undefined
        if (key && !nextErrors[key]) {
          nextErrors[key] = issue.message
        }
      }
      setFieldErrors(nextErrors)
      if (nextErrors.username) {
        usernameInputRef.current?.focus()
      } else if (nextErrors.email) {
        emailInputRef.current?.focus()
      } else if (nextErrors.displayName) {
        displayNameInputRef.current?.focus()
      } else if (nextErrors.password) {
        passwordInputRef.current?.focus()
      }
      return
    }

    setFieldErrors({})
    setSubmitting(true)
    try {
      await registerAction(parsed.data)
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
          <section className="auth-context" aria-label="Thông tin tài khoản Lumiflux">
            <div className="auth-context-head">
              <p className="auth-kicker">Khởi tạo phiên làm việc mới</p>
              <h2 className="auth-context-title">
                Một tài khoản cho cả trình duyệt Web và ứng dụng Desktop.
              </h2>
              <p className="auth-context-desc">
                Sau khi đăng ký, bạn có thể tạo máy chủ riêng hoặc nhập mã mời để tham gia nhóm
                hiện có.
              </p>
            </div>

            <ul className="auth-cap-list">
              <li className="auth-cap-item">
                <HashIcon className="auth-cap-icon" width={17} height={17} />
                <span>Tạo máy chủ tự động khởi tạo kênh #general và quyền quản trị.</span>
              </li>
              <li className="auth-cap-item">
                <UsersIcon className="auth-cap-icon" width={17} height={17} />
                <span>Chỉnh sửa và thu hồi tin nhắn đã gửi ngay trong luồng chat.</span>
              </li>
              <li className="auth-cap-item">
                <InviteCodeIcon className="auth-cap-icon" width={17} height={17} />
                <span>Tự động làm mới phiên đăng nhập và đồng bộ tin khi mất kết nối.</span>
              </li>
            </ul>
          </section>

          <section className="auth-form-panel" aria-labelledby="register-heading">
            <header className="auth-header">
              <h1 id="register-heading" className="auth-title">
                Tạo tài khoản Lumiflux
              </h1>
              <p className="auth-subtitle">
                Điền thông tin bên dưới để bắt đầu trò chuyện theo thời gian thực.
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
                <label className="auth-label" htmlFor="reg-username">
                  Username
                </label>
                <input
                  ref={usernameInputRef}
                  id="reg-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  className={`auth-input${fieldErrors.username ? ' auth-input-invalid' : ''}`}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="ten_dang_nhap"
                  aria-invalid={Boolean(fieldErrors.username)}
                  aria-describedby={fieldErrors.username ? 'reg-username-error' : undefined}
                  disabled={submitting}
                  required
                />
                {fieldErrors.username && (
                  <p id="reg-username-error" className="auth-field-error" role="alert">
                    <AlertCircleIcon width={14} height={14} />
                    <span>{fieldErrors.username}</span>
                  </p>
                )}
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="reg-email">
                  Email
                </label>
                <input
                  ref={emailInputRef}
                  id="reg-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  className={`auth-input${fieldErrors.email ? ' auth-input-invalid' : ''}`}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="email@example.com"
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'reg-email-error' : undefined}
                  disabled={submitting}
                  required
                />
                {fieldErrors.email && (
                  <p id="reg-email-error" className="auth-field-error" role="alert">
                    <AlertCircleIcon width={14} height={14} />
                    <span>{fieldErrors.email}</span>
                  </p>
                )}
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="reg-display-name">
                  Tên hiển thị
                </label>
                <input
                  ref={displayNameInputRef}
                  id="reg-display-name"
                  name="displayName"
                  type="text"
                  autoComplete="name"
                  className={`auth-input${fieldErrors.displayName ? ' auth-input-invalid' : ''}`}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Tên hiển thị của bạn"
                  aria-invalid={Boolean(fieldErrors.displayName)}
                  aria-describedby={fieldErrors.displayName ? 'reg-display-name-error' : undefined}
                  disabled={submitting}
                  required
                />
                {fieldErrors.displayName && (
                  <p id="reg-display-name-error" className="auth-field-error" role="alert">
                    <AlertCircleIcon width={14} height={14} />
                    <span>{fieldErrors.displayName}</span>
                  </p>
                )}
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="reg-password">
                  Mật khẩu
                </label>
                <div className="auth-input-wrap">
                  <input
                    ref={passwordInputRef}
                    id="reg-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    className={`auth-input auth-input-with-toggle${fieldErrors.password ? ' auth-input-invalid' : ''}`}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Ít nhất 8 ký tự"
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'reg-password-error' : undefined}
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
                  <p id="reg-password-error" className="auth-field-error" role="alert">
                    <AlertCircleIcon width={14} height={14} />
                    <span>{fieldErrors.password}</span>
                  </p>
                )}
              </div>

              <button type="submit" className="auth-submit" disabled={submitting}>
                {submitting ? 'Đang tạo tài khoản...' : 'Tạo tài khoản'}
              </button>
            </form>

            <footer className="auth-footer">
              <span>Đã có tài khoản?</span>
              <Link to="/login">Đăng nhập ngay</Link>
            </footer>
          </section>
        </div>
      </main>
    </div>
  )
}
