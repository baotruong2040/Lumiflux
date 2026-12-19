import { useEffect, useId, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { validateAttachmentFile } from '../../../core/api'
import type { Channel, Guild, Invite } from '../../../core/api'
import {
  channelFormSchema,
  createGuildSchema,
  editGuildSchema,
  extractInviteCode,
  formatWorkspaceError,
  joinGuildSchema,
} from '../utils/workspaceHelpers'
import { Avatar } from './Avatar'
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
  HashIcon,
  ImagePlusIcon,
  TrashIcon,
  Volume2Icon,
} from './Icons'
import { Modal } from './Modal'

export interface CreateServerModalProps {
  open: boolean
  isPending: boolean
  onClose: () => void
  onSubmit: (payload: { name: string; iconUrl: string | null; iconFile?: File | null }) => Promise<void>
}

function CreateServerForm({
  isPending,
  onClose,
  onSubmit,
}: Omit<CreateServerModalProps, 'open'>) {
  const nameId = useId()
  const iconId = useId()
  const iconFileId = useId()
  const errorId = useId()
  const iconFileRef = useRef<HTMLInputElement | null>(null)
  const [name, setName] = useState('')
  const [iconUrl, setIconUrl] = useState('')
  const [iconFile, setIconFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl)
      }
    }
  }, [previewUrl])

  function handleSelectIconFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const err = validateAttachmentFile(file)
    if (err) {
      setError(err)
      return
    }
    setError(null)
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl)
    }
    setIconFile(file)
    setPreviewUrl(URL.createObjectURL(file))
  }

  function handleClearIconFile() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl)
    }
    setIconFile(null)
    setPreviewUrl(null)
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)

    const parsed = createGuildSchema.safeParse({ name, iconUrl })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Dữ liệu chưa hợp lệ')
      return
    }

    try {
      await onSubmit({
        name: parsed.data.name,
        iconUrl: iconFile ? null : parsed.data.iconUrl ? parsed.data.iconUrl : null,
        iconFile,
      })
      onClose()
    } catch (err) {
      setError(formatWorkspaceError(err))
    }
  }

  return (
    <form className="ws-form" onSubmit={handleSubmit} noValidate>
      {error && (
        <div id={errorId} className="ws-alert ws-alert-danger" role="alert">
          <AlertCircleIcon />
          <span>{error}</span>
        </div>
      )}

      <div className="ws-guild-icon-picker">
        <div className="ws-guild-icon-preview" aria-hidden="true">
          <Avatar
            src={previewUrl ?? (iconUrl.trim() || null)}
            label={name.trim() || 'LF'}
            alt={name.trim() || 'Biểu tượng server'}
            size={64}
            className="ws-server-avatar"
          />
        </div>
        <div className="ws-guild-icon-controls">
          <input
            ref={iconFileRef}
            id={iconFileId}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            onChange={handleSelectIconFile}
            aria-label="Chọn ảnh đại diện server"
          />
          <div className="ws-guild-icon-btns">
            <button
              type="button"
              className="ws-btn ws-btn-ghost ws-btn-icon-text"
              disabled={isPending}
              onClick={() => iconFileRef.current?.click()}
            >
              <ImagePlusIcon width={16} height={16} />
              <span>{iconFile ? 'Đổi ảnh server' : 'Chọn ảnh server'}</span>
            </button>
            {iconFile && (
              <button
                type="button"
                className="ws-btn ws-btn-ghost ws-btn-icon-text"
                disabled={isPending}
                onClick={handleClearIconFile}
              >
                <TrashIcon width={15} height={15} />
                <span>Bỏ ảnh</span>
              </button>
            )}
          </div>
          <p className="ws-guild-icon-hint">PNG, JPEG, WebP hoặc GIF (tối đa 5 MB).</p>
        </div>
      </div>

      <div className="ws-field">
        <label className="ws-label" htmlFor={nameId}>
          Tên server
        </label>
        <input
          id={nameId}
          type="text"
          className={`ws-input${error ? ' ws-input-invalid' : ''}`}
          placeholder="Tên server, ví dụ: Nhóm kỹ thuật"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          maxLength={100}
        />
      </div>

      {!iconFile && (
        <div className="ws-field">
          <label className="ws-label" htmlFor={iconId}>
            Hoặc dán Icon URL (tùy chọn)
          </label>
          <input
            id={iconId}
            type="url"
            className="ws-input"
            placeholder="https://example.com/icon.png"
            value={iconUrl}
            onChange={(e) => setIconUrl(e.target.value)}
          />
        </div>
      )}

      <div className="ws-modal-footer">
        <button type="button" className="ws-btn ws-btn-ghost" onClick={onClose} disabled={isPending}>
          Hủy
        </button>
        <button type="submit" className="ws-btn ws-btn-primary" disabled={isPending}>
          {isPending ? 'Đang tạo...' : 'Tạo server'}
        </button>
      </div>
    </form>
  )
}

export function CreateServerModal({ open, isPending, onClose, onSubmit }: CreateServerModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tạo server mới"
      subtitle="Server của bạn sẽ tự động có sẵn kênh #general và gán bạn làm Owner."
    >
      {open && <CreateServerForm isPending={isPending} onClose={onClose} onSubmit={onSubmit} />}
    </Modal>
  )
}

export interface EditServerModalProps {
  open: boolean
  guild: Guild | null
  isPending: boolean
  onClose: () => void
  onSubmit: (guildId: string, payload: { name: string; iconUrl: string | null }) => Promise<void>
  onUploadIcon: (guildId: string, file: File) => Promise<Guild>
}

function EditServerForm({
  guild,
  isPending,
  onClose,
  onSubmit,
  onUploadIcon,
}: {
  guild: Guild
  isPending: boolean
  onClose: () => void
  onSubmit: (guildId: string, payload: { name: string; iconUrl: string | null }) => Promise<void>
  onUploadIcon: (guildId: string, file: File) => Promise<Guild>
}) {
  const nameId = useId()
  const iconId = useId()
  const iconFileId = useId()
  const errorId = useId()
  const iconFileRef = useRef<HTMLInputElement | null>(null)
  const [name, setName] = useState(guild.name)
  const [iconUrl, setIconUrl] = useState(guild.iconUrl ?? '')
  const [uploadingIcon, setUploadingIcon] = useState(false)
  const [uploadStatus, setUploadStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleIconUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setError(null)
    setUploadStatus(null)
    const validationErr = validateAttachmentFile(file)
    if (validationErr) {
      setError(validationErr)
      return
    }

    setUploadingIcon(true)
    try {
      const updated = await onUploadIcon(guild.id, file)
      setIconUrl(updated.iconUrl ?? '')
      setUploadStatus('Đã cập nhật ảnh đại diện server.')
    } catch (err) {
      setError(formatWorkspaceError(err))
    } finally {
      setUploadingIcon(false)
    }
  }

  async function handleRemoveIcon() {
    setError(null)
    setUploadStatus(null)
    setIconUrl('')
    setUploadStatus('Đã gỡ ảnh. Nhấn "Lưu thay đổi" để áp dụng.')
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    setUploadStatus(null)

    const parsed = editGuildSchema.safeParse({ name, iconUrl })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Dữ liệu chưa hợp lệ')
      return
    }

    try {
      await onSubmit(guild.id, {
        name: parsed.data.name,
        iconUrl: parsed.data.iconUrl ? parsed.data.iconUrl : null,
      })
      onClose()
    } catch (err) {
      setError(formatWorkspaceError(err))
    }
  }

  return (
    <form className="ws-form" onSubmit={handleSubmit} noValidate>
      {error && (
        <div id={errorId} className="ws-alert ws-alert-danger" role="alert">
          <AlertCircleIcon />
          <span>{error}</span>
        </div>
      )}

      {uploadStatus && (
        <div className="ws-alert ws-alert-success" role="status" aria-live="polite">
          <CheckIcon />
          <span>{uploadStatus}</span>
        </div>
      )}

      <div className="ws-guild-icon-picker">
        <div className="ws-guild-icon-preview" aria-hidden="true">
          <Avatar
            src={iconUrl.trim() || null}
            label={name.trim() || guild.name}
            alt={name.trim() || guild.name}
            size={64}
            className="ws-server-avatar"
          />
        </div>
        <div className="ws-guild-icon-controls">
          <input
            ref={iconFileRef}
            id={iconFileId}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            onChange={(e) => void handleIconUpload(e)}
            aria-label="Chọn tệp ảnh đại diện server"
          />
          <div className="ws-guild-icon-btns">
            <button
              type="button"
              className="ws-btn ws-btn-primary ws-btn-icon-text"
              disabled={uploadingIcon || isPending}
              onClick={() => iconFileRef.current?.click()}
            >
              <ImagePlusIcon width={16} height={16} />
              <span>{uploadingIcon ? 'Đang tải...' : 'Tải ảnh server'}</span>
            </button>
            <button
              type="button"
              className="ws-btn ws-btn-ghost ws-btn-icon-text"
              disabled={uploadingIcon || isPending || !iconUrl.trim()}
              onClick={() => void handleRemoveIcon()}
            >
              <TrashIcon width={15} height={15} />
              <span>Xóa ảnh</span>
            </button>
          </div>
          <p className="ws-guild-icon-hint">Hỗ trợ PNG, JPEG, WebP hoặc GIF (tối đa 5 MB).</p>
        </div>
      </div>

      <div className="ws-field">
        <label className="ws-label" htmlFor={nameId}>
          Tên server
        </label>
        <input
          id={nameId}
          type="text"
          className={`ws-input${error ? ' ws-input-invalid' : ''}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          maxLength={100}
        />
      </div>

      <div className="ws-field">
        <label className="ws-label" htmlFor={iconId}>
          Icon URL (để trống để xóa icon)
        </label>
        <input
          id={iconId}
          type="text"
          className="ws-input"
          placeholder="https://example.com/icon.png"
          value={iconUrl}
          onChange={(e) => setIconUrl(e.target.value)}
        />
      </div>

      <div className="ws-modal-footer">
        <button type="button" className="ws-btn ws-btn-ghost" onClick={onClose} disabled={isPending || uploadingIcon}>
          Hủy
        </button>
        <button type="submit" className="ws-btn ws-btn-primary" disabled={isPending || uploadingIcon}>
          {isPending ? 'Đang lưu...' : 'Lưu thay đổi'}
        </button>
      </div>
    </form>
  )
}

export function EditServerModal({
  open,
  guild,
  isPending,
  onClose,
  onSubmit,
  onUploadIcon,
}: EditServerModalProps) {
  return (
    <Modal open={open} onClose={onClose} title="Chỉnh sửa server" subtitle="Cập nhật tên hoặc ảnh đại diện của server.">
      {open && guild && (
        <EditServerForm
          key={guild.id}
          guild={guild}
          isPending={isPending}
          onClose={onClose}
          onSubmit={onSubmit}
          onUploadIcon={onUploadIcon}
        />
      )}
    </Modal>
  )
}

export interface JoinServerModalProps {
  open: boolean
  isPending: boolean
  onClose: () => void
  onSubmit: (code: string) => Promise<void>
}

function JoinServerForm({
  isPending,
  onClose,
  onSubmit,
}: Omit<JoinServerModalProps, 'open'>) {
  const codeId = useId()
  const errorId = useId()
  const [rawCode, setRawCode] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)

    const code = extractInviteCode(rawCode)
    const parsed = joinGuildSchema.safeParse({ code })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Vui lòng nhập mã mời')
      return
    }

    try {
      await onSubmit(parsed.data.code)
      onClose()
    } catch (err) {
      setError(formatWorkspaceError(err))
    }
  }

  return (
    <form className="ws-form" onSubmit={handleSubmit} noValidate>
      {error && (
        <div id={errorId} className="ws-alert ws-alert-danger" role="alert">
          <AlertCircleIcon />
          <span>{error}</span>
        </div>
      )}

      <div className="ws-field">
        <label className="ws-label" htmlFor={codeId}>
          Mã mời
        </label>
        <input
          id={codeId}
          type="text"
          className={`ws-input ws-input-mono${error ? ' ws-input-invalid' : ''}`}
          placeholder="Dán mã mời hoặc đường dẫn mời"
          value={rawCode}
          onChange={(e) => setRawCode(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
        />
      </div>

      <div className="ws-modal-footer">
        <button type="button" className="ws-btn ws-btn-ghost" onClick={onClose} disabled={isPending}>
          Hủy
        </button>
        <button type="submit" className="ws-btn ws-btn-success" disabled={isPending}>
          {isPending ? 'Đang tham gia...' : 'Tham gia server'}
        </button>
      </div>
    </form>
  )
}

export function JoinServerModal({ open, isPending, onClose, onSubmit }: JoinServerModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tham gia server"
      subtitle="Nhập mã mời được thành viên server chia sẻ để tham gia ngay."
    >
      {open && <JoinServerForm isPending={isPending} onClose={onClose} onSubmit={onSubmit} />}
    </Modal>
  )
}

export interface CreateInviteModalProps {
  open: boolean
  guild: Guild | null
  isPending: boolean
  onClose: () => void
  onGenerate: (guildId: string, payload: { maxUses: number | null; expiresInHours: number | null }) => Promise<Invite>
}

function CreateInviteForm({
  guild,
  isPending,
  onGenerate,
}: {
  guild: Guild
  isPending: boolean
  onGenerate: (guildId: string, payload: { maxUses: number | null; expiresInHours: number | null }) => Promise<Invite>
}) {
  const expiresId = useId()
  const maxUsesId = useId()
  const resultCodeId = useId()
  const errorId = useId()
  const [maxUsesStr, setMaxUsesStr] = useState('')
  const [expiresHoursStr, setExpiresHoursStr] = useState('168')
  const [invite, setInvite] = useState<Invite | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleGenerate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    setCopied(false)

    const trimmedUses = maxUsesStr.trim()
    let maxUses: number | null = null
    if (trimmedUses !== '') {
      const parsedUses = Number.parseInt(trimmedUses, 10)
      if (!Number.isInteger(parsedUses) || parsedUses < 1) {
        setError('Số lượt tối đa phải là số nguyên lớn hơn 0 (hoặc để trống).')
        return
      }
      maxUses = parsedUses
    }

    const expiresInHours = expiresHoursStr === 'never' ? null : Number.parseInt(expiresHoursStr, 10)

    try {
      const created = await onGenerate(guild.id, { maxUses, expiresInHours })
      setInvite(created)
    } catch (err) {
      setError(formatWorkspaceError(err))
    }
  }

  async function handleCopy() {
    if (!invite) return
    try {
      await navigator.clipboard.writeText(invite.code)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <form className="ws-form" onSubmit={handleGenerate} noValidate>
      {error && (
        <div id={errorId} className="ws-alert ws-alert-danger" role="alert">
          <AlertCircleIcon />
          <span>{error}</span>
        </div>
      )}

      <div className="ws-invite-options">
        <div className="ws-field">
          <label className="ws-label" htmlFor={expiresId}>
            Hạn sử dụng
          </label>
          <select
            id={expiresId}
            className="ws-input"
            value={expiresHoursStr}
            onChange={(e) => setExpiresHoursStr(e.target.value)}
          >
            <option value="1">1 giờ</option>
            <option value="24">24 giờ</option>
            <option value="168">7 ngày (mặc định)</option>
            <option value="never">Không giới hạn</option>
          </select>
        </div>

        <div className="ws-field">
          <label className="ws-label" htmlFor={maxUsesId}>
            Số lượt tối đa
          </label>
          <input
            id={maxUsesId}
            type="number"
            min={1}
            className={`ws-input${error ? ' ws-input-invalid' : ''}`}
            placeholder="Không giới hạn"
            value={maxUsesStr}
            onChange={(e) => setMaxUsesStr(e.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
          />
        </div>
      </div>

      <button type="submit" className="ws-btn ws-btn-primary ws-btn-block" disabled={isPending}>
        {isPending ? 'Đang tạo mã mời...' : invite ? 'Tạo mã mời mới' : 'Tạo mã mời'}
      </button>

      {invite && (
        <div className="ws-invite-result">
          <label className="ws-label" htmlFor={resultCodeId}>
            Mã mời đã sẵn sàng
          </label>
          <div className="ws-invite-copy-row">
            <input
              id={resultCodeId}
              type="text"
              readOnly
              className="ws-input ws-input-mono"
              value={invite.code}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" className="ws-btn ws-btn-success ws-btn-icon-text" onClick={handleCopy}>
              {copied ? <CheckIcon /> : <CopyIcon />}
              <span>{copied ? 'Đã chép' : 'Sao chép'}</span>
            </button>
          </div>
          <p className="ws-invite-meta">
            Đã dùng: {invite.uses}
            {invite.maxUses !== null ? ` / ${invite.maxUses}` : ' (không giới hạn lượt)'}
            {invite.expiresAt
              ? ` • Hết hạn lúc ${new Date(invite.expiresAt).toLocaleString('vi-VN')}`
              : ' • Không giới hạn thời gian'}
          </p>
        </div>
      )}
    </form>
  )
}

export function CreateInviteModal({ open, guild, isPending, onClose, onGenerate }: CreateInviteModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={guild ? `Mời bạn bè vào ${guild.name}` : 'Tạo mã mời'}
      subtitle="Gửi mã mời này cho tài khoản khác để họ tham gia server."
    >
      {open && guild && (
        <CreateInviteForm key={guild.id} guild={guild} isPending={isPending} onGenerate={onGenerate} />
      )}
    </Modal>
  )
}

export interface ChannelFormModalProps {
  open: boolean
  mode: 'create' | 'edit'
  defaultType?: 0 | 1
  channel: Channel | null
  isPending: boolean
  onClose: () => void
  onSubmit: (payload: { name: string; type?: number; topic: string | null }) => Promise<void>
}

function ChannelFormInner({
  mode,
  defaultType = 0,
  channel,
  isPending,
  onClose,
  onSubmit,
}: Omit<ChannelFormModalProps, 'open'>) {
  const nameId = useId()
  const topicId = useId()
  const errorId = useId()
  const [channelType, setChannelType] = useState<number>(
    mode === 'edit' && channel ? channel.type : defaultType,
  )
  const [name, setName] = useState(mode === 'edit' && channel ? channel.name : '')
  const [topic, setTopic] = useState(mode === 'edit' && channel ? (channel.topic ?? '') : '')
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)

    const parsed = channelFormSchema.safeParse({ name, topic })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Dữ liệu kênh chưa hợp lệ')
      return
    }

    try {
      await onSubmit({
        name: parsed.data.name,
        ...(mode === 'create' ? { type: channelType } : {}),
        topic: parsed.data.topic ? parsed.data.topic : null,
      })
      onClose()
    } catch (err) {
      setError(formatWorkspaceError(err))
    }
  }

  return (
    <form className="ws-form" onSubmit={handleSubmit} noValidate>
      {error && (
        <div id={errorId} className="ws-alert ws-alert-danger" role="alert">
          <AlertCircleIcon />
          <span>{error}</span>
        </div>
      )}

      {mode === 'create' && (
        <div className="ws-field" role="radiogroup" aria-label="Loại kênh">
          <span className="ws-label">Loại kênh</span>
          <div className="ws-channel-type-grid">
            <button
              type="button"
              role="radio"
              aria-checked={channelType === 0}
              className={`ws-channel-type-option ${channelType === 0 ? 'ws-channel-type-option-active' : ''}`}
              onClick={() => setChannelType(0)}
            >
              <HashIcon width={18} height={18} />
              <span>
                <span className="ws-channel-type-title">Kênh văn bản</span>
                <span className="ws-channel-type-desc">Nhắn tin, đính kèm ảnh và phản hồi</span>
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={channelType === 1}
              className={`ws-channel-type-option ${channelType === 1 ? 'ws-channel-type-option-active' : ''}`}
              onClick={() => setChannelType(1)}
            >
              <Volume2Icon width={18} height={18} />
              <span>
                <span className="ws-channel-type-title">Kênh thoại</span>
                <span className="ws-channel-type-desc">Trò chuyện giọng nói trực tiếp P2P</span>
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="ws-field">
        <label className="ws-label" htmlFor={nameId}>
          Tên kênh
        </label>
        <input
          id={nameId}
          type="text"
          className={`ws-input${error ? ' ws-input-invalid' : ''}`}
          placeholder={channelType === 1 ? 'phong-thoai' : 'ten-kenh'}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          maxLength={100}
        />
      </div>

      <div className="ws-field">
        <label className="ws-label" htmlFor={topicId}>
          Chủ đề / mô tả (tùy chọn)
        </label>
        <textarea
          id={topicId}
          className="ws-input ws-textarea"
          rows={3}
          placeholder="Mô tả ngắn nội dung trao đổi trong kênh"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          maxLength={255}
        />
      </div>

      <div className="ws-modal-footer">
        <button type="button" className="ws-btn ws-btn-ghost" onClick={onClose} disabled={isPending}>
          Hủy
        </button>
        <button type="submit" className="ws-btn ws-btn-primary" disabled={isPending}>
          {isPending ? 'Đang lưu...' : mode === 'create' ? 'Tạo kênh' : 'Lưu thay đổi'}
        </button>
      </div>
    </form>
  )
}

export function ChannelFormModal({
  open,
  mode,
  defaultType = 0,
  channel,
  isPending,
  onClose,
  onSubmit,
}: ChannelFormModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'Tạo kênh mới' : `Chỉnh sửa #${channel?.name ?? 'kênh'}`}
      subtitle={
        mode === 'create'
          ? 'Tên kênh phải là duy nhất trong cùng server.'
          : 'Cập nhật tên hiển thị hoặc mô tả chủ đề của kênh.'
      }
    >
      {open && (
        <ChannelFormInner
          key={`${mode}-${defaultType}-${channel?.id ?? 'new'}`}
          mode={mode}
          defaultType={defaultType}
          channel={channel}
          isPending={isPending}
          onClose={onClose}
          onSubmit={onSubmit}
        />
      )}
    </Modal>
  )
}

export interface ConfirmActionModalProps {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  isPending: boolean
  onClose: () => void
  onConfirm: () => Promise<void>
}

function ConfirmActionInner({
  description,
  confirmLabel,
  isPending,
  onClose,
  onConfirm,
}: Omit<ConfirmActionModalProps, 'open' | 'title'>) {
  const [error, setError] = useState<string | null>(null)

  async function handleConfirm() {
    setError(null)
    try {
      await onConfirm()
      onClose()
    } catch (err) {
      setError(formatWorkspaceError(err))
    }
  }

  return (
    <div className="ws-form">
      {error && (
        <div className="ws-alert ws-alert-danger" role="alert">
          <AlertCircleIcon />
          <span>{error}</span>
        </div>
      )}
      <p className="ws-confirm-text">{description}</p>
      <div className="ws-modal-footer">
        <button type="button" className="ws-btn ws-btn-ghost" onClick={onClose} disabled={isPending}>
          Hủy
        </button>
        <button type="button" className="ws-btn ws-btn-danger" onClick={handleConfirm} disabled={isPending}>
          {isPending ? 'Đang xử lý...' : confirmLabel}
        </button>
      </div>
    </div>
  )
}

export function ConfirmActionModal({
  open,
  title,
  description,
  confirmLabel,
  isPending,
  onClose,
  onConfirm,
}: ConfirmActionModalProps) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      {open && (
        <ConfirmActionInner
          key={title}
          description={description}
          confirmLabel={confirmLabel}
          isPending={isPending}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      )}
    </Modal>
  )
}
