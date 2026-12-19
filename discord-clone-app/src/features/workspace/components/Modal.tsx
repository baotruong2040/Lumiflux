import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { CloseIcon } from './Icons'

export interface ModalProps {
  open: boolean
  title: string
  subtitle?: string
  className?: string
  onClose: () => void
  children: ReactNode
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

const BODY_PRIMARY_SELECTOR = [
  '.ws-modal-body input:not([disabled])',
  '.ws-modal-body select:not([disabled])',
  '.ws-modal-body textarea:not([disabled])',
  '.ws-modal-body button:not([disabled])',
].join(', ')

export function Modal({ open, title, subtitle, className, onClose, children }: ModalProps) {
  const titleId = useId()
  const subtitleId = useId()
  const modalRef = useRef<HTMLElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return

    const activeBeforeOpen =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const modalEl = modalRef.current
    previousFocusRef.current =
      activeBeforeOpen && (!modalEl || !modalEl.contains(activeBeforeOpen))
        ? activeBeforeOpen
        : null

    if (modalEl && !modalEl.contains(document.activeElement)) {
      const preferredTarget =
        modalEl.querySelector<HTMLElement>(BODY_PRIMARY_SELECTOR) ??
        modalEl.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
      if (preferredTarget) {
        preferredTarget.focus()
      } else {
        modalEl.focus()
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }

      if (e.key !== 'Tab' || !modalRef.current) return

      const focusables = Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => !el.closest('[hidden]'))

      if (focusables.length === 0) {
        e.preventDefault()
        modalRef.current.focus()
        return
      }

      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement

      if (!modalRef.current.contains(active)) {
        e.preventDefault()
        if (e.shiftKey) {
          last.focus()
        } else {
          first.focus()
        }
        return
      }

      if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      const previous = previousFocusRef.current
      if (previous && previous.isConnected) {
        previous.focus()
      }
    }
  }, [open])

  if (!open) {
    return null
  }

  return (
    <div
      className="ws-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <section
        ref={modalRef}
        className={`ws-modal${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        tabIndex={-1}
      >
        <header className="ws-modal-header">
          <div>
            <h2 id={titleId} className="ws-modal-title">
              {title}
            </h2>
            {subtitle && (
              <p id={subtitleId} className="ws-modal-subtitle">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            className="ws-modal-close"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
          >
            <CloseIcon />
          </button>
        </header>
        <div className="ws-modal-body">{children}</div>
      </section>
    </div>
  )
}
