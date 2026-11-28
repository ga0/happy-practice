import { newId } from './domain/attempts.ts'
import { config } from './domain/config.ts'
import { buildThresholds } from './domain/rewards.ts'
import type { Activity, Attempt, Device, History, Presentation, Round } from './domain/types.ts'

const dbName = 'math-practice-local'
const activeKey = 'math-practice-active-v1'
const historyStores = ['rounds', 'presentations', 'attempts']
const historyChannel = typeof window !== 'undefined' && typeof BroadcastChannel === 'function'
  ? new BroadcastChannel('math-practice-history') : null
let dbPromise: Promise<IDBDatabase> | undefined

function database(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(dbName, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      const rounds = db.createObjectStore('rounds', { keyPath: 'sequence', autoIncrement: true })
      rounds.createIndex('id', 'id', { unique: true })
      const presentations = db.createObjectStore('presentations', { keyPath: 'id' })
      presentations.createIndex('roundId', 'roundId')
      db.createObjectStore('attempts', { keyPath: 'presentationId' })
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        dbPromise = undefined
      }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('本地记录正在被另一个页面打开。'))
  }).catch(error => {
    dbPromise = undefined
    throw error
  })
  return dbPromise
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('本地写入没有完成。'))
  })
}

export async function loadHistory(): Promise<History> {
  const db = await database()
  const tx = db.transaction(historyStores)
  const [rounds, presentations, attempts] = await Promise.all([
    requestResult<Round[]>(tx.objectStore('rounds').getAll()),
    requestResult<Presentation[]>(tx.objectStore('presentations').getAll()),
    requestResult<Attempt[]>(tx.objectStore('attempts').getAll()),
    transactionDone(tx),
  ])
  return { rounds, presentations, attempts }
}

export async function clearHistory(): Promise<void> {
  const db = await database()
  const tx = db.transaction(historyStores, 'readwrite')
  const done = transactionDone(tx)
  for (const store of historyStores) tx.objectStore(store).clear()
  await done
  markActive(null)
  historyChannel?.postMessage('cleared')
}

export function onHistoryCleared(callback: () => void): () => void {
  function receive(event: MessageEvent) {
    if (event.data === 'cleared') {
      markActive(null)
      callback()
    }
  }
  historyChannel?.addEventListener('message', receive)
  return () => historyChannel?.removeEventListener('message', receive)
}

export async function createRound(device: Device, history: History, mode?: 'review'): Promise<Round> {
  const draft: Omit<Round, 'sequence'> = {
    id: newId(), operation: 'mixed', device, startedAt: Date.now(), endedAt: null, status: 'active',
    config, mode, thresholds: mode === 'review' ? {} : buildThresholds(history.rounds, history.attempts, config),
  }
  const db = await database()
  const tx = db.transaction('rounds', 'readwrite')
  const rounds = tx.objectStore('rounds')
  let sequence = 0
  function insert() {
    const added = rounds.add(draft)
    added.onsuccess = () => { sequence = Number(added.result) }
  }
  const latest = history.rounds.at(-1)
  if (latest) {
    // A clear in another tab may have invalidated the history used to build the thresholds.
    const current = rounds.get(latest.sequence)
    current.onsuccess = () => {
      if (current.result?.id === latest.id) insert()
      else tx.abort()
    }
  } else {
    insert()
  }
  await transactionDone(tx)
  return { ...draft, sequence }
}

export async function savePresentation(presentation: Presentation): Promise<void> {
  const db = await database()
  const tx = db.transaction(['rounds', 'presentations'], 'readwrite')
  const request = tx.objectStore('rounds').index('id').get(presentation.roundId)
  request.onsuccess = () => {
    if (request.result?.status !== 'active') tx.abort()
    else tx.objectStore('presentations').add(presentation)
  }
  await transactionDone(tx)
}

export async function saveAttempt(round: Round, presentation: Presentation, attempt: Attempt): Promise<void> {
  const db = await database()
  const tx = db.transaction(['rounds', 'presentations', 'attempts'], 'readwrite')
  const presentations = tx.objectStore('presentations')
  const rounds = tx.objectStore('rounds')
  const storedRound = rounds.get(round.sequence)
  storedRound.onsuccess = () => {
    if (storedRound.result?.status !== 'active') {
      tx.abort()
      return
    }
    const stored = presentations.get(presentation.id)
    stored.onsuccess = () => {
      if (stored.result?.status !== 'pending') {
        tx.abort()
        return
      }
      const endedAt = attempt.activity.confirmedAt
      tx.objectStore('attempts').add(attempt)
      presentations.put({ ...presentation, activity: attempt.activity, status: 'answered', endedAt })
      if (round.mode !== 'review' && presentation.ordinal === round.config.roundSize) {
        rounds.put({ ...round, status: 'completed', endedAt })
      }
    }
  }
  await transactionDone(tx)
}

export async function finishPresentation(
  roundId: string,
  outcome: 'ended' | 'skipped' | 'interrupted' | 'completed',
  current?: { id: string; activity: Activity },
): Promise<void> {
  const db = await database()
  const tx = db.transaction(['rounds', 'presentations'], 'readwrite')
  const rounds = tx.objectStore('rounds')
  const presentations = tx.objectStore('presentations')
  const storedRound = rounds.index('id').get(roundId)
  const endedAt = Date.now()
  storedRound.onsuccess = () => {
    const round: Round | undefined = storedRound.result
    if (round?.status !== 'active') return
    const pending = presentations.index('roundId').getAll(roundId)
    pending.onsuccess = () => {
      const items: Presentation[] = pending.result
      const abandoned = items.filter(item => item.status === 'pending')
      for (const item of abandoned) {
        const activity = current?.id === item.id ? current.activity : item.activity
        presentations.put({ ...item, activity, status: outcome === 'completed' ? 'ended' : outcome, endedAt })
      }
      if (outcome !== 'skipped') rounds.put({ ...round, status: outcome, endedAt })
      else if (round.mode !== 'review' && abandoned.some(item => item.ordinal === round.config.roundSize)) {
        rounds.put({ ...round, status: 'completed', endedAt })
      }
    }
  }
  await transactionDone(tx)
}

interface ActiveSession {
  roundId: string
  current?: { id: string; activity: Activity }
}

export function markActive(session: ActiveSession | null): void {
  try {
    if (session) sessionStorage.setItem(activeKey, JSON.stringify(session))
    else sessionStorage.removeItem(activeKey)
  } catch {
    // IndexedDB remains the source of truth if the tab recovery cache is unavailable.
  }
}

export async function recoverInterruptedRound(): Promise<void> {
  let saved: ActiveSession | null = null
  try {
    saved = JSON.parse(sessionStorage.getItem(activeKey) ?? 'null')
  } catch {
    markActive(null)
  }
  if (!saved) return
  await finishPresentation(saved.roundId, 'interrupted', saved.current)
  markActive(null)
}
