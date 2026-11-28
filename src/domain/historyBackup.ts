import type { Activity, Attempt, History, Presentation, Question, Round } from './types.ts'

export class BackupError extends Error {}

export interface HistoryBackup extends History {
  exportedAt: number
}

const operations = ['add', 'sub']
const inputModes = ['touch', 'pointer', 'keyboard', 'mixed']
const devices = ['touchscreen', 'desktop']
const presentationStatuses = ['pending', 'answered', 'ended', 'skipped', 'interrupted']

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown) => typeof value === 'string' && value.length > 0
const nullableText = (value: unknown) => value === null || text(value)
const boolean = (value: unknown) => typeof value === 'boolean'
const nonnegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
const integer = (value: unknown): value is number => nonnegative(value) && Number.isSafeInteger(value)
const positive = (value: unknown) => integer(value) && value > 0
const timestamp = (value: unknown) => integer(value) && value <= 8_640_000_000_000_000
const nullableTimestamp = (value: unknown) => value === null || timestamp(value)
const oneOf = (value: unknown, values: string[]) => typeof value === 'string' && values.includes(value)
const all = (value: unknown, test: (item: unknown) => boolean) => Array.isArray(value) && value.every(test)
const digit = (value: unknown) => integer(value) && value <= 9
const operand = (value: unknown): value is number => integer(value) && value <= 99

function validConfig(value: unknown) {
  if (!object(value)) return false
  const counts = ['coverageSlots', 'factSlots', 'maxDiagnosisTopics', 'historyRounds', 'fewSamples', 'minSpeedSamples']
  return positive(value.version) && positive(value.roundSize)
    && counts.every(key => integer(value[key])) && (value.regroupSlots === undefined || integer(value.regroupSlots))
    && nonnegative(value.speedPercentile) && value.speedPercentile <= 1
    && nonnegative(value.maxThresholdChange) && all(value.streakMilestones, positive)
    && nonnegative(value.feedbackMs)
}

function validQuestion(value: unknown): value is Question {
  if (!object(value) || !object(value.structure) || !object(value.exposure)) return false
  const { structure, exposure } = value
  const { tens } = structure
  if (!object(tens) || !oneOf(value.operation, operations) || !oneOf(value.kind, ['fact', 'whole', 'step'])
    || !operand(value.left) || !operand(value.right) || !operand(value.answer)) return false
  const expected = value.kind === 'step' ? tens.result
    : value.operation === 'add' ? value.left + value.right : value.left - value.right
  return value.answer === expected && text(value.target) && all(value.relatedFacts, text)
    && oneOf(value.purpose, ['coverage', 'diagnostic', 'related', 'review'])
    && boolean(structure.regroup) && text(structure.unitsFact) && operand(structure.unitsResult) && digit(structure.retainedUnits)
    && text(tens.key) && digit(tens.left) && digit(tens.right) && digit(tens.result)
    && (tens.transfer === 0 || tens.transfer === 1)
    && ['hint', 'answerShown', 'correction', 'immediateRetest'].every(key => boolean(exposure[key]))
    && (exposure.intermediate === null || operand(exposure.intermediate))
    && nullableText(value.previousPresentationId) && nullableText(value.previousAttemptId) && nullableText(value.diagnosisTopic)
}

function validActivity(value: unknown): value is Activity {
  return object(value) && nullableTimestamp(value.shownAt) && nullableTimestamp(value.firstInputAt)
    && nullableTimestamp(value.confirmedAt) && nonnegative(value.elapsedMs)
    && (value.inputMode === null || oneOf(value.inputMode, inputModes))
    && all(value.interruptions, item => object(item) && boolean(item.active) && timestamp(item.at)
      && oneOf(item.reason, ['pause', 'hidden', 'blur', 'page-exit', 'save-delay']))
    && all(value.events, item => object(item) && timestamp(item.at)
      && oneOf(item.kind, ['digit', 'delete', 'confirm']) && oneOf(item.mode, inputModes)
      && typeof item.value === 'string'
      && (item.digit === undefined || (typeof item.digit === 'string' && /^\d$/.test(item.digit)))
      && (item.place === undefined || oneOf(item.place, ['tens', 'units'])))
}

function validRound(value: unknown): value is Round {
  return object(value) && text(value.id) && positive(value.sequence) && oneOf(value.operation, [...operations, 'mixed'])
    && (value.mode === undefined || value.mode === 'review') && oneOf(value.device, devices)
    && timestamp(value.startedAt) && nullableTimestamp(value.endedAt)
    && oneOf(value.status, ['active', 'completed', 'ended', 'interrupted'])
    && validConfig(value.config) && object(value.thresholds) && Object.values(value.thresholds).every(nonnegative)
}

function validPresentation(value: unknown): value is Presentation {
  return object(value) && text(value.id) && text(value.roundId) && positive(value.ordinal)
    && validQuestion(value.question) && validActivity(value.activity)
    && oneOf(value.status, presentationStatuses) && nullableTimestamp(value.endedAt)
}

function validAttempt(value: unknown): value is Attempt {
  return object(value) && text(value.id) && text(value.presentationId) && text(value.roundId)
    && validQuestion(value.question) && validActivity(value.activity) && value.activity.confirmedAt !== null
    && typeof value.raw === 'string' && /^\d{1,3}$/.test(value.raw) && value.parsed === Number(value.raw)
    && value.correct === (value.parsed === value.question.answer) && boolean(value.firstConfirmation)
    && oneOf(value.device, devices) && nullableText(value.speedGroup)
    && (value.speedThresholdMs === null || nonnegative(value.speedThresholdMs)) && boolean(value.fast)
}

function invalid(detail: string): never {
  throw new BackupError(`备份文件${detail}。请使用本应用导出的完整 JSON。`)
}

function indexed<T, K>(items: T[], key: (item: T) => K): Map<K, T> {
  return new Map(items.map(item => [key(item), item]))
}

function sameData(first: unknown, second: unknown): boolean {
  if (first === second) return true
  if (Array.isArray(first) || Array.isArray(second)) {
    return Array.isArray(first) && Array.isArray(second)
      && first.length === second.length && first.every((value, index) => sameData(value, second[index]))
  }
  if (!object(first) || !object(second)) return false
  const keys = Object.keys(first).filter(key => first[key] !== undefined)
  return keys.length === Object.keys(second).filter(key => second[key] !== undefined).length
    && keys.every(key => Object.hasOwn(second, key) && sameData(first[key], second[key]))
}

const slotKey = ({ roundId, ordinal }: Presentation) => JSON.stringify([roundId, ordinal])

export function parseHistoryBackup(contents: string): HistoryBackup {
  let data: unknown
  try { data = JSON.parse(contents.replace(/^\uFEFF/, '')) } catch { invalid('不是有效的 JSON') }
  if (!object(data) || data.schemaVersion !== 1) invalid('的版本不受支持')
  const exportedAt = typeof data.exportedAt === 'string' ? Date.parse(data.exportedAt) : NaN
  const { rounds, presentations, attempts } = data
  if (!timestamp(exportedAt) || !Array.isArray(rounds) || !rounds.every(validRound)
    || !Array.isArray(presentations) || !presentations.every(validPresentation)
    || !Array.isArray(attempts) || !attempts.every(validAttempt)) invalid('包含缺失或无效的记录')

  const roundById = indexed(rounds, item => item.id)
  const presentationById = indexed(presentations, item => item.id)
  const attemptById = indexed(attempts, item => item.id)
  const attemptByPresentation = indexed(attempts, item => item.presentationId)
  if (roundById.size !== rounds.length || indexed(rounds, item => item.sequence).size !== rounds.length
    || presentationById.size !== presentations.length || indexed(presentations, slotKey).size !== presentations.length
    || attemptById.size !== attempts.length || attemptByPresentation.size !== attempts.length) invalid('包含重复的记录编号')

  const missingReferences = (question: Question) =>
    (question.previousPresentationId !== null && !presentationById.has(question.previousPresentationId))
    || (question.previousAttemptId !== null && !attemptById.has(question.previousAttemptId))
  for (const item of presentations) {
    const round = roundById.get(item.roundId)
    if (!round || (item.status === 'pending' && round.status !== 'active')
      || (item.status === 'answered') !== attemptByPresentation.has(item.id)
      || missingReferences(item.question)) invalid('缺少关联的轮次、题目或作答')
  }
  for (const item of attempts) {
    const presentation = presentationById.get(item.presentationId)
    if (!presentation || presentation.roundId !== item.roundId || !sameData(item.question, presentation.question)) {
      invalid('中的作答与题目不匹配')
    }
  }
  return { rounds, presentations, attempts, exportedAt }
}

function conflict(): never {
  throw new BackupError('备份与已有记录存在编号冲突，导入已取消。')
}

export function planHistoryImport(existing: History, backup: HistoryBackup) {
  const localRounds = indexed(existing.rounds, item => item.id)
  const localPresentations = indexed(existing.presentations, item => item.id)
  const localSlots = indexed(existing.presentations, slotKey)
  const localAttempts = indexed(existing.attempts, item => item.presentationId)
  const localAttemptIds = indexed(existing.attempts, item => item.id)
  const newRounds: Round[] = []
  const updatedRounds: Round[] = []
  const presentations: Presentation[] = []
  const attempts: Attempt[] = []
  let addedPresentations = 0

  function ensureInactive(roundId: string) {
    if (localRounds.get(roundId)?.status === 'active') {
      throw new BackupError('备份包含正在另一个标签页进行的同一轮训练。请结束该轮后重试。')
    }
  }

  for (const incoming of [...backup.rounds].sort((a, b) => a.sequence - b.sequence)) {
    const local = localRounds.get(incoming.id)
    if (!local) {
      newRounds.push(incoming.status === 'active'
        ? { ...incoming, status: 'interrupted', endedAt: Math.max(backup.exportedAt, incoming.startedAt) }
        : incoming)
      continue
    }
    const { sequence: _localSequence, status: _localStatus, endedAt: _localEnd, ...localIdentity } = local
    const { sequence: _incomingSequence, status: _incomingStatus, endedAt: _incomingEnd, ...incomingIdentity } = incoming
    if (!sameData(localIdentity, incomingIdentity)) conflict()
    if (incoming.status === 'completed' || incoming.status === 'ended') {
      ensureInactive(local.id)
      if (local.status === 'interrupted') {
        updatedRounds.push({ ...local, status: incoming.status, endedAt: incoming.endedAt })
      } else if (local.status !== incoming.status) conflict()
    }
  }

  for (const incoming of backup.presentations) {
    const local = localPresentations.get(incoming.id)
    const slot = localSlots.get(slotKey(incoming))
    if (slot && slot.id !== incoming.id) conflict()
    if (!local) {
      ensureInactive(incoming.roundId)
      presentations.push(incoming.status === 'pending'
        ? { ...incoming, status: 'interrupted', endedAt: backup.exportedAt } : incoming)
      addedPresentations++
      continue
    }
    if (local.roundId !== incoming.roundId || local.ordinal !== incoming.ordinal || !sameData(local.question, incoming.question)) conflict()
    if (incoming.status === 'pending' || incoming.status === local.status) continue
    if (local.status === 'interrupted' && incoming.status !== 'interrupted') {
      presentations.push(incoming)
    } else if (incoming.status !== 'interrupted') {
      ensureInactive(incoming.roundId)
      conflict()
    }
  }

  for (const incoming of backup.attempts) {
    const local = localAttempts.get(incoming.presentationId)
    const sameId = localAttemptIds.get(incoming.id)
    if ((sameId && sameId.presentationId !== incoming.presentationId) || (local && !sameData(local, incoming))) conflict()
    if (!local) {
      ensureInactive(incoming.roundId)
      attempts.push(incoming)
    }
  }

  return {
    newRounds, updatedRounds, presentations, attempts,
    summary: {
      rounds: newRounds.length, presentations: addedPresentations, attempts: attempts.length,
      updated: updatedRounds.length + presentations.length - addedPresentations,
    },
  }
}
