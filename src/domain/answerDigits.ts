import type { DigitPlace } from './types.ts'

export interface AnswerDigits {
  tens: string
  units: string
  selected: DigitPlace | null
}

export function emptyAnswer(selectUnits: boolean): AnswerDigits {
  return { tens: '', units: '', selected: selectUnits ? 'units' : null }
}

export function enterAnswerDigit(answer: AnswerDigits, digit: string, singleDigit: boolean): AnswerDigits {
  if (singleDigit) return { ...answer, units: digit }
  if (answer.selected === null) {
    return answer.tens === '' ? { ...answer, tens: answer.units, units: digit } : answer
  }
  const place = answer.selected
  const other = place === 'units' ? 'tens' : 'units'
  return { ...answer, [place]: digit, selected: answer[other] === '' ? other : place }
}

export function deleteAnswerDigit(answer: AnswerDigits): AnswerDigits {
  if (answer.selected === null) return { ...answer, tens: '', units: answer.tens }
  return { ...answer, [answer.selected]: '' }
}

export function answerForSubmission(answer: AnswerDigits): string | null {
  return answer.units === '' ? null : answer.tens + answer.units
}

export function answerForEvent(answer: AnswerDigits): string {
  return answerForSubmission(answer) ?? (answer.tens === '' ? '' : `${answer.tens}_`)
}
