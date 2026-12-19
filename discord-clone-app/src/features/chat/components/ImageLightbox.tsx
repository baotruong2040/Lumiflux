import { useEffect, useRef, useState } from 'react'
import { getAttachmentContentUrl } from '../../../core/api'
import type { MessageAttachment } from '../../../core/api'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
} from '../../workspace/components/Icons'
import './ImageLightbox.css'

export interface ImageLightboxProps {
  attachments: MessageAttachment[]
  initialIndex: number
  onClose: () => void
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(2)} MB`
}

export function ImageLightbox({ attachments, initialIndex, onClose }: ImageLightboxProps) {
  const safeInitial = Math.max(0, Math.min(initialIndex, attachments.length - 1))
  const [index, setIndex] = useState(safeInitial)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  const active = attachments[index] ?? attachments[0]
  const total = attachments.length

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeBtnRef.current?.focus()

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowLeft' && total > 1) {
        e.preventDefault()
        setIndex((prev) => (prev - 1 + total) % total)
      } else if (e.key === 'ArrowRight' && total > 1) {
        e.preventDefault()
        setIndex((prev) => (prev + 1) % total)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      previousFocusRef.current?.focus()
    }
  }, [onClose, total])

  if (!active) return null
  const mediaUrl = getAttachmentContentUrl(active)

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Xem ảnh: ${active.filename}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div className="lightbox-dialog">
        <header className="lightbox-header">
          <div className="lightbox-meta">
            <span className="lightbox-filename" title={active.filename}>
              {active.filename}
            </span>
            <span className="lightbox-details">
              {formatBytes(active.sizeBytes)}
              {active.width && active.height ? ` · ${active.width}x${active.height}px` : ''}
              {total > 1 ? ` · ${index + 1}/${total}` : ''}
            </span>
          </div>

          <div className="lightbox-actions">
            <a
              href={mediaUrl}
              download={active.filename}
              target="_blank"
              rel="noreferrer"
              className="lightbox-action-btn"
              aria-label={`Tải xuống ${active.filename}`}
            >
              <DownloadIcon />
              <span>Tải xuống</span>
            </a>

            <button
              ref={closeBtnRef}
              type="button"
              className="lightbox-close-btn"
              onClick={onClose}
              aria-label="Đóng trình xem ảnh (Esc)"
              title="Đóng (Esc)"
            >
              <CloseIcon />
            </button>
          </div>
        </header>

        <div className="lightbox-stage">
          {total > 1 && (
            <button
              type="button"
              className="lightbox-nav-btn lightbox-nav-prev"
              onClick={() => setIndex((prev) => (prev - 1 + total) % total)}
              aria-label="Ảnh trước"
            >
              <ChevronLeftIcon />
            </button>
          )}

          <div className="lightbox-image-frame">
            <img
              src={mediaUrl}
              alt={active.filename}
              width={active.width ?? undefined}
              height={active.height ?? undefined}
              className="lightbox-image"
            />
          </div>

          {total > 1 && (
            <button
              type="button"
              className="lightbox-nav-btn lightbox-nav-next"
              onClick={() => setIndex((prev) => (prev + 1) % total)}
              aria-label="Ảnh tiếp theo"
            >
              <ChevronRightIcon />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
