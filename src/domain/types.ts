export type Operation = 'add' | 'sub'
export type QuestionKind = 'fact' | 'whole' | 'step'
export type Purpose = 'coverage' | 'diagnostic' | 'related' | 'review'
export type DigitPlace = 'tens' | 'units'
export type InputMode = 'touch' | 'pointer' | 'keyboard' | 'mixed'
export type Device = 'touchscreen' | 'desktop'
export type Interruption = 'pause' | 'hidden' | 'blur' | 'page-exit' | 'save-delay'

export interface Config {
  version: number
  roundSize: number
  coverageSlots: number
  factSlots: number
  regroupSlots?: number
  maxDiagnosisTopics: number
  historyRounds: number
  fewSamples: number
  minSpeedSamples: number
  speedPercentile: number
  maxThresholdChange: number
  streakMilestones: readonly number[]
  feedbackMs: number
}

export interface Structure {
  regroup: boolean
  unitsFact: string
  unitsResult: number
  retainedUnits: number
  tens: { key: string; left: number; right: number; transfer: number; result: number }
}

export interface Question {
  operation: Operation
  left: number
  right: number
  answer: number
  kind: QuestionKind
  purpose: Purpose
  target: string
  structure: Structure
  relatedFacts: string[]
  exposure: {
    hint: boolean
    intermediate: number | null
    answerShown: boolean
    correction: boolean
    immediateRetest: boolean
  }
  previousPresentationId: string | null
  previousAttemptId: string | null
  diagnosisTopic: string | null
}

export interface Round {
  id: string
  sequence: number
  operation: Operation | 'mixed'
  mode?: 'review'
  startedAt: number
  endedAt: number | null
  status: 'active' | 'completed' | 'ended' | 'interrupted'
  config: Config
  thresholds: Record<string, number>
  device: Device
}

export interface InputEvent {
  kind: 'digit' | 'delete' | 'confirm'
  digit?: string
  place?: DigitPlace
  value: string
  mode: InputMode
  at: number
}

export interface Activity {
  shownAt: number | null
  firstInputAt: number | null
  confirmedAt: number | null
  elapsedMs: number
  interruptions: { reason: Interruption; active: boolean; at: number }[]
  events: InputEvent[]
  inputMode: InputMode | null
}

export interface Presentation {
  id: string
  roundId: string
  ordinal: number
  question: Question
  activity: Activity
  status: 'pending' | 'answered' | 'ended' | 'skipped' | 'interrupted'
  endedAt: number | null
}

export interface Attempt {
  id: string
  presentationId: string
  roundId: string
  question: Question
  raw: string
  parsed: number
  correct: boolean
  firstConfirmation: boolean
  device: Device
  activity: Activity
  speedGroup: string | null
  speedThresholdMs: number | null
  fast: boolean
}

export interface History {
  rounds: Round[]
  presentations: Presentation[]
  attempts: Attempt[]
}
