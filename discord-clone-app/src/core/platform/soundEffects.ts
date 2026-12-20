export type SoundCue =
  | 'message_notification'
  | 'voice_join'
  | 'voice_leave'
  | 'voice_peer_join'
  | 'voice_peer_leave'

interface ToneStep {
  frequency: number
  startOffsetSec: number
  durationSec: number
  gain: number
  type?: OscillatorType
}

const SOUND_PATTERNS: Record<SoundCue, readonly ToneStep[]> = {
  message_notification: [
    { frequency: 587.33, startOffsetSec: 0, durationSec: 0.09, gain: 0.14, type: 'sine' },
    { frequency: 880, startOffsetSec: 0.075, durationSec: 0.11, gain: 0.12, type: 'sine' },
  ],
  voice_join: [
    { frequency: 523.25, startOffsetSec: 0, durationSec: 0.075, gain: 0.13, type: 'triangle' },
    { frequency: 659.25, startOffsetSec: 0.055, durationSec: 0.08, gain: 0.13, type: 'triangle' },
    { frequency: 783.99, startOffsetSec: 0.11, durationSec: 0.1, gain: 0.12, type: 'sine' },
  ],
  voice_leave: [
    { frequency: 523.25, startOffsetSec: 0, durationSec: 0.085, gain: 0.13, type: 'triangle' },
    { frequency: 349.23, startOffsetSec: 0.075, durationSec: 0.12, gain: 0.12, type: 'sine' },
  ],
  voice_peer_join: [
    { frequency: 659.25, startOffsetSec: 0, durationSec: 0.065, gain: 0.1, type: 'sine' },
    { frequency: 783.99, startOffsetSec: 0.055, durationSec: 0.085, gain: 0.09, type: 'sine' },
  ],
  voice_peer_leave: [
    { frequency: 783.99, startOffsetSec: 0, durationSec: 0.065, gain: 0.1, type: 'sine' },
    { frequency: 587.33, startOffsetSec: 0.055, durationSec: 0.085, gain: 0.09, type: 'sine' },
  ],
}

type AudioContextConstructor = new () => AudioContext

let sharedAudioContext: AudioContext | null = null
let soundCueListener: ((cue: SoundCue) => void) | null = null

export function setSoundCueListener(listener: ((cue: SoundCue) => void) | null): void {
  soundCueListener = listener
}

function getAudioContextConstructor(): AudioContextConstructor | null {
  const g = globalThis as unknown as {
    AudioContext?: AudioContextConstructor
    webkitAudioContext?: AudioContextConstructor
  }
  if (typeof g.AudioContext === 'function') return g.AudioContext
  if (typeof g.webkitAudioContext === 'function') return g.webkitAudioContext
  return null
}

function getSharedAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor()
  if (!Ctor) return null
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    try {
      sharedAudioContext = new Ctor()
    } catch {
      return null
    }
  }
  return sharedAudioContext
}

function recordDomSoundCue(cue: SoundCue): void {
  if (typeof document === 'undefined' || !document.documentElement) return
  const dataset = document.documentElement.dataset
  dataset.lastSoundCue = cue
  const prevCount = Number.parseInt(dataset.soundCueCount ?? '0', 10)
  const nextCount = Number.isFinite(prevCount) ? prevCount + 1 : 1
  dataset.soundCueCount = String(nextCount)
}

export function playSoundCue(cue: SoundCue): void {
  soundCueListener?.(cue)
  recordDomSoundCue(cue)

  const ctx = getSharedAudioContext()
  if (!ctx) return

  const steps = SOUND_PATTERNS[cue]
  if (!steps || steps.length === 0) return

  try {
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {
        // Autoplay restriction may block resume before first user gesture.
      })
    }

    const baseTime = ctx.currentTime
    for (const step of steps) {
      const osc = ctx.createOscillator()
      const gainNode = ctx.createGain()

      osc.type = step.type ?? 'sine'
      osc.frequency.setValueAtTime(step.frequency, baseTime + step.startOffsetSec)

      const startAt = baseTime + step.startOffsetSec
      const attackEnd = startAt + 0.012
      const endAt = startAt + step.durationSec

      gainNode.gain.setValueAtTime(0.0001, startAt)
      gainNode.gain.linearRampToValueAtTime(step.gain, attackEnd)
      gainNode.gain.exponentialRampToValueAtTime(0.0001, endAt)

      osc.connect(gainNode)
      gainNode.connect(ctx.destination)

      osc.start(startAt)
      osc.stop(endAt + 0.01)
    }
  } catch {
    // Ignore audio synthesis errors in restricted runtimes.
  }
}
