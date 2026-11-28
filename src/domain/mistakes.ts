import type { Attempt, History, Question } from './types.ts'

export const masteryStreak = 3

export interface MistakeEntry {
  key: string
  question: Question
  lastWrong: Attempt
  wrongCount: number
  streak: number
}

export function mistakeKey(question: Question): string {
  if (question.kind !== 'step') return question.target
  const { operation, left, right, exposure } = question
  const operands = operation === 'add' ? [Math.min(left, right), Math.max(left, right)] : [left, right]
  return JSON.stringify(['step', operation, ...operands, exposure.intermediate])
}

export function updateMistake(book: Map<string, MistakeEntry>, attempt: Attempt): boolean {
  const key = mistakeKey(attempt.question)
  const existing = book.get(key)
  if (!attempt.correct) {
    book.set(key, { key, question: attempt.question, lastWrong: attempt, wrongCount: (existing?.wrongCount ?? 0) + 1, streak: 0 })
    return false
  }
  if (attempt.question.purpose !== 'review' || !existing || existing.streak >= masteryStreak) return false
  const streak = existing.streak + 1
  book.set(key, { ...existing, streak })
  return streak === masteryStreak
}

export function mistakeEntries(history: History): MistakeEntry[] {
  const sequence = new Map(history.rounds.map(round => [round.id, round.sequence]))
  const ordinal = new Map(history.presentations.map(item => [item.id, item.ordinal]))
  const ordered = [...history.attempts].sort((a, b) =>
    (a.activity.confirmedAt ?? 0) - (b.activity.confirmedAt ?? 0) ||
    (sequence.get(a.roundId) ?? 0) - (sequence.get(b.roundId) ?? 0) ||
    (ordinal.get(a.presentationId) ?? 0) - (ordinal.get(b.presentationId) ?? 0) ||
    a.id.localeCompare(b.id))
  const book = new Map<string, MistakeEntry>()
  for (const attempt of ordered) updateMistake(book, attempt)
  return [...book.values()].filter(entry => entry.streak < masteryStreak)
    .sort((a, b) => (b.lastWrong.activity.confirmedAt ?? 0) - (a.lastWrong.activity.confirmedAt ?? 0) || a.key.localeCompare(b.key))
}

export function reviewQuestion(entry: MistakeEntry): Question {
  return {
    ...entry.question, purpose: 'review',
    previousAttemptId: entry.lastWrong.id, previousPresentationId: entry.lastWrong.presentationId,
  }
}
