import test from 'node:test'
import assert from 'node:assert/strict'
import { config } from '../src/domain/config.ts'
import { countdownSeconds, formatCountdown, formatRoundDuration, roundRecordTarget } from '../src/domain/roundSpeed.ts'

function makeRound(sequence, overrides = {}) {
  return {
    id: `round-${sequence}`, sequence, operation: 'mixed', startedAt: 1000 * sequence,
    endedAt: 1000 * sequence + 120_000, status: 'completed', config, thresholds: {}, device: 'touchscreen',
    ...overrides,
  }
}

function submissions(round, elapsedMs, count = round.config.roundSize) {
  return Array.from({ length: count }, (_, index) => ({
    roundId: round.id,
    presentationId: `${round.id}-${index}`,
    correct: false,
    activity: { elapsedMs },
  }))
}

test('the round record uses active time from the five most recent comparable full rounds', () => {
  const rounds = Array.from({ length: 6 }, (_, index) => makeRound(index + 1))
  const attempts = rounds.flatMap((round, index) => submissions(round, 25 + index * 25))
  const incomplete = makeRound(7)
  const ended = makeRound(8, { status: 'ended' })
  const differentConfig = makeRound(9, { config: { ...config, version: config.version - 1 } })
  const differentOperation = makeRound(10, { operation: 'add' })
  const differentLength = makeRound(11, { config: { ...config, roundSize: 6 } })
  const current = makeRound(12)
  const history = {
    rounds: [...rounds.reverse(), incomplete, ended, differentConfig, differentOperation, differentLength, current],
    presentations: [],
    attempts: [...attempts, ...submissions(incomplete, 1, 11), ...submissions(ended, 1),
      ...submissions(differentConfig, 1), ...submissions(differentOperation, 1), ...submissions(differentLength, 1),
      ...submissions(current, 1)],
  }
  assert.equal(roundRecordTarget(history, current), 600)
})

test('duplicate responses and invalid durations do not set a record', () => {
  const repeated = makeRound(1)
  const invalidTime = makeRound(2)
  const duplicates = submissions(repeated, 1)
  duplicates[11].presentationId = duplicates[10].presentationId
  const history = {
    rounds: [repeated, invalidTime], presentations: [],
    attempts: [...duplicates, ...submissions(invalidTime, Number.NaN)],
  }
  assert.equal(roundRecordTarget(history, makeRound(3)), null)
})

test('countdown stays above zero until the target has elapsed and never goes negative', () => {
  assert.equal(formatCountdown(countdownSeconds(61_100, 0)), '1:02')
  assert.equal(formatCountdown(countdownSeconds(61_100, 61_099)), '0:01')
  assert.equal(formatCountdown(countdownSeconds(61_100, 61_100)), '0:00')
  assert.equal(formatCountdown(countdownSeconds(61_100, 70_000)), '0:00')
  assert.equal(formatRoundDuration(61_127), '1:01.13')
})
