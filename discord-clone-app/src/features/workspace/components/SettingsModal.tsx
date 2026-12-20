import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { authApi, validateAttachmentFile } from '../../../core/api'
import {
  getCloseToTrayPreference,
  getNotificationPermission,
  isTauriRuntime,
  playSoundCue,
  requestNotificationPermission,
  sendDesktopNotification,
  setCloseToTrayPreference,
} from '../../../core/platform'
import type { NotificationPermissionState } from '../../../core/platform'
import { shouldDisablePixelCursor } from '../../../cursor/cursorManifest'
import type { CursorPackId } from '../../../cursor/cursorManifest'
import { useCursorStore } from '../../../cursor/cursorStore'
import {
  DEFAULT_THEME,
  PRESET_THEME_METADATA,
  exportThemeJson,
} from '../../../theme/applyTheme'
import type { PresetThemeId } from '../../../theme/applyTheme'
import { useThemeStore } from '../../../theme/themeStore'
import { useAuthStore } from '../../auth/store/authStore'
import { useNotificationStore } from '../../notifications/notificationStore'
import { formatWorkspaceError } from '../utils/workspaceHelpers'
import { Avatar } from './Avatar'
import { AlertCircleIcon, CheckIcon, ImagePlusIcon, TrashIcon } from './Icons'
import { Modal } from './Modal'
import './SettingsModal.css'

export interface SettingsModalProps {
  open: boolean
  onClose: () => void
}

type SettingsTabId = 'account' | 'appearance' | 'cursor' | 'notifications'

function buildSampleCustomJson(preset: PresetThemeId): string {
  const meta = PRESET_THEME_METADATA.find((p) => p.id === preset)
  const base = meta?.base ?? 'dark'
  return exportThemeJson('Custom Lumiflux', base)
}

function queryMedia(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia(query).matches
}

function SettingsModalBody() {
  const queryClient = useQueryClient()
  const tabIdAccount = useId()
  const panelIdAccount = useId()
  const tabIdAppearance = useId()
  const panelIdAppearance = useId()
  const tabIdCursor = useId()
  const panelIdCursor = useId()
  const tabIdNotifications = useId()
  const panelIdNotifications = useId()
  const displayNameInputId = useId()
  const avatarFileInputId = useId()
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null)
  const jsonInputId = useId()
  const fileInputId = useId()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const tabListRef = useRef<HTMLDivElement | null>(null)

  const [activeTab, setActiveTab] = useState<SettingsTabId>('account')

  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const [displayNameDraft, setDisplayNameDraft] = useState(user?.displayName ?? '')
  const [profileSaving, setProfileSaving] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [accountError, setAccountError] = useState<string | null>(null)
  const [accountStatus, setAccountStatus] = useState<string | null>(null)

  const theme = useThemeStore((s) => s.theme)
  const customTheme = useThemeStore((s) => s.customTheme)
  const setTheme = useThemeStore((s) => s.setTheme)
  const applyCustomTheme = useThemeStore((s) => s.applyCustomTheme)
  const resetCustomTheme = useThemeStore((s) => s.resetCustomTheme)

  const cursorPack = useCursorStore((s) => s.packId)
  const setCursorPack = useCursorStore((s) => s.setPackId)

  const notificationEnabled = useNotificationStore((s) => s.enabled)
  const dmOnly = useNotificationStore((s) => s.dmOnly)
  const soundEnabled = useNotificationStore((s) => s.soundEnabled)
  const voiceSoundsEnabled = useNotificationStore((s) => s.voiceSoundsEnabled)
  const setNotificationEnabled = useNotificationStore((s) => s.setEnabled)
  const setDmOnly = useNotificationStore((s) => s.setDmOnly)
  const setSoundEnabled = useNotificationStore((s) => s.setSoundEnabled)
  const setVoiceSoundsEnabled = useNotificationStore((s) => s.setVoiceSoundsEnabled)

  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>('default')
  const [notifStatus, setNotifStatus] = useState<string | null>(null)
  const isDesktop = isTauriRuntime()
  const [closeToTray, setCloseToTray] = useState(true)

  useEffect(() => {
    let cancelled = false
    void getNotificationPermission().then((perm) => {
      if (!cancelled) {
        setNotifPermission(perm)
      }
    })
    if (isDesktop) {
      void getCloseToTrayPreference().then((enabled) => {
        if (!cancelled) {
          setCloseToTray(enabled)
        }
      })
    }
    return () => {
      cancelled = true
    }
  }, [isDesktop])

  const isCoarsePointer = queryMedia('(pointer: coarse)')
  const prefersReducedMotion = queryMedia('(prefers-reduced-motion: reduce)')
  const cursorBlockedByDevice = shouldDisablePixelCursor(isCoarsePointer, prefersReducedMotion)

  const [jsonDraft, setJsonDraft] = useState<string>(() =>
    customTheme
      ? JSON.stringify(customTheme, null, 2)
      : buildSampleCustomJson(theme === 'custom' ? DEFAULT_THEME : theme),
  )
  const [errors, setErrors] = useState<string[]>([])
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const tabs: Array<{ id: SettingsTabId; label: string; tabId: string; panelId: string }> = [
    {
      id: 'account',
      label: 'Tài khoản',
      tabId: tabIdAccount,
      panelId: panelIdAccount,
    },
    {
      id: 'appearance',
      label: 'Giao diện',
      tabId: tabIdAppearance,
      panelId: panelIdAppearance,
    },
    {
      id: 'cursor',
      label: 'Con trỏ',
      tabId: tabIdCursor,
      panelId: panelIdCursor,
    },
    {
      id: 'notifications',
      label: 'Thông báo',
      tabId: tabIdNotifications,
      panelId: panelIdNotifications,
    },
  ]

  function handleTabKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    const tabEls = Array.from(
      tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
    )
    if (tabEls.length <= 1) return

    const currentIdx = tabEls.findIndex((el) => el === document.activeElement)
    if (currentIdx === -1) return

    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabEls.length
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabEls.length) % tabEls.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = tabEls.length - 1

    if (nextIdx >= 0) {
      e.preventDefault()
      const nextTab = tabs[nextIdx]
      if (nextTab) {
        setActiveTab(nextTab.id)
      }
      tabEls[nextIdx]?.focus()
    }
  }

  async function handleAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setAccountError(null)
    setAccountStatus(null)
    const validationErr = validateAttachmentFile(file)
    if (validationErr) {
      setAccountError(validationErr)
      return
    }

    setAvatarBusy(true)
    try {
      const updated = await authApi.uploadAvatar(file)
      setUser(updated)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['members'] }),
        queryClient.invalidateQueries({ queryKey: ['dms'] }),
      ])
      setAccountStatus('Đã cập nhật ảnh đại diện.')
    } catch (err) {
      setAccountError(formatWorkspaceError(err))
    } finally {
      setAvatarBusy(false)
    }
  }

  async function handleAvatarRemove() {
    if (!user?.avatarUrl) return
    setAccountError(null)
    setAccountStatus(null)
    setAvatarBusy(true)
    try {
      const updated = await authApi.updateMe({ avatarUrl: null })
      setUser(updated)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['members'] }),
        queryClient.invalidateQueries({ queryKey: ['dms'] }),
      ])
      setAccountStatus('Đã xóa ảnh đại diện.')
    } catch (err) {
      setAccountError(formatWorkspaceError(err))
    } finally {
      setAvatarBusy(false)
    }
  }

  async function handleProfileSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setAccountError(null)
    setAccountStatus(null)
    const trimmed = displayNameDraft.trim()
    if (!trimmed) {
      setAccountError('Tên hiển thị không được để trống.')
      return
    }
    if ([...trimmed].length > 64) {
      setAccountError('Tên hiển thị tối đa 64 ký tự.')
      return
    }

    setProfileSaving(true)
    try {
      const updated = await authApi.updateMe({ displayName: trimmed })
      setUser(updated)
      setDisplayNameDraft(updated.displayName)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['members'] }),
        queryClient.invalidateQueries({ queryKey: ['dms'] }),
      ])
      setAccountStatus('Đã lưu thông tin hồ sơ.')
    } catch (err) {
      setAccountError(formatWorkspaceError(err))
    } finally {
      setProfileSaving(false)
    }
  }

  function handleSelectPreset(presetId: PresetThemeId) {
    setErrors([])
    setTheme(presetId)
    setStatusMessage(
      `Đã chuyển sang giao diện ${PRESET_THEME_METADATA.find((m) => m.id === presetId)?.label ?? presetId}.`,
    )
  }

  function handleApplyCustom(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setErrors([])
    setStatusMessage(null)

    const result = applyCustomTheme(jsonDraft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setStatusMessage('Đã áp dụng và lưu gói giao diện tùy chỉnh đạt chuẩn WCAG AA.')
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    if (file.size > 128 * 1024) {
      setErrors(['Tệp cấu hình giao diện quá lớn (tối đa 128 KB).'])
      setStatusMessage(null)
      return
    }

    try {
      const content = await file.text()
      setJsonDraft(content)
      const result = applyCustomTheme(content)
      if (!result.ok) {
        setErrors(result.errors)
        setStatusMessage(null)
        return
      }
      setErrors([])
      setStatusMessage(`Đã nhập và kích hoạt gói giao diện từ tệp "${file.name}".`)
    } catch {
      setErrors(['Không thể đọc nội dung tệp JSON đã chọn.'])
      setStatusMessage(null)
    }
  }

  function handleExportJson() {
    setErrors([])
    const exportText =
      theme === 'custom' && customTheme
        ? JSON.stringify(customTheme, null, 2)
        : buildSampleCustomJson(theme === 'custom' ? DEFAULT_THEME : theme)

    setJsonDraft(exportText)
    try {
      const blob = new Blob([exportText], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `lumiflux-theme-${theme}.json`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
      setStatusMessage('Đã tạo mẫu JSON và tải xuống tệp cấu hình giao diện.')
    } catch {
      setStatusMessage('Đã điền cấu hình JSON mẫu vào trình soạn thảo bên dưới.')
    }
  }

  function handleResetDefault() {
    setErrors([])
    resetCustomTheme()
    setJsonDraft(buildSampleCustomJson(DEFAULT_THEME))
    setStatusMessage('Đã khôi phục về giao diện Steam Blue mặc định.')
  }

  function handleSelectCursor(nextPack: CursorPackId) {
    setCursorPack(nextPack)
  }

  async function handleRequestNotifPermission() {
    setNotifStatus(null)
    const nextPerm = await requestNotificationPermission()
    setNotifPermission(nextPerm)
    if (nextPerm === 'granted') {
      setNotifStatus('Đã cấp quyền thông báo cho Lumiflux.')
    } else if (nextPerm === 'denied') {
      setNotifStatus('Quyền thông báo đang bị chặn trong cài đặt hệ thống hoặc trình duyệt.')
    } else if (nextPerm === 'unsupported') {
      setNotifStatus('Môi trường hiện tại không hỗ trợ thông báo desktop.')
    } else {
      setNotifStatus('Chưa hoàn tất cấp quyền thông báo.')
    }
  }

  async function handleTestNotification() {
    setNotifStatus(null)
    const sent = await sendDesktopNotification({
      title: 'Lumiflux',
      body: 'Thông báo thử nghiệm đang hoạt động ổn định.',
      tag: 'lumiflux-test',
      sound: soundEnabled,
    })
    if (sent) {
      setNotifStatus('Đã gửi thông báo thử nghiệm.')
    } else if (soundEnabled) {
      playSoundCue('message_notification')
      setNotifStatus('Đã phát âm báo thử nghiệm (chưa có quyền thông báo hệ thống).')
    } else {
      setNotifStatus('Chưa thể gửi thông báo thử vì chưa có quyền hoặc thiếu hỗ trợ hệ thống.')
    }
  }

  async function handleToggleCloseToTray() {
    const next = !closeToTray
    setCloseToTray(next)
    const persisted = await setCloseToTrayPreference(next)
    setCloseToTray(persisted)
    setNotifStatus(
      persisted
        ? 'Khi bấm dấu X, Lumiflux sẽ thu gọn chạy nền dưới khay hệ thống.'
        : 'Khi bấm dấu X, Lumiflux sẽ thoát hoàn toàn.',
    )
  }

  return (
    <div className="ws-settings-root">
      <div
        ref={tabListRef}
        className="ws-settings-tabs"
        role="tablist"
        aria-label="Danh mục cài đặt"
        onKeyDown={handleTabKeyDown}
      >
        {tabs.map((tab) => {
          const selected = activeTab === tab.id
          return (
            <button
              key={tab.id}
              id={tab.tabId}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={tab.panelId}
              tabIndex={selected ? 0 : -1}
              className="ws-settings-tab"
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {activeTab === 'account' && (
        <div
          id={panelIdAccount}
          role="tabpanel"
          aria-labelledby={tabIdAccount}
          className="ws-settings-section"
        >
          <div>
            <h3 className="ws-settings-heading">Hồ sơ tài khoản</h3>
            <p className="ws-settings-desc">
              Cập nhật ảnh đại diện và tên hiển thị của bạn trên toàn bộ máy chủ và tin nhắn trực
              tiếp.
            </p>
          </div>

          {accountError && (
            <div className="ws-alert ws-alert-danger" role="alert">
              <AlertCircleIcon />
              <span>{accountError}</span>
            </div>
          )}

          {accountStatus && (
            <div className="ws-alert ws-alert-success" role="status" aria-live="polite">
              <CheckIcon />
              <span>{accountStatus}</span>
            </div>
          )}

          <div className="ws-avatar-card">
            <div className="ws-avatar-preview-circle" aria-hidden="true">
              <Avatar
                src={user?.avatarUrl}
                label={user?.displayName ?? user?.username ?? 'U'}
                alt={user?.displayName}
                size={72}
                className="ws-avatar-preview-img"
              />
            </div>

            <div className="ws-avatar-card-body">
              <p className="ws-avatar-card-name">{user?.displayName ?? 'Người dùng'}</p>
              <p className="ws-avatar-card-sub">
                @{user?.username ?? 'unknown'}
                {user?.email ? ` · ${user.email}` : ''}
              </p>
              <p className="ws-settings-desc">Hỗ trợ ảnh PNG, JPEG, WebP hoặc GIF (tối đa 5 MB).</p>

              <input
                ref={avatarFileInputRef}
                id={avatarFileInputId}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="sr-only"
                onChange={(e) => void handleAvatarUpload(e)}
                aria-label="Chọn tệp ảnh đại diện"
              />

              <div className="ws-settings-actions">
                <button
                  type="button"
                  className="ws-btn ws-btn-primary ws-btn-icon-text"
                  disabled={avatarBusy}
                  onClick={() => avatarFileInputRef.current?.click()}
                >
                  <ImagePlusIcon width={16} height={16} />
                  <span>{avatarBusy ? 'Đang xử lý...' : 'Tải ảnh đại diện'}</span>
                </button>
                <button
                  type="button"
                  className="ws-btn ws-btn-ghost ws-btn-icon-text"
                  disabled={avatarBusy || !user?.avatarUrl}
                  onClick={() => void handleAvatarRemove()}
                >
                  <TrashIcon width={15} height={15} />
                  <span>Xóa ảnh</span>
                </button>
              </div>
            </div>
          </div>

          <div className="ws-settings-divider" role="separator" />

          <form className="ws-form" onSubmit={(e) => void handleProfileSubmit(e)} noValidate>
            <div className="ws-field">
              <label className="ws-label" htmlFor={displayNameInputId}>
                Tên hiển thị
              </label>
              <input
                id={displayNameInputId}
                type="text"
                className="ws-input"
                value={displayNameDraft}
                onChange={(e) => setDisplayNameDraft(e.target.value)}
                maxLength={64}
                placeholder="Nhập tên hiển thị của bạn"
              />
            </div>

            <div className="ws-settings-actions">
              <button type="submit" className="ws-btn ws-btn-primary" disabled={profileSaving}>
                {profileSaving ? 'Đang lưu...' : 'Lưu hồ sơ'}
              </button>
            </div>
          </form>
        </div>
      )}

      {activeTab === 'appearance' && (
        <div
          id={panelIdAppearance}
          role="tabpanel"
          aria-labelledby={tabIdAppearance}
          className="ws-settings-section"
        >
          <div>
            <h3 className="ws-settings-heading">Giao diện có sẵn</h3>
            <p className="ws-settings-desc">
              Mọi bộ màu có sẵn đều đạt độ tương phản chữ/nền WCAG AA (tối thiểu 4.5:1) và tự động
              đồng bộ trên Web lẫn ứng dụng Desktop.
            </p>
          </div>

          <div className="ws-theme-grid" role="group" aria-label="Chọn giao diện có sẵn">
            {PRESET_THEME_METADATA.map((preset) => {
              const isSelected = theme === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`ws-theme-card ${isSelected ? 'ws-theme-card-active' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectPreset(preset.id)}
                >
                  <div className="ws-theme-card-top">
                    <span className="ws-theme-swatches" aria-hidden="true">
                      {preset.swatches.map((hex, index) => (
                        <span
                          key={`${preset.id}-${index}`}
                          className="ws-theme-swatch"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                    {isSelected && <span className="ws-theme-active-tag">Đang dùng</span>}
                  </div>
                  <span className="ws-theme-card-title">{preset.label}</span>
                  <span className="ws-theme-card-desc">{preset.description}</span>
                </button>
              )
            })}
          </div>

          <div className="ws-settings-divider" role="separator" />

          <form className="ws-form" onSubmit={handleApplyCustom} noValidate>
            <div className="ws-settings-section-head">
              <div>
                <h3 className="ws-settings-heading">Gói giao diện tùy chỉnh (JSON)</h3>
                <p className="ws-settings-desc">
                  Chỉ chấp nhận mã màu Hex (#RRGGBB hoặc #RRGGBBAA) và kiểm tra tương phản trước khi
                  áp dụng.
                  {theme === 'custom' && customTheme
                    ? ` Đang kích hoạt gói "${customTheme.name}".`
                    : ''}
                </p>
              </div>
            </div>

            {errors.length > 0 && (
              <div className="ws-alert ws-alert-danger" role="alert">
                <AlertCircleIcon />
                <div>
                  <strong>Không thể áp dụng gói giao diện:</strong>
                  <ul className="ws-settings-error-list">
                    {errors.map((err, idx) => (
                      <li key={`${idx}-${err}`}>{err}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {statusMessage && (
              <div className="ws-alert ws-alert-success" role="status" aria-live="polite">
                <CheckIcon />
                <span>{statusMessage}</span>
              </div>
            )}

            <div className="ws-field">
              <label className="ws-label" htmlFor={jsonInputId}>
                Nội dung JSON giao diện
              </label>
              <textarea
                id={jsonInputId}
                className="ws-input ws-input-mono ws-textarea ws-settings-json-input"
                value={jsonDraft}
                onChange={(e) => setJsonDraft(e.target.value)}
                spellCheck={false}
              />
            </div>

            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={(e) => void handleFileUpload(e)}
            />

            <div className="ws-settings-actions">
              <button type="submit" className="ws-btn ws-btn-primary">
                Áp dụng gói giao diện
              </button>
              <button
                type="button"
                className="ws-btn ws-btn-ghost"
                onClick={() => fileInputRef.current?.click()}
              >
                Tải tệp .json
              </button>
              <button type="button" className="ws-btn ws-btn-ghost" onClick={handleExportJson}>
                Xuất JSON mẫu
              </button>
              <button type="button" className="ws-btn ws-btn-ghost" onClick={handleResetDefault}>
                Khôi phục mặc định
              </button>
            </div>
          </form>
        </div>
      )}

      {activeTab === 'cursor' && (
        <div
          id={panelIdCursor}
          role="tabpanel"
          aria-labelledby={tabIdCursor}
          className="ws-settings-section"
        >
          <div>
            <h3 className="ws-settings-heading">Con trỏ chuột Pixel-Art</h3>
            <p className="ws-settings-desc">
              Bật gói con trỏ pixel động theo ngữ cảnh (mũi tên, chọn liên kết, nhập văn bản, đang
              xử lý). Mặc định tắt để tôn trọng con trỏ hệ thống.
            </p>
          </div>

          {cursorBlockedByDevice && (
            <div className="ws-alert ws-alert-info" role="status">
              <AlertCircleIcon />
              <span>
                {isCoarsePointer
                  ? 'Thiết bị hiện tại dùng màn hình cảm ứng (pointer: coarse), nên con trỏ pixel được tự động tắt.'
                  : 'Hệ thống đang bật giảm chuyển động (prefers-reduced-motion), nên con trỏ pixel được tự động tắt.'}
              </span>
            </div>
          )}

          <div className="ws-cursor-grid" role="group" aria-label="Chọn kiểu con trỏ chuột">
            <button
              type="button"
              className={`ws-theme-card ${cursorPack === 'system' ? 'ws-theme-card-active' : ''}`}
              aria-pressed={cursorPack === 'system'}
              onClick={() => handleSelectCursor('system')}
            >
              <div className="ws-theme-card-top">
                <span className="ws-theme-card-title">Mặc định hệ thống</span>
                {cursorPack === 'system' && <span className="ws-theme-active-tag">Đang dùng</span>}
              </div>
              <span className="ws-theme-card-desc">
                Giữ nguyên con trỏ chuẩn của hệ điều hành và trình duyệt.
              </span>
            </button>

            <button
              type="button"
              className={`ws-theme-card ${cursorPack === 'lumiflux-pixel' ? 'ws-theme-card-active' : ''}`}
              aria-pressed={cursorPack === 'lumiflux-pixel'}
              onClick={() => handleSelectCursor('lumiflux-pixel')}
            >
              <div className="ws-theme-card-top">
                <span className="ws-theme-card-title">Lumiflux Pixel (Động)</span>
                {cursorPack === 'lumiflux-pixel' && (
                  <span className="ws-theme-active-tag">Đang dùng</span>
                )}
              </div>
              <span className="ws-theme-card-desc">
                Con trỏ pixel 4 trạng thái chạy trên GPU không gây re-render React.
              </span>
            </button>
          </div>

          <div>
            <p className="ws-label">Xem trước bộ 4 trạng thái sprite</p>
            <div className="ws-cursor-preview-row">
              {(
                [
                  ['idle', 'Mặc định'],
                  ['pointer', 'Liên kết / nút'],
                  ['text', 'Nhập liệu'],
                  ['busy', 'Đang xử lý'],
                ] as const
              ).map(([stateKey, stateLabel]) => (
                <div key={stateKey} className="ws-cursor-preview-chip">
                  <span
                    className="ws-cursor-sprite-sample"
                    style={{
                      backgroundImage: `url(/cursors/lumiflux-pixel/${stateKey}.png)`,
                      backgroundSize: '128px 32px',
                    }}
                    aria-hidden="true"
                  />
                  <span>{stateLabel}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'notifications' && (
        <div
          id={panelIdNotifications}
          role="tabpanel"
          aria-labelledby={tabIdNotifications}
          className="ws-settings-section"
        >
          <div>
            <h3 className="ws-settings-heading">Thông báo desktop</h3>
            <p className="ws-settings-desc">
              Nhận thông báo khi có tin nhắn mới lúc cửa sổ Lumiflux đang ở nền. Hỗ trợ đồng bộ
              trên ứng dụng Desktop và trình duyệt web.
            </p>
          </div>

          <div className="ws-notif-permission-card">
            <div className="ws-notif-permission-meta">
              <span className="ws-label">Trạng thái quyền hệ thống</span>
              <span
                className={`ws-notif-status-pill ${
                  notifPermission === 'granted'
                    ? 'ws-notif-status-granted'
                    : notifPermission === 'denied'
                      ? 'ws-notif-status-denied'
                      : ''
                }`}
              >
                {notifPermission === 'granted' && 'Đã cấp quyền'}
                {notifPermission === 'denied' && 'Đã từ chối'}
                {notifPermission === 'default' && 'Chưa cấp quyền'}
                {notifPermission === 'unsupported' && 'Không hỗ trợ trên thiết bị này'}
              </span>
            </div>

            {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
              <button
                type="button"
                className="ws-btn ws-btn-primary"
                onClick={() => void handleRequestNotifPermission()}
              >
                Xin quyền thông báo
              </button>
            )}
          </div>

          <div className="ws-switch-list">
            <div className="ws-switch-row">
              <div className="ws-switch-copy">
                <span className="ws-switch-title">Bật thông báo tin nhắn desktop</span>
                <span className="ws-settings-desc">
                  Hiển thị thông báo hệ thống khi cửa sổ nền, mất tiêu điểm hoặc tin nhắn đến kênh
                  khác kênh đang mở.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={notificationEnabled}
                aria-label="Bật thông báo tin nhắn desktop"
                className="ws-switch-btn"
                onClick={() => setNotificationEnabled(!notificationEnabled)}
              >
                <span className="ws-switch-thumb" aria-hidden="true" />
              </button>
            </div>

            <div className="ws-switch-row">
              <div className="ws-switch-copy">
                <span className="ws-switch-title">Chỉ thông báo tin nhắn riêng (DM)</span>
                <span className="ws-settings-desc">
                  Bỏ qua thông báo từ các kênh công khai trong server để giảm gián đoạn.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={dmOnly}
                aria-label="Chỉ thông báo tin nhắn riêng (DM)"
                className="ws-switch-btn"
                disabled={!notificationEnabled}
                onClick={() => setDmOnly(!dmOnly)}
              >
                <span className="ws-switch-thumb" aria-hidden="true" />
              </button>
            </div>

            <div className="ws-switch-row">
              <div className="ws-switch-copy">
                <span className="ws-switch-title">Âm thanh thông báo tin nhắn</span>
                <span className="ws-settings-desc">
                  Phát âm báo ngắn khi nhận tin nhắn mới trên cả Web và Desktop.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={soundEnabled}
                aria-label="Âm thanh thông báo tin nhắn"
                className="ws-switch-btn"
                onClick={() => setSoundEnabled(!soundEnabled)}
              >
                <span className="ws-switch-thumb" aria-hidden="true" />
              </button>
            </div>

            <div className="ws-switch-row">
              <div className="ws-switch-copy">
                <span className="ws-switch-title">Âm thanh tham gia / rời kênh đàm thoại</span>
                <span className="ws-settings-desc">
                  Phát tín hiệu riêng khi bạn hoặc thành viên khác vào/rời kênh thoại (tự tắt khi
                  bật tắt tiếng tai nghe).
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={voiceSoundsEnabled}
                aria-label="Âm thanh tham gia / rời kênh đàm thoại"
                className="ws-switch-btn"
                onClick={() => setVoiceSoundsEnabled(!voiceSoundsEnabled)}
              >
                <span className="ws-switch-thumb" aria-hidden="true" />
              </button>
            </div>

            {isDesktop && (
              <div className="ws-switch-row">
                <div className="ws-switch-copy">
                  <span className="ws-switch-title">Chạy nền dưới khay hệ thống khi bấm dấu X</span>
                  <span className="ws-settings-desc">
                    Thu gọn cửa sổ xuống khay hệ thống để tiếp tục nhận thông báo và giữ kết nối.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={closeToTray}
                  aria-label="Chạy nền dưới khay hệ thống khi bấm dấu X"
                  className="ws-switch-btn"
                  onClick={() => void handleToggleCloseToTray()}
                >
                  <span className="ws-switch-thumb" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {notifStatus && (
            <div className="ws-alert ws-alert-info" role="status" aria-live="polite">
              <AlertCircleIcon />
              <span>{notifStatus}</span>
            </div>
          )}

          <div className="ws-settings-actions">
            <button
              type="button"
              className="ws-btn ws-btn-ghost"
              onClick={() => void handleTestNotification()}
            >
              Gửi thông báo thử
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      className="ws-modal-settings"
      title="Cài đặt ứng dụng"
      subtitle="Quản lý hồ sơ cá nhân, giao diện, con trỏ và thông báo cho phiên làm việc của bạn."
    >
      {open && <SettingsModalBody />}
    </Modal>
  )
}
