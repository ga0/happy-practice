import { validRounds } from './stats.ts'
import type { History, Round } from './types.ts'

interface RoundCounts {
  correct: number
  wrong: number
  skipped: number
}

interface RoundRecord extends RoundCounts {
  round: Round
}

export function roundRecords(history: History): RoundRecord[] {
  const counts = new Map<string, RoundCounts>()
  for (const attempt of history.attempts) {
    const count = counts.get(attempt.roundId) ?? { correct: 0, wrong: 0, skipped: 0 }
    if (attempt.correct) count.correct++
    else count.wrong++
    counts.set(attempt.roundId, count)
  }

  for (const presentation of history.presentations) {
    const count = counts.get(presentation.roundId)
    if (presentation.status === 'skipped' && count) count.skipped++
  }

  return validRounds(history.rounds, history.attempts).map(round => ({ round, ...counts.get(round.id)! }))
}
