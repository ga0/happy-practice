import type { Operation, Purpose, Question, Structure } from './types.ts'

export const digits = Array.from({ length: 10 }, (_, digit) => digit)
export const symbol = (operation: Operation) => operation === 'add' ? '+' : '−'

export function equationTerms(question: Question): number[] {
  if (question.kind !== 'step') return [question.left, question.right]
  const { left, right, transfer } = question.structure.tens
  return [left, right, transfer]
}

export function factKey(operation: Operation, left: number, right: number): string {
  return operation === 'add'
    ? `ADD_FACT:${Math.min(left, right)}:${Math.max(left, right)}`
    : `SUB_FACT:${left}:${right}`
}

export function split(operation: Operation, left: number, right: number): Structure {
  const a = Math.floor(left / 10)
  const b = Math.floor(right / 10)
  const u = left % 10
  const v = right % 10
  if (operation === 'add') {
    const unitsResult = u + v
    const transfer = Number(unitsResult >= 10)
    return {
      regroup: Boolean(transfer), unitsFact: factKey('add', u, v),
      unitsResult, retainedUnits: unitsResult % 10,
      tens: { key: `TENS_ADD:${a}:${b}:${transfer}`, left: a, right: b, transfer, result: a + b + transfer },
    }
  }
  const transfer = Number(u < v)
  const effectiveUnits = u + 10 * transfer
  return {
    regroup: Boolean(transfer), unitsFact: factKey('sub', effectiveUnits, v),
    unitsResult: effectiveUnits - v, retainedUnits: effectiveUnits - v,
    tens: { key: `TENS_SUB:${a}:${b}:${transfer}`, left: a, right: b, transfer, result: a - b - transfer },
  }
}

export function isFact(operation: Operation, left: number, right: number): boolean {
  return operation === 'add'
    ? left <= 9 && right <= 9
    : right <= 9 && left >= right && left - right <= 9
}

export function makeQuestion(operation: Operation, left: number, right: number, purpose: Purpose = 'coverage'): Question {
  const structure = split(operation, left, right)
  const kind = isFact(operation, left, right) ? 'fact' : 'whole'
  const wholeKey = operation === 'add'
    ? `ADD_WHOLE:${Math.min(left, right)}:${Math.max(left, right)}`
    : `SUB_WHOLE:${left}:${right}`
  const relatedFacts = new Set<string>()
  if (kind === 'whole') {
    relatedFacts.add(structure.unitsFact)
    if (!structure.regroup) relatedFacts.add(factKey(operation, structure.tens.left, structure.tens.right))
  }
  return {
    operation, left, right, answer: operation === 'add' ? left + right : left - right,
    kind, purpose, target: kind === 'fact' ? factKey(operation, left, right) : wholeKey,
    structure, relatedFacts: [...relatedFacts],
    exposure: { hint: false, intermediate: null, answerShown: false, correction: false, immediateRetest: false },
    previousPresentationId: null, previousAttemptId: null, diagnosisTopic: null,
  }
}

export function isTrainingQuestion({ left, right, answer, kind, structure }: Question): boolean {
  if (left === 0 || right === 0) return false
  if (kind !== 'step') return left >= 10 || right >= 10 || answer >= 10

  const { left: tensLeft, right: tensRight, transfer } = structure.tens
  return tensLeft !== 0 && tensRight !== 0 && transfer !== 0
}

export function parseAnswer(raw: string): number | null {
  if (!/^\d{1,3}$/.test(raw)) return null
  return Number(raw)
}

export function heatmapRows(operation: Operation): (string | null)[][] {
  return Array.from({ length: operation === 'add' ? 10 : 19 }, (_, left) =>
    digits.map(right => right <= left && isFact(operation, left, right) ? factKey(operation, left, right) : null))
}
