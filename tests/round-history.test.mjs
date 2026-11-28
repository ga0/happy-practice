import test from 'node:test'
import assert from 'node:assert/strict'
import { roundRecords } from '../src/domain/roundHistory.ts'

test('round records count saved grades and track skips separately', () => {
  const completed = { id: 'completed', sequence: 1, status: 'completed', startedAt: 1_000 }
  const ended = { id: 'ended', sequence: 2, status: 'ended', startedAt: 2_000 }
  const interrupted = { id: 'interrupted', sequence: 3, status: 'interrupted', startedAt: 2_000 }
  const unsubmitted = { id: 'unsubmitted', sequence: 4, status: 'ended', startedAt: 3_000 }

  const records = roundRecords({
    rounds: [completed, ended, interrupted, unsubmitted],
    attempts: [
      { roundId: completed.id, correct: true },
      { roundId: completed.id, correct: false, question: { kind: 'step' } },
      { roundId: ended.id, correct: false },
      { roundId: interrupted.id, correct: true },
    ],
    presentations: [
      { roundId: completed.id, status: 'skipped' },
      { roundId: ended.id, status: 'ended' },
      { roundId: unsubmitted.id, status: 'skipped' },
    ],
  })

  assert.deepEqual(records, [
    { round: interrupted, correct: 1, wrong: 0, skipped: 0 },
    { round: ended, correct: 0, wrong: 1, skipped: 0 },
    { round: completed, correct: 1, wrong: 1, skipped: 1 },
  ])
})

test('round records retain rounds beyond the recent heatmap window', () => {
  const rounds = Array.from({ length: 25 }, (_, index) => ({
    id: `round-${index}`, sequence: index + 1, startedAt: index * 1_000, status: 'completed',
  }))
  const attempts = rounds.map(round => ({ roundId: round.id, correct: true }))
  const records = roundRecords({ rounds, attempts, presentations: [] })

  assert.equal(records.length, 25)
  assert.equal(records[0].round.id, 'round-24')
  assert.equal(records.at(-1).round.id, 'round-0')
  assert.deepEqual(roundRecords({ rounds: [], attempts: [], presentations: [] }), [])
})
