import { validRounds } from './stats.ts'
import type { Attempt, History, Round } from './types.ts'

const referenceRoundCount = 5

export function roundRecordTarget(history: History, current: Round): number | null {
  const attemptsByRound = new Map<string, Attempt[]>()
  for (const attempt of history.attempts) {
    const attempts = attemptsByRound.get(attempt.roundId)
    if (attempts) attempts.push(attempt)
    else attemptsByRound.set(attempt.roundId, [attempt])
  }

  const durations: number[] = []
  for (const round of validRounds(history.rounds, history.attempts)) {
    if (round.id === current.id || round.status !== 'completed' || round.mode === 'review' ||
      round.operation !== current.operation || round.config.version !== current.config.version ||
      round.config.roundSize !== current.config.roundSize) continue

    const attempts = attemptsByRound.get(round.id)!
    if (attempts.length !== round.config.roundSize ||
      new Set(attempts.map(attempt => attempt.presentationId)).size !== round.config.roundSize) continue

    const times = attempts.map(attempt => attempt.activity.elapsedMs)
    if (!times.every(time => Number.isFinite(time) && time >= 0)) continue
    const duration = times.reduce((total, time) => total + time, 0)
    if (!Number.isFinite(duration) || duration <= 0) continue
    durations.push(duration)
    if (durations.length === referenceRoundCount) break
  }

  return durations.length ? Math.min(...durations) : null
}

export function countdownSeconds(targetMs: number, elapsedMs: number): number {
  return Math.max(0, Math.ceil((targetMs - elapsedMs) / 1000))
}

export function formatCountdown(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function formatRoundDuration(elapsedMs: number): string {
  const hundredths = Math.round(elapsedMs / 10)
  const seconds = Math.floor(hundredths / 100)
  return `${formatCountdown(seconds)}.${String(hundredths % 100).padStart(2, '0')}`
}
