import { useId, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  PRESET_THEME_METADATA,
  exportThemeJson,
} from '../../../theme/applyTheme'
import type { PresetThemeId } from '../../../theme/applyTheme'
import { useThemeStore } from '../../../theme/themeStore'
import { AlertCircleIcon, CheckIcon } from './Icons'
import { Modal } from './Modal'
import './SettingsModal.css'

export interface SettingsModalProps {
  open: boolean
  onClose: () => void
}

type SettingsTabId = 'appearance'

function buildSampleCustomJson(preset: PresetThemeId): string {
  const meta = PRESET_THEME_METADATA.find((p) => p.id === preset)
  const base = meta?.base ?? 'dark'
  return exportThemeJson('Custom Lumiflux', base)
}

function SettingsModalBody() {
  const tabIdAppearance = useId()
  const panelIdAppearance = useId()
  const jsonInputId = useId()
  const fileInputId = useId()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const tabListRef = useRef<HTMLDivElement | null>(null)

  const [activeTab, setActiveTab] = useState<SettingsTabId>('appearance')

  const theme = useThemeStore((s) => s.theme)
  const customTheme = useThemeStore((s) => s.customTheme)
  const setTheme = useThemeStore((s) => s.setTheme)
  const applyCustomTheme = useThemeStore((s) => s.applyCustomTheme)
  const resetCustomTheme = useThemeStore((s) => s.resetCustomTheme)

  const [jsonDraft, setJsonDraft] = useState<string>(() =>
    customTheme
      ? JSON.stringify(customTheme, null, 2)
      : buildSampleCustomJson(theme === 'custom' ? 'lumiflux-dark' : theme),
  )
  const [errors, setErrors] = useState<string[]>([])
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const tabs: Array<{ id: SettingsTabId; label: string; tabId: string; panelId: string }> = [
    {
      id: 'appearance',
      label: 'Giao diện',
      tabId: tabIdAppearance,
      panelId: panelIdAppearance,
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

  function handleSelectPreset(presetId: PresetThemeId) {
    setErrors([])
    setStatusMessage(null)
    setTheme(presetId)
    setStatusMessage(`Đã chuyển sang giao diện ${PRESET_THEME_METADATA.find((m) => m.id === presetId)?.label ?? presetId}.`)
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
        : buildSampleCustomJson(theme === 'custom' ? 'lumiflux-dark' : theme)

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
    setJsonDraft(buildSampleCustomJson('lumiflux-dark'))
    setStatusMessage('Đã khôi phục về giao diện Obsidian mặc định.')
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
      subtitle="Tùy chỉnh giao diện, con trỏ và thông báo cá nhân cho phiên làm việc của bạn."
    >
      {open && <SettingsModalBody />}
    </Modal>
  )
}
