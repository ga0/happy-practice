import { parseAnswer } from './math.ts'
import { canChallenge, earnsSpeedReward, speedGroup } from './rewards.ts'
import type { Activity, Attempt, InputMode, Presentation, Round } from './types.ts'

export function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
}

export function emptyActivity(): Activity {
  return { shownAt: null, firstInputAt: null, confirmedAt: null, elapsedMs: 0, interruptions: [], events: [], inputMode: null }
}

export function combineInputModes(previous: InputMode | null, next: InputMode): InputMode {
  if (previous === null || previous === next) return next
  return 'mixed'
}

export function createAttempt(round: Round, presentation: Presentation, raw: string, activity: Activity): Attempt | null {
  const parsed = parseAnswer(raw)
  if (parsed === null || activity.confirmedAt === null || activity.inputMode === null) return null
  const { question } = presentation
  const group = speedGroup(question, round.device, activity.inputMode)
  const threshold = group !== null && canChallenge(question) ? round.thresholds[group] ?? null : null
  const attempt: Attempt = {
    id: newId(), presentationId: presentation.id, roundId: round.id, question,
    raw, parsed, correct: parsed === question.answer, firstConfirmation: true,
    device: round.device, activity, speedGroup: group, speedThresholdMs: threshold, fast: false,
  }
  return { ...attempt, fast: earnsSpeedReward(attempt) }
}
