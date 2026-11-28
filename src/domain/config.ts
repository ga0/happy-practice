import type { Config } from './types.ts'

export const config: Config = {
  version: 4,
  roundSize: 12,
  coverageSlots: 8,
  factSlots: 4,
  regroupSlots: 8,
  maxDiagnosisTopics: 2,
  historyRounds: 20,
  fewSamples: 3,
  minSpeedSamples: 10,
  speedPercentile: 0.4,
  maxThresholdChange: 0.1,
  streakMilestones: [3, 5, 8],
  feedbackMs: 430,
}
