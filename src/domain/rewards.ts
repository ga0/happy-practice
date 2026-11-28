import { isIndependent, isSpeedSample, percentile, recentHistory, validRounds } from './stats.ts'
import type { Attempt, Config, Device, InputMode, Question, Round } from './types.ts'

export function speedGroup(question: Question, device: Device, mode: InputMode): string | null {
  if (question.kind === 'step') return null
  return [question.operation, question.kind, Number(question.structure.regroup), String(question.answer).length, device, mode].join(':')
}

export function canChallenge(question: Question): boolean {
  const { exposure } = question
  return question.purpose === 'coverage' && question.kind !== 'step' &&
    !exposure.hint && exposure.intermediate === null && !exposure.answerShown &&
    !exposure.correction && !exposure.immediateRetest
}

export function buildThresholds(rounds: Round[], attempts: Attempt[], settings: Config): Record<string, number> {
  const samples = new Map<string, number[]>()
  const { attempts: recent } = recentHistory(rounds, attempts, settings.historyRounds)
  for (const attempt of recent) {
    if (attempt.speedGroup === null || !canChallenge(attempt.question) || !isSpeedSample(attempt)) continue
    const durations = samples.get(attempt.speedGroup)
    if (durations) durations.push(attempt.activity.elapsedMs)
    else samples.set(attempt.speedGroup, [attempt.activity.elapsedMs])
  }
  const previous = validRounds(rounds, attempts)
  const thresholds: Record<string, number> = {}
  for (const [group, durations] of samples) {
    if (durations.length < settings.minSpeedSamples) continue
    const raw = percentile(durations, settings.speedPercentile)!
    const old = previous.find(round => round.thresholds[group] !== undefined)?.thresholds[group]
    thresholds[group] = old === undefined ? raw
      : Math.min(old * (1 + settings.maxThresholdChange), Math.max(raw, old * (1 - settings.maxThresholdChange)))
  }
  return thresholds
}

export function earnsSpeedReward(attempt: Attempt): boolean {
  const threshold = attempt.speedThresholdMs
  return threshold !== null && canChallenge(attempt.question) && isSpeedSample(attempt) &&
    attempt.activity.elapsedMs <= threshold
}

export function nextStreak(current: number, attempt: Attempt): number {
  if (attempt.question.purpose !== 'coverage' || !isIndependent(attempt)) return current
  return attempt.correct ? current + 1 : 0
}

export function roundSummary(attempts: Attempt[]) {
  let streak = 0
  let longest = 0
  for (const attempt of attempts) {
    streak = nextStreak(streak, attempt)
    longest = Math.max(longest, streak)
  }
  return { streak, longest, correct: attempts.filter(attempt => attempt.correct && isIndependent(attempt)).length }
}
