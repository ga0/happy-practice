import type { DigitPlace } from './types.ts'

export interface AnswerDigits {
  tens: string
  units: string
  selected: DigitPlace | null
}

export function emptyAnswer(): AnswerDigits {
  return { tens: '', units: '', selected: null }
}

export function enterAnswerDigit(answer: AnswerDigits, digit: string, singleDigit: boolean): AnswerDigits {
  const place = answer.selected
  if (place === null || (singleDigit && place !== 'tens')) return answer
  const other = place === 'units' ? 'tens' : 'units'
  return { ...answer, [place]: digit, selected: !singleDigit && answer[other] === '' ? other : place }
}

export function deleteAnswerDigit(answer: AnswerDigits): AnswerDigits {
  if (answer.selected === null || answer[answer.selected] === '') return answer
  return { ...answer, [answer.selected]: '' }
}

export function answerForSubmission(answer: AnswerDigits, singleDigit = false): string | null {
  if (singleDigit) return answer.tens || null
  return answer.units === '' ? null : answer.tens + answer.units
}

export function answerForEvent(answer: AnswerDigits, singleDigit = false): string {
  return answerForSubmission(answer, singleDigit) ?? (answer.tens === '' ? '' : `${answer.tens}_`)
}
