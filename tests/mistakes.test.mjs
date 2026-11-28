import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyAnswer, enterAnswerDigit, deleteAnswerDigit, answerForEvent, answerForSubmission } from '../src/domain/answerDigits.ts'
import { makeQuestion } from '../src/domain/math.ts'
import { mistakeEntries, mistakeKey, reviewQuestion } from '../src/domain/mistakes.ts'
import { isIndependent, recentHistory } from '../src/domain/stats.ts'
import { roundRecordTarget } from '../src/domain/roundSpeed.ts'
import { config } from '../src/domain/config.ts'

function attempt(id, question, correct, raw, roundId = 'main') {
  return {
    id: String(id), presentationId: String(id), roundId, question, correct, raw,
    firstConfirmation: true, activity: { confirmedAt: id, elapsedMs: 1000 },
  }
}

const historyWithAttempts = attempts => ({ rounds: [], presentations: [], attempts })

test('answers require a manual position and can fill either order', () => {
  const blank = emptyAnswer()
  assert.equal(blank.selected, null)
  assert.equal(enterAnswerDigit(blank, '7', false), blank)
  assert.equal(deleteAnswerDigit(blank), blank)
  assert.equal(answerForSubmission(blank), null)

  const unitsFirst = enterAnswerDigit({ ...blank, selected: 'units' }, '7', false)
  assert.equal(unitsFirst.selected, 'tens')
  assert.equal(answerForSubmission(unitsFirst), '7')
  assert.equal(answerForSubmission(enterAnswerDigit(unitsFirst, '4', false)), '47')

  const tensFirst = enterAnswerDigit({ ...emptyAnswer(), selected: 'tens' }, '4', false)
  assert.equal(tensFirst.selected, 'units')
  assert.equal(answerForEvent(tensFirst), '4_')
  assert.equal(answerForSubmission(tensFirst), null)
  assert.equal(answerForSubmission(enterAnswerDigit(tensFirst, '0', false)), '40')
})

test('targeted deletion and the single steps answer respect the selected slot', () => {
  const first = enterAnswerDigit({ ...emptyAnswer(), selected: 'tens' }, '3', false)
  const second = enterAnswerDigit(first, '8', false)
  assert.equal(answerForSubmission(second), '38')
  assert.equal(answerForSubmission(deleteAnswerDigit(second)), null)
  assert.equal(answerForSubmission(deleteAnswerDigit({ ...second, selected: 'tens' })), '8')
  const blank = emptyAnswer()
  assert.equal(enterAnswerDigit(blank, '0', true), blank)
  const step = enterAnswerDigit({ ...blank, selected: 'tens' }, '0', true)
  assert.equal(step.selected, 'tens')
  assert.equal(answerForSubmission(step, true), '0')
  assert.equal(answerForEvent(step, true), '0')
  assert.equal(answerForSubmission(deleteAnswerDigit(step), true), null)
})

test('wrong attempts enter the book, failures reset the streak, and three review successes remove an entry', () => {
  const question = makeQuestion('add', 27, 48)
  const swapped = makeQuestion('add', 48, 27)
  const initial = attempt(1, question, false, '74')
  const [entry] = mistakeEntries(historyWithAttempts([initial]))
  assert.equal(entry.wrongCount, 1)
  const review = reviewQuestion(entry)
  assert.equal(review.previousAttemptId, initial.id)
  assert.equal(mistakeKey(swapped), entry.key)
  const events = [
    initial, attempt(2, review, true, '75'), attempt(3, swapped, true, '75'),
    attempt(4, review, false, '73'), attempt(5, review, true, '75'), attempt(6, review, true, '75'),
  ]
  const [beforeThird] = mistakeEntries(historyWithAttempts([...events].reverse()))
  assert.equal(beforeThird.streak, 2)
  assert.equal(beforeThird.wrongCount, 2)
  assert.equal(beforeThird.lastWrong.raw, '73')
  events.push(attempt(7, review, true, '75'))
  assert.deepEqual(mistakeEntries(historyWithAttempts(events)), [])
  events.push(attempt(8, swapped, false, '72'))
  const [reopened] = mistakeEntries(historyWithAttempts(events))
  assert.equal(reopened.streak, 0)
  assert.equal(reopened.wrongCount, 3)
})

test('step prompts have their own identities and review never enters normal samples or records', () => {
  const a = { ...makeQuestion('add', 24, 38), kind: 'step', target: 'TENS_ADD:2:3:1' }
  const b = { ...makeQuestion('add', 25, 37), kind: 'step', target: a.target }
  assert.notEqual(mistakeKey(a), mistakeKey(b))

  const normal = { id: 'main', sequence: 1, startedAt: 1, operation: 'mixed', config, status: 'completed' }
  const special = { ...normal, id: 'review', sequence: 2, startedAt: 2, mode: 'review' }
  const normalQuestion = makeQuestion('add', 5, 7)
  const review = { ...normalQuestion, purpose: 'review' }
  const data = {
    rounds: [normal, special], presentations: [],
    attempts: [attempt(1, normalQuestion, true, '12'),
      ...Array.from({ length: 12 }, (_, i) => attempt(i + 2, review, true, '12', 'review'))],
  }
  assert.equal(isIndependent(data.attempts[1]), false)
  assert.deepEqual(recentHistory(data.rounds, data.attempts).rounds.map(round => round.id), ['main'])
  assert.equal(roundRecordTarget(data, { ...normal, id: 'next' }), null)
})
