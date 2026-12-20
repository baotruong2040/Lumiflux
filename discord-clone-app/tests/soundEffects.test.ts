import assert from 'node:assert/strict'
import test from 'node:test'
import { playSoundCue, setSoundCueListener } from '../src/core/platform/index.ts'
import type { SoundCue } from '../src/core/platform/index.ts'

test('playSoundCue notifies listener for all 5 cues and safely no-ops without AudioContext', () => {
  const received: SoundCue[] = []
  setSoundCueListener((cue) => received.push(cue))

  try {
    const allCues: SoundCue[] = [
      'message_notification',
      'voice_join',
      'voice_leave',
      'voice_peer_join',
      'voice_peer_leave',
    ]
    for (const cue of allCues) {
      playSoundCue(cue)
    }
    assert.deepEqual(received, allCues)
  } finally {
    setSoundCueListener(null)
  }
})
