import assert from 'node:assert/strict'
import test from 'node:test'
import { createAttempt, emptyActivity } from '../src/domain/attempts.ts'
import { config } from '../src/domain/config.ts'
import { BackupError, parseHistoryBackup, planHistoryImport } from '../src/domain/historyBackup.ts'
import { makeQuestion } from '../src/domain/math.ts'
import { mistakeEntries, reviewQuestion } from '../src/domain/mistakes.ts'
import { roundRecords } from '../src/domain/roundHistory.ts'
import { roundRecordTarget } from '../src/domain/roundSpeed.ts'
import { factSummaries, recentHistory } from '../src/domain/stats.ts'

const empty = () => ({ rounds: [], presentations: [], attempts: [] })
const serialize = history => JSON.stringify({ schemaVersion: 1, exportedAt: '2026-11-28T02:00:00.000Z', config, ...history })
const round = (id, sequence, extra = {}) => ({
  id, sequence, operation: 'mixed', startedAt: 1000 * sequence, endedAt: 9000,
  status: 'completed', device: 'touchscreen', thresholds: {}, config, ...extra,
})

function addAnswer(history, current, ordinal, question, response, at) {
  const activity = { ...emptyActivity(), shownAt: at - 500, confirmedAt: at, elapsedMs: 500, inputMode: 'touch' }
  const presentation = {
    id: `${current.id}-${ordinal}`, roundId: current.id, ordinal, question, activity, status: 'answered', endedAt: at,
  }
  history.presentations.push(presentation)
  history.attempts.push(createAttempt(current, presentation, response, activity))
}

function withPlan(existing, plan) {
  const start = Math.max(0, ...existing.rounds.map(item => item.sequence))
  const roundMap = new Map(existing.rounds.map(item => [item.id, item]))
  const itemMap = new Map(existing.presentations.map(item => [item.id, item]))
  for (const item of plan.updatedRounds) roundMap.set(item.id, item)
  plan.newRounds.forEach((item, index) => roundMap.set(item.id, { ...item, sequence: start + index + 1 }))
  for (const item of plan.presentations) itemMap.set(item.id, item)
  return { rounds: [...roundMap.values()], presentations: [...itemMap.values()], attempts: [...existing.attempts, ...plan.attempts] }
}

test('an exported backup restores mistakes, review streaks, statistics and the countdown reference', () => {
  const history = empty()
  const legacySettings = { ...config, version: 1 }
  delete legacySettings.regroupSlots
  const legacy = round('legacy', 1, { config: legacySettings, operation: 'add' })
  const normal = round('practice', 2)
  const review = round('review', 3, { status: 'ended', mode: 'review' })
  history.rounds.push(legacy, normal, review)
  const question = makeQuestion('add', 5, 7)
  addAnswer(history, legacy, 1, question, '12', 2400)
  addAnswer(history, legacy, 2, makeQuestion('add', 45, 27), '72', 2800)
  for (let i = 1; i <= 12; i++) addAnswer(history, normal, i, question, i === 1 ? '11' : '12', 2500 + i * 500)
  const replay = reviewQuestion(mistakeEntries(history)[0])
  addAnswer(history, review, 1, replay, '12', 9000)
  addAnswer(history, review, 2, replay, '12', 9500)

  const restored = withPlan(empty(), planHistoryImport(empty(), parseHistoryBackup(serialize(history))))
  assert.deepEqual(mistakeEntries(restored).map(item => [item.question.target, item.streak]), [[question.target, 2]])
  assert.deepEqual(roundRecords(restored).map(item => [item.round.id, item.correct, item.wrong]), [
    ['review', 2, 0], ['practice', 11, 1], ['legacy', 2, 0],
  ])
  const recent = recentHistory(restored.rounds, restored.attempts)
  assert.equal(recent.attempts.length, 14)
  const combined = factSummaries(recent.attempts).get(question.target)
  assert.deepEqual([combined.correct, combined.amount, combined.speedAmount], [13, 14, 12])
  assert.equal(roundRecordTarget(restored, round('next', 4)), 6000)
})

test('merge preserves unrelated rounds with the same sequence and re-imports nothing', () => {
  const source = empty()
  const target = empty()
  const oldRound = round('old-source', 1)
  const newRound = round('existing-online', 1)
  source.rounds.push(oldRound)
  target.rounds.push(newRound)
  addAnswer(source, oldRound, 1, makeQuestion('sub', 15, 8), '17', 2000)
  addAnswer(target, newRound, 1, makeQuestion('add', 6, 7), '13', 2200)
  const backup = parseHistoryBackup(serialize(source))
  const first = planHistoryImport(target, backup)
  assert.deepEqual(first.summary, { rounds: 1, presentations: 1, attempts: 1, updated: 0 })
  const merged = withPlan(target, first)
  assert.deepEqual(merged.rounds.map(item => item.sequence), [1, 2])
  assert.equal(merged.attempts[0].raw, '13')
  assert.deepEqual(planHistoryImport(merged, backup).summary, { rounds: 0, presentations: 0, attempts: 0, updated: 0 })
})

test('a later export completes an interrupted snapshot without duplicating submissions', () => {
  const item = round('partial', 1, { status: 'active', endedAt: null })
  const partial = { ...empty(), rounds: [item] }
  const question = makeQuestion('add', 5, 7)
  addAnswer(partial, item, 1, question, '12', 1800)
  const complete = { ...partial, rounds: [{ ...item, status: 'completed', endedAt: 2300 }] }
  complete.presentations = [...partial.presentations]
  complete.attempts = [...partial.attempts]
  addAnswer(complete, item, 2, question, '12', 2300)
  partial.presentations.push({ ...complete.presentations[1], status: 'pending', activity: emptyActivity(), endedAt: null })

  const restored = withPlan(empty(), planHistoryImport(empty(), parseHistoryBackup(serialize(partial))))
  assert.equal(restored.rounds[0].status, 'interrupted')
  assert.equal(restored.presentations[1].status, 'interrupted')
  const improved = planHistoryImport(restored, parseHistoryBackup(serialize(complete)))
  assert.deepEqual(improved.summary, { rounds: 0, presentations: 0, attempts: 1, updated: 2 })
  const finished = withPlan(restored, improved)
  assert.equal(finished.rounds[0].status, 'completed')
  assert.equal(finished.attempts.length, 2)
  assert.equal(planHistoryImport(finished, parseHistoryBackup(serialize(partial))).summary.updated, 0)
})

test('invalid and conflicting backups are rejected before constructing a write plan', () => {
  assert.throws(() => parseHistoryBackup('{'), BackupError)
  const history = { ...empty(), rounds: [round('old', 1)] }
  addAnswer(history, history.rounds[0], 1, makeQuestion('add', 5, 7), '12', 1800)
  assert.throws(() => parseHistoryBackup(serialize({ ...history, presentations: [] })), BackupError)
  assert.throws(() => parseHistoryBackup(serialize({ ...history, attempts: [...history.attempts, history.attempts[0]] })), BackupError)
  const conflict = { ...history, attempts: [{ ...history.attempts[0], raw: '11', parsed: 11, correct: false }] }
  assert.throws(() => planHistoryImport(history, parseHistoryBackup(serialize(conflict))), /编号冲突/)
  assert.equal(history.attempts[0].raw, '12')
})
