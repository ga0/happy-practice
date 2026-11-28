import test from 'node:test'
import assert from 'node:assert/strict'
import { createAttempt, emptyActivity } from '../src/domain/attempts.ts'
import { config } from '../src/domain/config.ts'
import { factKey, heatmapRows, isTrainingQuestion, makeQuestion, parseAnswer, split } from '../src/domain/math.ts'
import { buildThresholds, earnsSpeedReward, nextStreak, speedGroup } from '../src/domain/rewards.ts'
import { nextQuestion } from '../src/domain/scheduler.ts'
import { countAnswers, factSummaries, isIndependent, isSpeedSample, percentile, recentHistory, regroupSummary, summarize } from '../src/domain/stats.ts'

function makeRound(sequence = 1, extra = {}) {
  return {
    id: `round-${sequence}`, sequence, operation: 'add', startedAt: 1000 * sequence, endedAt: null,
    status: 'active', config, thresholds: {}, device: 'touchscreen', ...extra,
  }
}

function presentation(round, question, ordinal = 1) {
  return {
    id: `${round.id}-q${ordinal}`, roundId: round.id, ordinal, question,
    activity: emptyActivity(), status: 'pending', endedAt: null,
  }
}

function attempt(round, shown, raw, extra = {}) {
  const activity = { ...emptyActivity(), shownAt: 100, firstInputAt: 200, confirmedAt: 4100, elapsedMs: 4000, inputMode: 'touch', ...extra }
  return createAttempt(round, shown, String(raw), activity)
}

test('normal math, carry, borrow and zero use the mathematical structure', () => {
  const cases = [
    ['add', 17, 5, 22, true], ['add', 45, 27, 72, true], ['add', 28, 32, 60, true],
    ['sub', 47, 25, 22, false], ['sub', 42, 17, 25, true], ['sub', 45, 27, 18, true],
    ['sub', 40, 7, 33, true], ['add', 0, 0, 0, false], ['sub', 37, 37, 0, false],
  ]
  for (const [operation, left, right, answer, regroup] of cases) {
    const question = makeQuestion(operation, left, right)
    assert.equal(question.answer, answer)
    assert.equal(question.structure.regroup, regroup)
    assert.equal(10 * question.structure.tens.result + question.structure.retainedUnits, answer)
  }
  assert.deepEqual(split('sub', 45, 27).tens, { key: 'TENS_SUB:4:2:1', left: 4, right: 2, transfer: 1, result: 1 })
  assert.equal(split('sub', 45, 27).unitsFact, 'SUB_FACT:15:7')
  assert.equal(parseAnswer('0'), 0)
  assert.equal(parseAnswer(''), null)
})

test('training skips easy single-digit arithmetic and zero operands while allowing numbers that contain zero', () => {
  const cases = [
    ['add', 2, 7, false], ['sub', 9, 2, false], ['add', 13, 0, false], ['add', 0, 13, false], ['sub', 17, 0, false],
    ['add', 20, 7, true], ['sub', 40, 7, true], ['sub', 43, 20, true], ['sub', 37, 37, true],
    ['add', 7, 3, true], ['add', 16, 14, true], ['sub', 17, 7, true], ['sub', 12, 4, true],
    ['add', 23, 4, true], ['sub', 43, 21, true],
  ]
  for (const [operation, left, right, allowed] of cases) {
    assert.equal(isTrainingQuestion(makeQuestion(operation, left, right)), allowed, `${operation} ${left}, ${right}`)
  }
})

test('addition triangle has exactly 55 distinct keys and subtraction keeps its direction', () => {
  const keys = heatmapRows('add').flat().filter(Boolean)
  assert.equal(keys.length, 55)
  assert.equal(new Set(keys).size, 55)
  assert.equal(factKey('add', 5, 7), factKey('add', 7, 5))
  const subtraction = heatmapRows('sub')
  assert.equal(subtraction[15][7], 'SUB_FACT:15:7')
  assert.equal(subtraction[18][9], 'SUB_FACT:18:9')
  assert.equal(subtraction[7][9], null)
  assert.equal(subtraction[10][0], null)
})

test('addition and subtraction heatmap accuracy combines direct and whole answers', () => {
  const round = makeRound(1, { operation: 'mixed' })
  const cases = [
    { operation: 'add', whole: [45, 27], fact: [7, 5], wrongAnswer: 62 },
    { operation: 'sub', whole: [25, 17], fact: [15, 7], wrongAnswer: 9 },
  ]
  for (const { operation, whole, fact, wrongAnswer } of cases) {
    const wholeQuestion = makeQuestion(operation, ...whole)
    const factQuestion = makeQuestion(operation, ...fact, 'diagnostic')
    const wrong = attempt(round, presentation(round, wholeQuestion), wrongAnswer)
    const correctFact = attempt(round, presentation(round, factQuestion, 2), factQuestion.answer)
    const correctWhole = attempt(round, presentation(round, wholeQuestion, 3), wholeQuestion.answer, { elapsedMs: 9000 })
    const key = factQuestion.target
    assert.equal(factSummaries([wrong]).get(key).accuracy, 0)
    const facts = factSummaries([wrong, correctFact, correctWhole]).get(key)
    assert.deepEqual(countAnswers([wrong, correctFact, correctWhole]), { amount: 3, correct: 2, wrong: 1, accuracy: 2 / 3 })
    assert.deepEqual([facts.correct, facts.amount, facts.accuracy], [2, 3, 2 / 3])
    assert.deepEqual([facts.diagnosis, facts.speedAmount, facts.medianMs], [1, 1, 4000])
    assert.equal(regroupSummary([wrong, correctFact, correctWhole], operation).accuracy, 0.5)
  }
})

test('whole answers count once per linked cell', () => {
  const round = makeRound()
  const sameFacts = makeQuestion('add', 22, 33)
  const distinctFacts = makeQuestion('add', 24, 35)
  const sharedKey = factKey('add', 2, 3)
  const unitsKey = factKey('add', 4, 5)
  const repeatedKey = { ...sameFacts, relatedFacts: [sharedKey, sharedKey] }
  const wrong = attempt(round, presentation(round, repeatedKey), 56)
  const correct = attempt(round, presentation(round, distinctFacts, 2), 59)
  const groups = factSummaries([wrong, correct])
  assert.deepEqual(sameFacts.relatedFacts, [sharedKey])
  assert.deepEqual([...groups.keys()], [sharedKey, unitsKey])
  assert.deepEqual([groups.get(sharedKey).amount, groups.get(sharedKey).accuracy], [2, 0.5])
  assert.deepEqual([groups.get(unitsKey).amount, groups.get(unitsKey).accuracy, groups.get(unitsKey).medianMs], [1, 1, null])
})

test('all-wrong rounds respect cover quota and cap even with diagnostics', () => {
  for (const operation of ['add', 'sub']) {
    const round = makeRound(1, { operation })
    const shown = []
    const attempts = []
    while (true) {
      const question = nextQuestion(round, shown, attempts, { coverage: [], recent: [] }, () => 0.35)
      if (!question) break
      const next = presentation(round, question, shown.length + 1)
      shown.push(next)
      const wrongAnswer = question.structure.regroup ? question.answer + 10 : question.answer + 1
      attempts.push(attempt(round, next, wrongAnswer))
      assert.ok(shown.filter(item => item.question.purpose === 'coverage').length >= shown.length / 2)
      assert.ok(question.left <= 99 && question.right <= 99 && question.answer >= 0 && question.answer <= 99)
      assert.ok(isTrainingQuestion(question))
    }
    assert.equal(shown.length, 12)
    assert.equal(shown.filter(({ question }) => question.kind !== 'step' && question.structure.regroup).length, 8)
    const covering = shown.filter(item => item.question.purpose === 'coverage')
    assert.ok(covering.length >= 8 && covering.length < 12)
    assert.ok(covering.filter(item => item.question.kind === 'fact').length >= 4)
    assert.ok(covering.filter(item => item.question.kind === 'whole').length >= 4)
  }
})

test('mixed rounds alternate equally and preserve coverage, including when both operations need follow-ups', () => {
  const older = makeRound()
  const olderAttempts = [
    attempt(older, presentation(older, makeQuestion('add', 36, 17), 1), 63),
    attempt(older, presentation(older, makeQuestion('sub', 45, 27), 2), 28),
  ]
  const history = { coverage: olderAttempts, recent: olderAttempts }
  for (const sequence of [2, 3]) {
    const round = makeRound(sequence, { operation: 'mixed' })
    const allWrong = sequence === 2
    const shown = []
    const attempts = []
    for (let ordinal = 1; ordinal <= config.roundSize; ordinal++) {
      const question = nextQuestion(round, shown, attempts, history, () => 0.35)
      const expectedOperation = (sequence + ordinal) % 2 === 0 ? 'add' : 'sub'
      assert.equal(question.operation, expectedOperation)
      assert.ok(isTrainingQuestion(question))
      const item = presentation(round, question, ordinal)
      shown.push(item)
      if (question.previousAttemptId) {
        const linked = attempts.find(record => record.id === question.previousAttemptId)
        assert.equal(linked.question.operation, question.operation)
        assert.equal(linked.presentationId, question.previousPresentationId)
        if (question.kind === 'step') assert.equal(linked.presentationId, shown.at(-3).id)
      }
      attempts.push(attempt(round, item, allWrong ? question.answer + 10 : question.answer))
      assert.ok(shown.filter(item => item.question.purpose === 'coverage').length >= ordinal / 2)
    }
    assert.equal(nextQuestion(round, shown, attempts, history), null)
    for (const operation of ['add', 'sub']) {
      const questions = shown.map(item => item.question).filter(question => question.operation === operation)
      assert.equal(questions.length, 6)
      assert.equal(questions.filter(question => question.kind !== 'step' && question.structure.regroup).length, 4)
      const cover = questions.filter(question => question.purpose === 'coverage')
      const facts = cover.filter(question => question.kind === 'fact')
      assert.ok(facts.length >= 2)
      assert.ok(facts.every(question => question.structure.regroup))
      assert.ok(cover.some(question => question.kind === 'whole' && question.structure.regroup))
      assert.ok(cover.some(question => question.kind === 'whole' && !question.structure.regroup))
      assert.ok(cover.length >= 4)
      assert.equal(cover.length < 6, allWrong)
      if (!allWrong) {
        assert.equal(cover.filter(question => question.kind === 'whole' && question.structure.regroup).length, 2)
      }
    }
  }
})

test('a repeated difference of ten can schedule a linked fact and a separate prompted step', () => {
  const round = makeRound(2)
  const older = makeRound(1)
  const olderAttempts = [attempt(older, presentation(older, makeQuestion('add', 36, 17)), 43)]
  const history = { coverage: olderAttempts, recent: olderAttempts }
  const source = attempt(round, presentation(round, makeQuestion('add', 45, 27)), 62)
  const items = [presentation(round, source.question), ...[6, 7, 8].map((n, i) => presentation(round, makeQuestion('add', n, 7), i + 2))]
  const direct = nextQuestion(round, items, [source], history)
  assert.equal(direct.target, 'ADD_FACT:5:7')
  assert.equal(direct.previousAttemptId, source.id)
  const followup = presentation(round, direct, 5)
  items.push(followup)
  const directAttempt = attempt(round, followup, 12)
  const step = nextQuestion(round, items, [source, directAttempt], history)
  assert.equal(step.kind, 'step')
  assert.equal(step.answer, 7)
  assert.equal(step.exposure.intermediate, 12)
  assert.equal(step.previousAttemptId, directAttempt.id)
})

test('follow-ups skip easy arithmetic and zero operands but allow an intermediate result of ten', () => {
  const round = makeRound(2)
  const older = makeRound(1)
  const fillers = [6, 7, 8].map((n, i) => presentation(round, makeQuestion('add', n, 7), i + 2))
  const easySource = presentation(round, makeQuestion('add', 21, 12))
  const repeatedEasyError = attempt(older, presentation(older, makeQuestion('add', 31, 12)), 42)
  const fromEasy = nextQuestion(round, [easySource, ...fillers], [attempt(round, easySource, 32)],
    { coverage: [repeatedEasyError], recent: [repeatedEasyError] })
  assert.equal(fromEasy.purpose, 'coverage')

  const olderCarryError = attempt(older, presentation(older, makeQuestion('add', 36, 17)), 43)
  const history = { coverage: [olderCarryError], recent: [olderCarryError] }
  for (const [left, right, wrong, nextPurpose] of [[29, 11, 30, 'diagnostic'], [18, 5, 13, 'coverage']]) {
    const original = presentation(round, makeQuestion('add', left, right))
    const source = attempt(round, original, wrong)
    const shown = [original, ...fillers]
    const fact = nextQuestion(round, shown, [source], history)
    assert.equal(fact.purpose, 'diagnostic')
    const followup = presentation(round, fact, 5)
    shown.push(followup)
    const next = nextQuestion(round, shown, [source, attempt(round, followup, fact.answer)], history)
    assert.equal(next.purpose, nextPurpose)
    if (nextPurpose === 'diagnostic') assert.equal(next.exposure.intermediate, 10)
    assert.ok(isTrainingQuestion(next))
  }
})

test('changed digits remain events while the accepted confirmation is one parsed answer', () => {
  const round = makeRound()
  const shown = presentation(round, makeQuestion('add', 45, 29))
  const values = ['7', '73', '7', '74', '74']
  const kinds = ['digit', 'digit', 'delete', 'digit', 'confirm']
  const events = values.map((value, index) => ({ kind: kinds[index], value, at: 100 + index, mode: 'touch' }))
  const recorded = attempt(round, shown, '74', { events })
  assert.equal(recorded.raw, '74')
  assert.equal(recorded.parsed, 74)
  assert.equal(recorded.correct, true)
  assert.deepEqual(recorded.activity.events, events)
  assert.equal(attempt(round, shown, ''), null)
})

test('recent history uses twenty submitted rounds and keeps early ended rounds', () => {
  const rounds = Array.from({ length: 22 }, (_, index) => makeRound(index + 1, {
    startedAt: index > 1 ? 2000 : 1000, status: index === 20 ? 'ended' : 'active',
  }))
  const attempts = rounds.slice(0, 21).map(round => attempt(round, presentation(round, makeQuestion('add', 2, 2)), 4))
  const visible = recentHistory(rounds, attempts)
  assert.equal(visible.rounds.length, 20)
  assert.equal(visible.rounds[0].sequence, 21)
  assert.equal(visible.rounds[0].status, 'ended')
  assert.equal(visible.rounds.at(-1).sequence, 2)
  assert.equal(visible.attempts.length, 20)
  assert.equal(attempts.length, 21)
})

test('no facts, zero accuracy and a correctly answered interrupted fact have distinct data', () => {
  const round = makeRound()
  const shown = presentation(round, makeQuestion('add', 0, 0))
  const wrong = attempt(round, shown, 1)
  const paused = attempt(round, shown, 0, { interruptions: [{ reason: 'pause', at: 300, active: true }] })
  assert.equal(summarize([]).accuracy, null)
  assert.equal(summarize([wrong]).accuracy, 0)
  assert.deepEqual([summarize([paused]).accuracy, summarize([paused]).medianMs], [1, null])
  assert.equal(isSpeedSample(paused), false)
  assert.equal(nextStreak(4, paused), 5)
})

test('corrections, related repeats and diagnostic rewards stay excluded as specified', () => {
  const round = makeRound()
  const original = makeQuestion('add', 6, 7)
  const wrong = attempt(round, presentation(round, original), 12)
  const corrected = { ...original, exposure: { ...original.exposure, correction: true, hint: true } }
  const second = attempt(round, presentation(round, corrected, 2), 13)
  const retest = { ...original, purpose: 'related', exposure: { ...original.exposure, immediateRetest: true } }
  const repeat = attempt(round, presentation(round, retest, 3), 13)
  const diagnostic = attempt(round, presentation(round, makeQuestion('add', 6, 7, 'diagnostic'), 4), 13)
  assert.equal(isIndependent(second), false)
  assert.equal(isIndependent(repeat), false)
  assert.equal(isSpeedSample(diagnostic), true)
  assert.equal(earnsSpeedReward(diagnostic), false)
  assert.equal(nextStreak(2, diagnostic), 2)
  assert.equal(summarize([wrong, second, repeat]).accuracy, 0)
})

test('speed rewards interpolate P40, isolate input modes and change thresholds only between rounds', () => {
  assert.equal(percentile([40, 10, 30, 20], .4), 22)
  const question = makeQuestion('add', 5, 4)
  const group = speedGroup(question, 'touchscreen', 'touch')
  const round = makeRound()
  const samples = Array.from({ length: 10 }, (_, index) =>
    attempt(round, presentation(round, question, index + 1), 9, { elapsedMs: 1000 * (index + 1) }))
  assert.deepEqual(buildThresholds([round], samples.slice(0, 9), config), {})
  assert.deepEqual(buildThresholds([round], samples, config), { [group]: 4600 })
  const frozen = makeRound(2, { thresholds: { [group]: 7000 } })
  const shown = presentation(frozen, question)
  assert.equal(attempt(frozen, shown, 9, { elapsedMs: 7000 }).fast, true)
  const slow = attempt(frozen, shown, 9, { elapsedMs: 7010 })
  assert.equal(slow.fast, false)
  assert.equal(slow.speedThresholdMs, 7000)
  assert.equal(nextStreak(2, slow), 3)
  assert.equal(attempt(frozen, shown, 0, { elapsedMs: 10 }).fast, false)
  const keyboard = attempt(frozen, shown, 9, { elapsedMs: 10, inputMode: 'keyboard' })
  assert.equal(keyboard.fast, false)
  assert.notEqual(keyboard.speedGroup, group)
  const newThresholds = buildThresholds([round, frozen], [...samples, keyboard], config)
  assert.equal(newThresholds[group], 6300)
  assert.equal(frozen.thresholds[group], 7000)
})
