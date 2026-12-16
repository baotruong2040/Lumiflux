import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  CursorManifestSchema,
  detectCursorState,
  shouldDisablePixelCursor,
} from './cursorManifest'
import type { CursorManifest, CursorVisualState } from './cursorManifest'
import { useCursorStore } from './cursorStore'
import './PixelCursor.css'

function queryMedia(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia(query).matches
}

export function PixelCursor() {
  const packId = useCursorStore((s) => s.packId)
  const [manifest, setManifest] = useState<CursorManifest | null>(null)
  const [coarsePointer, setCoarsePointer] = useState(() => queryMedia('(pointer: coarse)'))
  const [reducedMotion, setReducedMotion] = useState(() =>
    queryMedia('(prefers-reduced-motion: reduce)'),
  )

  const cursorElRef = useRef<HTMLDivElement | null>(null)
  const posRef = useRef({ x: -100, y: -100 })
  const visibleRef = useRef(false)
  const visualStateRef = useRef<CursorVisualState>('idle')
  const rafIdRef = useRef<number | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return

    const coarseMq = window.matchMedia('(pointer: coarse)')
    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)')

    function syncMedia() {
      setCoarsePointer(coarseMq.matches)
      setReducedMotion(motionMq.matches)
    }

    syncMedia()
    coarseMq.addEventListener('change', syncMedia)
    motionMq.addEventListener('change', syncMedia)
    return () => {
      coarseMq.removeEventListener('change', syncMedia)
      motionMq.removeEventListener('change', syncMedia)
    }
  }, [])

  const isDisabled = packId === 'system' || shouldDisablePixelCursor(coarsePointer, reducedMotion)
  const activeManifest = !isDisabled && manifest?.id === packId ? manifest : null

  useEffect(() => {
    if (isDisabled) {
      return
    }

    const controller = new AbortController()
    fetch(`/cursors/${packId}/manifest.json`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        return res.json()
      })
      .then((raw: unknown) => {
        const parsed = CursorManifestSchema.safeParse(raw)
        if (parsed.success) {
          setManifest(parsed.data)
        } else {
          setManifest(null)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setManifest(null)
        }
      })

    return () => {
      controller.abort()
    }
  }, [packId, isDisabled])

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return
    const root = document.documentElement

    if (!activeManifest) {
      root.classList.remove('pixel-cursor-active')
      return
    }

    root.classList.add('pixel-cursor-active')
    const currentManifest = activeManifest

    function applyToDom() {
      rafIdRef.current = null
      const el = cursorElRef.current
      if (!el) return

      const state = visualStateRef.current
      const spec = currentManifest.states[state]
      const { x, y } = posRef.current

      el.dataset.visible = visibleRef.current ? 'true' : 'false'
      if (el.dataset.state !== state) {
        el.dataset.state = state
        el.style.backgroundImage = `url(/cursors/${currentManifest.id}/${spec.sprite})`
        el.style.backgroundSize = `${spec.frames * currentManifest.frameSize}px ${currentManifest.frameSize}px`
        el.style.animationDuration = `${spec.durationMs}ms`
        el.style.animationTimingFunction = `steps(${spec.frames})`
        el.style.setProperty(
          '--pixel-cursor-strip-w',
          `${spec.frames * currentManifest.frameSize}px`,
        )
      }
      el.style.transform = `translate3d(${x - spec.hotspotX}px, ${y - spec.hotspotY}px, 0)`
    }

    function scheduleRender() {
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(applyToDom)
      }
    }

    function handlePointerMove(e: PointerEvent) {
      if (e.pointerType !== 'mouse') return
      posRef.current.x = e.clientX
      posRef.current.y = e.clientY
      visibleRef.current = true
      visualStateRef.current = detectCursorState(e.target)
      scheduleRender()
    }

    function handlePointerLeave() {
      visibleRef.current = false
      scheduleRender()
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    document.addEventListener('pointerleave', handlePointerLeave)
    window.addEventListener('blur', handlePointerLeave)

    return () => {
      root.classList.remove('pixel-cursor-active')
      window.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('pointerleave', handlePointerLeave)
      window.removeEventListener('blur', handlePointerLeave)
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
    }
  }, [activeManifest])

  if (!activeManifest) {
    return null
  }

  const initialSpec = activeManifest.states.idle
  const style = {
    width: `${activeManifest.frameSize}px`,
    height: `${activeManifest.frameSize}px`,
    backgroundImage: `url(/cursors/${activeManifest.id}/${initialSpec.sprite})`,
    backgroundSize: `${initialSpec.frames * activeManifest.frameSize}px ${activeManifest.frameSize}px`,
    animationDuration: `${initialSpec.durationMs}ms`,
    '--pixel-cursor-strip-w': `${initialSpec.frames * activeManifest.frameSize}px`,
  } as CSSProperties

  return (
    <div
      ref={cursorElRef}
      className="pixel-cursor-layer"
      data-visible="false"
      data-state="idle"
      aria-hidden="true"
      style={style}
    />
  )
}
