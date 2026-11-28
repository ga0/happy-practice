import { config } from './config.ts'
import type { Attempt, Operation, Round } from './types.ts'

export function validRounds(rounds: Round[], attempts: Attempt[]): Round[] {
  const submitted = new Set(attempts.map(attempt => attempt.roundId))
  return rounds.filter(round => submitted.has(round.id))
    .sort((first, second) => second.startedAt - first.startedAt || second.sequence - first.sequence)
}

export function recentHistory(rounds: Round[], attempts: Attempt[], limit = config.historyRounds) {
  const recent = validRounds(rounds, attempts).filter(round => round.mode !== 'review').slice(0, limit)
  const ids = new Set(recent.map(round => round.id))
  return { rounds: recent, attempts: attempts.filter(attempt => ids.has(attempt.roundId)) }
}

export function isIndependent(attempt: Attempt): boolean {
  const { exposure, kind, purpose } = attempt.question
  return attempt.firstConfirmation && kind !== 'step' && purpose !== 'review' &&
    !exposure.hint && exposure.intermediate === null && !exposure.answerShown &&
    !exposure.correction && !exposure.immediateRetest
}

export function isSpeedSample(attempt: Attempt): boolean {
  return isIndependent(attempt) && attempt.correct && attempt.activity.shownAt !== null &&
    attempt.activity.interruptions.length === 0 && attempt.activity.elapsedMs >= 0
}

export function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const position = (sorted.length - 1) * fraction
  const lower = Math.floor(position)
  return sorted[lower] + (position - lower) * (sorted[Math.ceil(position)] - sorted[lower])
}

export function countAnswers(attempts: Attempt[]) {
  const amount = attempts.length
  const correct = attempts.filter(attempt => attempt.correct).length
  return { amount, correct, wrong: amount - correct, accuracy: amount === 0 ? null : correct / amount }
}

function summarizeSamples(samples: Attempt[], speed: Attempt[]) {
  const { amount, correct, accuracy } = countAnswers(samples)
  return {
    amount, correct, accuracy,
    medianMs: percentile(speed.map(attempt => attempt.activity.elapsedMs), 0.5),
    speedAmount: speed.length,
    roundCount: new Set(samples.map(attempt => attempt.roundId)).size,
    coverage: samples.filter(attempt => attempt.question.purpose === 'coverage').length,
    diagnosis: samples.filter(attempt => attempt.question.purpose === 'diagnostic').length,
  }
}

export function summarize(attempts: Attempt[]) {
  const samples = attempts.filter(isIndependent)
  return summarizeSamples(samples, samples.filter(isSpeedSample))
}

export function factSummaries(attempts: Attempt[]) {
  const groups = new Map<string, Attempt[]>()
  for (const attempt of attempts) {
    if (!isIndependent(attempt)) continue
    const { kind, target, relatedFacts } = attempt.question
    const keys = kind === 'fact' ? [target] : new Set(relatedFacts)
    for (const key of keys) {
      const group = groups.get(key)
      if (group) group.push(attempt)
      else groups.set(key, [attempt])
    }
  }
  return new Map([...groups].map(([key, group]) => {
    const speed = group.filter(attempt => attempt.question.kind === 'fact' && isSpeedSample(attempt))
    return [key, summarizeSamples(group, speed)]
  }))
}

export function regroupSummary(attempts: Attempt[], operation: Operation) {
  return summarize(attempts.filter(({ question }) =>
    question.kind === 'whole' && question.operation === operation && question.structure.regroup))
}
