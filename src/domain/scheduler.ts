import { heatmapRows, isFact, isTrainingQuestion, makeQuestion } from './math.ts'
import { isIndependent } from './stats.ts'
import type { Attempt, Operation, Presentation, Question, Round } from './types.ts'

interface SchedulingHistory {
  coverage: Attempt[]
  recent: Attempt[]
}

interface OperationPlan {
  operation: Operation
  opportunities: number
  coverageSlots: number
  factSlots: number
  regroupSlots: number
}

function planOperation(round: Round, position: number): OperationPlan {
  const { roundSize, coverageSlots, factSlots } = round.config
  const requiredCoverage = Math.max(coverageSlots, Math.ceil(roundSize / 2))
  const targetRegroup = round.config.regroupSlots ?? Math.round(roundSize * 2 / 3)
  const regroupSlots = Math.min(roundSize, Math.max(factSlots, targetRegroup))
  if (round.operation !== 'mixed') {
    return { operation: round.operation, opportunities: roundSize, coverageSlots: requiredCoverage, factSlots, regroupSlots }
  }
  const firstTurn = position % 2 === 0
  const additionStarts = round.sequence % 2 === 1
  const quota = (total: number) => firstTurn ? Math.ceil(total / 2) : Math.floor(total / 2)
  return {
    operation: firstTurn === additionStarts ? 'add' : 'sub',
    opportunities: quota(roundSize), coverageSlots: quota(requiredCoverage),
    factSlots: quota(factSlots), regroupSlots: quota(regroupSlots),
  }
}

function questionPool(operation: Operation) {
  const fact = heatmapRows(operation).flatMap((row, left) => row.flatMap((key, right) =>
    key === null ? [] : [makeQuestion(operation, left, right)])).filter(isTrainingQuestion)
  const whole: Question[] = []
  for (let left = 0; left <= 99; left++) {
    const rightLimit = operation === 'add' ? Math.min(left, 99 - left) : left
    for (let right = 0; right <= rightLimit; right++) {
      if (isFact(operation, left, right)) continue
      const question = makeQuestion(operation, left, right)
      if (isTrainingQuestion(question)) whole.push(question)
    }
  }
  return { fact, whole }
}

const pools = { add: questionPool('add'), sub: questionPool('sub') }

function coverageQuestion(
  operation: Operation, kind: 'fact' | 'whole', regroup: boolean,
  shown: Presentation[], history: Attempt[], random: () => number,
): Question {
  const used = new Set(shown.map(item => item.question.target))
  const distribution = new Map<string, { count: number; last: number; errors: number }>()
  for (const attempt of history) {
    if (attempt.question.operation !== operation || attempt.question.kind !== kind || !isIndependent(attempt)) continue
    const key = attempt.question.target
    const previous = distribution.get(key) ?? { count: 0, last: 0, errors: 0 }
    previous.count++
    previous.last = Math.max(previous.last, attempt.activity.confirmedAt ?? 0)
    if (!attempt.correct) previous.errors++
    distribution.set(key, previous)
  }
  const pool = pools[operation][kind].filter(question => question.structure.regroup === regroup)
  const available = pool.filter(question => !used.has(question.target))
  const ranked = (available.length ? available : pool).map(question => ({
    question, record: distribution.get(question.target), tie: random(),
  }))
  ranked.sort((a, b) => (a.record?.count ?? 0) - (b.record?.count ?? 0) ||
    (a.record?.last ?? 0) - (b.record?.last ?? 0) ||
    (b.record?.errors ?? 0) - (a.record?.errors ?? 0) || a.tie - b.tie)
  const { left, right } = ranked[0].question
  return operation === 'add' && random() < 0.5
    ? makeQuestion('add', right, left)
    : makeQuestion(operation, left, right)
}

function isRegroupExercise(question: Question): boolean {
  return question.kind !== 'step' && question.structure.regroup
}

function errorTopic(attempt: Attempt): string {
  const { question, parsed } = attempt
  if (question.kind === 'fact') return question.target
  if (question.structure.regroup && Math.abs(parsed - question.answer) === 10) {
    return `${question.operation}:regroup:delta:${parsed - question.answer}`
  }
  return `${question.operation}:whole:${question.structure.unitsFact}`
}

function linkQuestion(question: Question, source: Attempt, topic: string): Question {
  return { ...question, previousPresentationId: source.presentationId, previousAttemptId: source.id, diagnosisTopic: topic }
}

function diagnosticQuestion(
  round: Round, operation: Operation, lastOfOperation: Presentation | undefined,
  shown: Presentation[], current: Attempt[], history: Attempt[],
): Question | null {
  const topics = new Set(shown.flatMap(item => item.question.diagnosisTopic ?? []))
  const previous = current.find(attempt => attempt.presentationId === lastOfOperation?.id)
  if (previous?.question.purpose === 'diagnostic' && previous.question.kind === 'fact') {
    const source = current.find(item => item.id === previous.question.previousAttemptId)
    if (source?.question.kind === 'whole' && source.question.structure.regroup &&
        Math.abs(source.parsed - source.question.answer) === 10) {
      const { question } = source
      const step: Question = {
        ...linkQuestion(question, previous, previous.question.diagnosisTopic!),
        purpose: 'diagnostic', kind: 'step', target: question.structure.tens.key,
        answer: question.structure.tens.result, relatedFacts: [],
        exposure: { ...question.exposure, hint: true, intermediate: question.structure.unitsResult },
      }
      if (isTrainingQuestion(step)) return step
    }
  }
  if (topics.size >= round.config.maxDiagnosisTopics) return null
  const wrong = (attempt: Attempt) => attempt.question.operation === operation &&
    !attempt.correct && attempt.question.purpose === 'coverage' && isIndependent(attempt)
  const observed = history.filter(wrong)
  for (const source of [...current].reverse()) {
    if (!wrong(source)) continue
    const topic = errorTopic(source)
    if (topics.has(topic) || !observed.some(attempt => attempt.id !== source.id && errorTopic(attempt) === topic)) continue
    const [, a, b] = source.question.structure.unitsFact.split(':')
    const samePresentation = source.question.kind === 'fact'
    const question = makeQuestion(operation, Number(a), Number(b), samePresentation ? 'related' : 'diagnostic')
    if (!isTrainingQuestion(question)) continue
    return linkQuestion({
      ...question, exposure: { ...question.exposure, immediateRetest: samePresentation },
    }, source, topic)
  }
  return null
}

export function nextQuestion(
  round: Round, shown: Presentation[], current: Attempt[], history: SchedulingHistory, random = Math.random,
): Question | null {
  if (shown.length >= round.config.roundSize) return null
  const plan = planOperation(round, shown.length)
  const shownForOperation = shown.filter(item => item.question.operation === plan.operation)
  const cover = shown.filter(item => item.question.purpose === 'coverage').length
  const covered = shownForOperation.filter(item => item.question.purpose === 'coverage')
  const coveredFacts = covered.filter(item => item.question.kind === 'fact').length
  const remainingFacts = Math.max(0, plan.factSlots - coveredFacts)
  const otherForOperation = shownForOperation.length - covered.length
  const regroupSoFar = shownForOperation.filter(item => isRegroupExercise(item.question)).length
  const remainingRegroup = plan.regroupSlots - regroupSoFar
  const remainingPlain = plan.opportunities - shownForOperation.length - remainingRegroup
  const canUseRegroup = remainingRegroup > remainingFacts
  if (cover > shown.length - cover && cover >= Math.min(4, round.config.coverageSlots) &&
      otherForOperation < plan.opportunities - plan.coverageSlots) {
    const diagnosis = diagnosticQuestion(
      round, plan.operation, shownForOperation.at(-1), shown, current, [...history.recent, ...current],
    )
    if (diagnosis && (isRegroupExercise(diagnosis) ? canUseRegroup : remainingPlain > 0)) return diagnosis
  }

  const factQuota = Math.ceil((covered.length + 1) * plan.factSlots / plan.coverageSlots)
  const mustUseFact = remainingPlain === 0 && !canUseRegroup
  const useFact = remainingFacts > 0 && (coveredFacts < factQuota || mustUseFact)
  const wholeCount = covered.length - coveredFacts
  const preferRegroup = (wholeCount + round.sequence + 1) % 2 === 0
  const regroup = useFact || remainingPlain === 0 || (canUseRegroup && preferRegroup)
  return coverageQuestion(plan.operation, useFact ? 'fact' : 'whole', regroup, shownForOperation,
    [...history.coverage, ...current], random)
}
