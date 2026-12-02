import { Fragment, useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { BackspaceIcon, CheckIcon, DotsNineIcon, FireSimpleIcon, FlagPennantIcon, LightningIcon, MagicWandIcon, NotebookIcon, PauseIcon, TimerIcon } from '@phosphor-icons/react'
import { BattleScene } from './BattleScene.tsx'
import { answerForEvent, answerForSubmission, deleteAnswerDigit, emptyAnswer, enterAnswerDigit } from './domain/answerDigits.ts'
import type { AnswerDigits } from './domain/answerDigits.ts'
import { combineInputModes, createAttempt, emptyActivity, newId } from './domain/attempts.ts'
import { spellTier } from './domain/battle.ts'
import { equationTerms, symbol } from './domain/math.ts'
import { masteryStreak, mistakeKey, reviewQuestion, updateMistake } from './domain/mistakes.ts'
import type { MistakeEntry } from './domain/mistakes.ts'
import { canChallenge, roundSummary, speedGroup } from './domain/rewards.ts'
import { countdownSeconds, formatCountdown, formatRoundDuration } from './domain/roundSpeed.ts'
import { nextQuestion } from './domain/scheduler.ts'
import type { Activity, Attempt, DigitPlace, InputMode, Interruption, Presentation, Question, Round } from './domain/types.ts'
import { finishPresentation, markActive, saveAttempt, savePresentation } from './storage.ts'
import './round-speed.css'

type Phase = 'loading' | 'ready' | 'saving' | 'feedback' | 'load-error'
type BasicMode = Exclude<InputMode, 'mixed'>
const spellNames = { spark: '星火', twins: '双星弹', rune: '符文', halo: '星环' }

interface LiveQuestion {
  presentation: Presentation
  activity: Activity
  activeSince: number | null
  digits: AnswerDigits
}

interface ReviewSession {
  book: Map<string, MistakeEntry>
  queue: string[]
  mastered: number
}

interface Result {
  answered: number
  skipped: number
  correct: number
  casts: number
  longest: number
  completed: boolean
  mistakes: { ordinal: number; question: Question; response: string }[]
  elapsedMs: number
  recordTargetMs: number | null
  recordResult: 'first' | 'faster' | null
  review: boolean
  mastered: number
}

interface PracticeProps {
  round: Round
  history: { coverage: Attempt[]; recent: Attempt[] }
  recordTargetMs: number | null
  reviewItems: MistakeEntry[] | null
  onDone: (result: Result) => void
}

function mostRecentInput(round: Round, attempts: Attempt[]): InputMode {
  let latest: Attempt | undefined
  for (const attempt of attempts) {
    if (attempt.device !== round.device || attempt.activity.inputMode === null) continue
    if ((attempt.activity.confirmedAt ?? 0) > (latest?.activity.confirmedAt ?? 0)) latest = attempt
  }
  return latest?.activity.inputMode ?? (round.device === 'touchscreen' ? 'touch' : 'pointer')
}

function elapsed(live: LiveQuestion) {
  return live.activity.elapsedMs + (live.activeSince === null ? 0 : performance.now() - live.activeSince)
}

function snapshot(live: LiveQuestion): Activity {
  return { ...live.activity, elapsedMs: elapsed(live), events: [...live.activity.events], interruptions: [...live.activity.interruptions] }
}

export function Practice({ round, history, recordTargetMs, reviewItems, onDone }: PracticeProps) {
  const reviewing = round.mode === 'review'
  const [presentation, setPresentation] = useState<Presentation | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [paused, setPaused] = useState(false)
  const [pageInactive, setPageInactive] = useState(document.hidden)
  const [answer, setAnswer] = useState(emptyAnswer)
  const [mode, setMode] = useState<InputMode | null>(null)
  const [preferredMode, setPreferredMode] = useState(() => mostRecentInput(round, history.recent))
  const [battle, setBattle] = useState({ hits: 0, streak: 0, highest: 0 })
  const [feedback, setFeedback] = useState<{ correct: boolean; fast: boolean; mastered: boolean } | null>(null)
  const [error, setError] = useState('')
  const [timeRemaining, setTimeRemaining] = useState(1)
  const [roundSecondsRemaining, setRoundSecondsRemaining] = useState(
    () => recordTargetMs === null ? null : countdownSeconds(recordTargetMs, 0),
  )
  const live = useRef<LiveQuestion | null>(null)
  const shown = useRef<Presentation[]>([])
  const submitted = useRef<Attempt[]>([])
  const previousQuestionsMs = useRef(0)
  const phaseRef = useRef<Phase>('loading')
  const blockers = useRef(new Set<Interruption>(document.hidden ? ['hidden'] : []))
  const feedbackRemaining = useRef(round.config.feedbackMs)
  const pointerMode = useRef<BasicMode | null>(null)
  const started = useRef(false)
  const disposed = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const review = useRef<ReviewSession | null>(null)
  if (reviewing && review.current === null) {
    const entries = reviewItems ?? []
    review.current = {
      book: new Map(entries.map(entry => [entry.key, entry])),
      queue: entries.map(entry => entry.key),
      mastered: 0,
    }
  }

  function changePhase(next: Phase) {
    phaseRef.current = next
    setPhase(next)
  }

  function saveRecovery(current: LiveQuestion) {
    markActive({ roundId: round.id, current: { id: current.presentation.id, activity: snapshot(current) } })
  }

  function roundElapsed() {
    return previousQuestionsMs.current + (live.current ? elapsed(live.current) : 0)
  }

  function refreshRoundCountdown() {
    if (recordTargetMs !== null) setRoundSecondsRemaining(countdownSeconds(recordTargetMs, roundElapsed()))
  }

  async function advance() {
    changePhase('loading')
    setError('')
    try {
      const reviewSession = review.current
      const reviewKey = reviewSession?.queue[0]
      const entry = reviewKey === undefined ? undefined : reviewSession?.book.get(reviewKey)
      const question = reviewSession
        ? entry ? reviewQuestion(entry) : null
        : nextQuestion(round, shown.current, submitted.current, history)
      if (question === null) {
        if (reviewSession) await finishPresentation(round.id, 'completed')
        if (!disposed.current) endView(true)
        return
      }
      const activity = emptyActivity()
      const next: Presentation = {
        id: newId(), roundId: round.id, ordinal: shown.current.length + 1,
        question, activity, status: 'pending', endedAt: null,
      }
      await savePresentation(next)
      if (disposed.current) return
      if (reviewSession && reviewKey !== undefined) {
        reviewSession.queue.shift()
        reviewSession.queue.push(reviewKey)
      }
      shown.current.push(next)
      previousQuestionsMs.current = roundElapsed()
      const digits = emptyAnswer()
      live.current = { presentation: next, activity, activeSince: null, digits }
      saveRecovery(live.current)
      setFeedback(null)
      setTimeRemaining(1)
      setAnswer(digits)
      setMode(null)
      setPresentation(next)
    } catch {
      if (disposed.current) return
      changePhase('load-error')
      setError('题目暂时无法保存，请重试。')
    }
  }

  function endView(completed: boolean) {
    markActive(null)
    const result = roundSummary(submitted.current)
    const wrong = new Map(submitted.current.filter(attempt => !attempt.correct)
      .map(attempt => [attempt.presentationId, attempt]))
    const elapsedMs = roundElapsed()
    const skipped = shown.current.filter(item => item.status === 'skipped').length
    const recordEligible = !reviewing && completed && skipped === 0 && submitted.current.length === round.config.roundSize && elapsedMs > 0
    const recordResult = !recordEligible ? null
      : recordTargetMs === null ? 'first' : elapsedMs < recordTargetMs ? 'faster' : null
    onDone({
      answered: submitted.current.length, longest: battle.highest, completed,
      casts: battle.hits, correct: reviewing ? battle.hits : result.correct,
      skipped, elapsedMs, recordTargetMs, recordResult, review: reviewing, mastered: review.current?.mastered ?? 0,
      mistakes: shown.current.flatMap(({ id, ordinal, question }) => {
        const attempt = wrong.get(id)
        return attempt ? [{ ordinal, question, response: attempt.raw }] : []
      }),
    })
  }

  useEffect(() => {
    disposed.current = false
    if (!started.current) {
      started.current = true
      void advance()
    }
    return () => { disposed.current = true }
  }, [])

  useEffect(() => {
    if (!presentation) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const current = live.current
        if (!current || current.presentation.id !== presentation.id) return
        const now = Date.now()
        current.activity.shownAt = now
        for (const reason of blockers.current) current.activity.interruptions.push({ reason, at: now, active: true })
        if (blockers.current.size === 0) current.activeSince = performance.now()
        saveRecovery(current)
        changePhase('ready')
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [presentation])

  function setInterruption(reason: Interruption, active: boolean) {
    if (blockers.current.has(reason) === active) return
    if (active) blockers.current.add(reason)
    else blockers.current.delete(reason)
    const current = live.current
    if (current && phaseRef.current === 'ready' && current.activity.shownAt !== null) {
      if (current.activeSince !== null) {
        current.activity.elapsedMs = elapsed(current)
        current.activeSince = null
      }
      current.activity.interruptions.push({ reason, at: Date.now(), active })
      if (blockers.current.size === 0) current.activeSince = performance.now()
      saveRecovery(current)
      refreshRoundCountdown()
    }
    setPageInactive(blockers.current.has('hidden') || blockers.current.has('blur'))
  }

  useEffect(() => {
    function visibility() { setInterruption('hidden', document.hidden) }
    function blur() { setInterruption('blur', true) }
    function focus() { setInterruption('blur', false) }
    function pageExit(event: PageTransitionEvent) {
      if (event.persisted) {
        setInterruption('hidden', true)
        return
      }
      setInterruption('page-exit', true)
      const current = live.current
      void finishPresentation(round.id, 'interrupted',
        current ? { id: current.presentation.id, activity: snapshot(current) } : undefined).catch(() => {})
    }
    function pageResume() {
      setInterruption('hidden', document.hidden)
      if (document.hasFocus()) setInterruption('blur', false)
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('blur', blur)
    window.addEventListener('focus', focus)
    window.addEventListener('pagehide', pageExit)
    window.addEventListener('pageshow', pageResume)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', focus)
      window.removeEventListener('pagehide', pageExit)
      window.removeEventListener('pageshow', pageResume)
    }
  }, [round.id])

  function togglePause(next: boolean) {
    if (phaseRef.current === 'saving' || phaseRef.current === 'loading') return
    setInterruption('pause', next)
    setPaused(next)
  }

  useEffect(() => {
    const modal = dialog.current
    if (!modal) return
    if (paused && !modal.open) modal.showModal()
    else if (!paused && modal.open) modal.close()
  }, [paused])

  function press(key: string, inputMode: BasicMode) {
    const current = live.current
    if (!current || phaseRef.current !== 'ready' || blockers.current.size || current.digits.selected === null) return
    const singleDigit = current.presentation.question.kind === 'step'
    if (key === 'confirm') {
      const response = answerForSubmission(current.digits, singleDigit)
      if (response !== null) void confirm(current, response, inputMode)
      return
    }
    const deleting = key === 'delete'
    const place = current.digits.selected
    const digits = deleting ? deleteAnswerDigit(current.digits) : enterAnswerDigit(current.digits, key, singleDigit)
    if (digits === current.digits) return
    const time = Date.now()
    current.digits = digits
    current.activity.firstInputAt ??= time
    current.activity.inputMode = combineInputModes(current.activity.inputMode, inputMode)
    current.activity.events.push({
      kind: deleting ? 'delete' : 'digit', digit: deleting ? undefined : key, place, value: answerForEvent(digits, singleDigit), mode: inputMode, at: time,
    })
    setAnswer(digits)
    setMode(current.activity.inputMode)
    saveRecovery(current)
  }

  function choosePlace(place: DigitPlace) {
    const current = live.current
    if (!current || phaseRef.current !== 'ready' || blockers.current.size) return
    if (current.presentation.question.kind === 'step' && place !== 'tens') return
    current.digits = { ...current.digits, selected: place }
    setAnswer(current.digits)
  }

  async function confirm(current: LiveQuestion, response: string, inputMode: BasicMode) {
    const now = Date.now()
    const activity = snapshot(current)
    activity.confirmedAt = now
    activity.inputMode = combineInputModes(activity.inputMode, inputMode)
    activity.events.push({ kind: 'confirm', value: response, mode: inputMode, at: now })
    const attempt = createAttempt(round, current.presentation, response, activity)
    if (!attempt) return
    changePhase('saving')
    setError('')
    current.activeSince = null
    current.activity.elapsedMs = activity.elapsedMs
    refreshRoundCountdown()
    try {
      await saveAttempt(round, current.presentation, attempt)
    } catch {
      if (disposed.current) return
      current.activity.interruptions.push({ reason: 'save-delay', at: now, active: true }, { reason: 'save-delay', at: Date.now(), active: false })
      if (blockers.current.size === 0) current.activeSince = performance.now()
      saveRecovery(current)
      changePhase('ready')
      setError('作答保存失败，请再按一次确认。')
      return
    }
    if (disposed.current) return
    submitted.current.push(attempt)
    const reviewSession = review.current
    const mastered = reviewSession ? updateMistake(reviewSession.book, attempt) : false
    if (reviewSession && mastered) {
      const key = mistakeKey(attempt.question)
      reviewSession.queue = reviewSession.queue.filter(item => item !== key)
      reviewSession.mastered++
    }
    setPreferredMode(activity.inputMode!)
    setBattle(previous => {
      const streak = attempt.correct ? previous.streak + 1 : 0
      return { hits: previous.hits + Number(attempt.correct), streak, highest: Math.max(previous.highest, streak) }
    })
    setFeedback({ correct: attempt.correct, fast: attempt.fast, mastered })
    const lastQuestion = reviewSession ? reviewSession.queue.length === 0 : current.presentation.ordinal === round.config.roundSize
    feedbackRemaining.current = lastQuestion && attempt.correct ? Math.max(650, round.config.feedbackMs) : round.config.feedbackMs
    changePhase('feedback')
  }

  useEffect(() => {
    if (phase !== 'feedback' || paused || pageInactive) return
    const startedAt = performance.now()
    const timer = window.setTimeout(() => { void advance() }, feedbackRemaining.current)
    return () => {
      clearTimeout(timer)
      feedbackRemaining.current = Math.max(0, feedbackRemaining.current - (performance.now() - startedAt))
    }
  }, [phase, paused, pageInactive])

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      if (event.key === 'Escape' && !blockers.current.has('pause')) {
        event.preventDefault()
        togglePause(true)
        return
      }
      if (blockers.current.has('pause')) return
      if (event.key === 'Enter' && event.target instanceof HTMLElement) {
        if (event.target.closest('.practice-head-actions, .practice-error')) return
        if (live.current?.digits.selected === null && event.target.closest('.answer-place')) return
      }
      if (/^\d$/.test(event.key)) {
        event.preventDefault()
        press(event.key, 'keyboard')
      } else if (event.key === 'Backspace' || event.key === 'Enter') {
        event.preventDefault()
        if (!event.repeat || event.key === 'Backspace') press(event.key === 'Backspace' ? 'delete' : 'confirm', 'keyboard')
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [])

  const question = presentation?.question
  const defaultMode = round.device === 'touchscreen' ? 'touch' : 'pointer'
  const group = question && canChallenge(question) ? speedGroup(question, round.device, mode ?? preferredMode) : null
  const threshold = group === null ? undefined : round.thresholds[group]
  const interrupted = (live.current?.activity.interruptions.length ?? 0) > 0
  useEffect(() => {
    if (phase !== 'ready' || threshold === undefined || interrupted || paused || pageInactive) return
    let frame = 0
    function animate() {
      const current = live.current
      if (!current || phaseRef.current !== 'ready') return
      const remaining = threshold! <= 0 ? 0 : Math.max(0, 1 - elapsed(current) / threshold!)
      setTimeRemaining(remaining)
      if (remaining > 0) frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(frame)
  }, [phase, threshold, interrupted, paused, pageInactive])

  const roundCountdownExpired = roundSecondsRemaining === 0
  useEffect(() => {
    if (recordTargetMs === null || phase !== 'ready' || paused || pageInactive || roundCountdownExpired) return
    refreshRoundCountdown()
    const timer = window.setInterval(refreshRoundCountdown, 100)
    return () => window.clearInterval(timer)
  }, [recordTargetMs, phase, paused, pageInactive, roundCountdownExpired])

  async function endOrSkip(skip: boolean) {
    if (phaseRef.current === 'saving' || phaseRef.current === 'loading') return
    const previous = phaseRef.current
    const current = live.current
    const activity = current ? snapshot(current) : undefined
    if (current && activity) {
      current.activity.elapsedMs = activity.elapsedMs
      current.activeSince = null
    }
    changePhase('saving')
    setError('')
    try {
      const completed = reviewing
        ? review.current?.queue.length === 0
        : previous === 'feedback' && shown.current.length === round.config.roundSize
      await finishPresentation(round.id, skip ? 'skipped' : completed ? 'completed' : 'ended',
        current && activity ? { id: current.presentation.id, activity } : undefined)
      if (disposed.current) return
      if (!skip) {
        endView(completed)
        return
      }
      const last = shown.current.at(-1)
      if (last) last.status = 'skipped'
      setInterruption('pause', false)
      setPaused(false)
      void advance()
    } catch {
      if (disposed.current) return
      if (current && previous === 'ready' && blockers.current.size === 0) current.activeSince = performance.now()
      changePhase(previous)
      setError('本轮状态暂时无法保存，请重试。')
    }
  }

  function clickKey(event: ReactMouseEvent<HTMLButtonElement>, key: string) {
    const clickMode = event.detail === 0 ? 'keyboard' : pointerMode.current ?? defaultMode
    pointerMode.current = null
    press(key, clickMode)
  }

  const speedLabel = interrupted ? '本题速度挑战已暂停'
    : group === null ? '这道题按自己的节奏做'
    : threshold === undefined ? '积累速度记录'
    : timeRemaining <= 0 ? '继续作答' : '速度挑战'
  const buttons = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'delete', '0', 'confirm']
  const ready = phase === 'ready' && !paused && !pageInactive
  const singleDigit = question?.kind === 'step'
  const answerPlaces: DigitPlace[] = singleDigit ? ['tens'] : ['tens', 'units']
  const answerHint = answer.selected === null ? (singleDigit ? '请先点选十位' : '请先点选十位或个位')
    : !singleDigit && answer.tens !== '' && answer.units === '' ? '请填写个位' : ''
  const index = presentation?.ordinal ?? 1
  const currentMistake = question && reviewing ? review.current?.book.get(mistakeKey(question)) : undefined

  return (
    <main className="practice-page game-practice">
      <div className="practice-shell">
        <header className="practice-header">
          <h1 className="practice-title"><MagicWandIcon size={30} weight="duotone" aria-hidden="true" />
            {reviewing ? '错题专项' : '山谷守卫战'}
          </h1>
          <div className="practice-head-actions">
            <span className={`streak-pill${battle.streak > 0 ? ' streak-live' : ''}`}>
              <FireSimpleIcon size={20} weight="duotone" aria-hidden="true" />
              <span className="battle-combo"><span>{battle.streak} 连击</span><strong>{spellNames[spellTier(battle.streak)]}</strong></span>
            </span>
            <button className="pause-button" aria-label="暂停" title="暂停" disabled={phase === 'loading' || phase === 'saving'}
              onClick={() => togglePause(true)}><PauseIcon size={19} weight="fill" aria-hidden="true" /><span>暂停</span></button>
            {reviewing && <button className="pause-button review-stop" disabled={phase === 'loading' || phase === 'saving'}
              onClick={() => void endOrSkip(false)}>停止专项</button>}
          </div>
        </header>
        <section className="battle-board" aria-label="守关战场">
          <BattleScene active={presentation !== null && !paused && !pageInactive && phase !== 'load-error'} hits={battle.hits} streak={battle.streak} />
          <div className="battle-hud" aria-label="本轮进度">
            <div className="trail-position">
              <span className="trail-caption"><FlagPennantIcon size={17} weight="fill" aria-hidden="true" />{reviewing ? '专项' : '题目'}</span>
              <strong className="practice-progress" aria-label={reviewing ? `第 ${index} 题` : `第 ${index} 题，共 ${round.config.roundSize} 题`}>
                {String(index).padStart(2, '0')}{!reviewing && <span> / {round.config.roundSize}</span>}
              </strong>
              {!reviewing && <div className="trail-checkpoints" aria-hidden="true">
                {Array.from({ length: round.config.roundSize }, (_, i) =>
                  <i key={i} className={i + 1 < index ? 'passed' : i + 1 === index ? 'current' : ''} />)}
              </div>}
            </div>
            {reviewing ? <div className="trail-review">
              <span>剩余 {review.current?.queue.length ?? 0} 道</span>
              <span>本题连对 {currentMistake?.streak ?? (feedback?.mastered ? masteryStreak : 0)} / {masteryStreak}</span>
            </div> : <div className="round-countdown">
              <div className="round-countdown-heading">
                <TimerIcon aria-hidden="true" size={20} weight="bold" />
                <span id="round-countdown-label">整轮倒计时</span>
              </div>
              {roundSecondsRemaining === null || recordTargetMs === null
                ? <span className="round-countdown-note">完成一轮，建立速度纪录</span>
                : <>
                  <span className="round-countdown-value" role="timer" aria-labelledby="round-countdown-label">
                    {formatCountdown(roundSecondsRemaining)}
                  </span>
                  <span className="round-countdown-note">
                    {roundCountdownExpired ? '可以继续答题' : `参考纪录 ${formatRoundDuration(recordTargetMs)}`}
                  </span>
                </>}
            </div>}
          </div>
        </section>
        <div className="practice-console">
          <section className="problem" aria-label="当前题目">
            {!reviewing && <div className="speed-block" aria-label={speedLabel}>
              <LightningIcon size={16} weight="fill" aria-hidden="true" />
              <span>{speedLabel}</span>
              {threshold !== undefined && !interrupted && <div className="track" aria-hidden="true"><div className="track-fill"
                style={{ transform: `scaleX(${timeRemaining})` }} /></div>}
            </div>}
            {question?.kind === 'step' && <p className="step-context">
              {question.left} {symbol(question.operation)} {question.right}，{question.operation === 'add'
                ? `个位相加得 ${question.exposure.intermediate}`
                : `退位后个位相减得 ${question.exposure.intermediate}`}。十位是几？
            </p>}
            <div className={`equation${question?.kind === 'step' ? ' equation-step' : ''}`} aria-live="polite">
              {question === undefined ? '—' : equationTerms(question).map((term, index) =>
                <Fragment key={index}>
                  {index > 0 && <span className="operator">{symbol(question.operation)}</span>}
                  <span>{term}</span>
                </Fragment>
              )}
            </div>
            <div className={`answer-region${feedback?.correct ? ' is-correct' : ''}${feedback && !feedback.correct ? ' is-incorrect' : ''}`}>
              <div className="answer-places" role="group" aria-label="按位填写答案">
                {answerPlaces.map(place => {
                  const label = place === 'tens' ? '十位' : '个位'
                  return <button type="button" className="answer-place" key={place}
                    aria-label={answer[place] ? `${label} ${answer[place]}` : label}
                    aria-pressed={answer.selected === place} disabled={!ready} onClick={() => choosePlace(place)}>
                    <span>{label}</span><span className="answer-slot">{answer[place]}</span>
                  </button>
                })}
              </div>
              <div className="practice-feedback" role="status">
                {feedback && (feedback.correct ? <CheckIcon size={18} weight="bold" aria-hidden="true" /> : <NotebookIcon size={18} weight="bold" aria-hidden="true" />)}
                {feedback?.mastered ? '这道题已移出错题本' : feedback?.fast ? '又快又准！' : feedback?.correct
                  ? '答对了'
                  : feedback ? '已记入错题本' : ready ? answerHint : ''}
              </div>
            </div>
          </section>
          <section className="keypad-panel" aria-labelledby="keypad-title">
            <h2 className="keypad-heading" id="keypad-title"><DotsNineIcon size={19} weight="bold" aria-hidden="true" />数字键盘</h2>
            <div className={`keypad${answer.selected === null ? ' keypad-awaiting-place' : ''}`}>
              {buttons.map(key => <button
                key={key} type="button" className={`key${key === 'confirm' ? ' key-confirm' : ''}${key === 'delete' ? ' key-delete' : ''}`}
                aria-label={key === 'delete' ? '删除' : key === 'confirm' ? '确认' : key}
                disabled={!ready || answer.selected === null || (key === 'confirm' && answerForSubmission(answer, singleDigit) === null)}
              onPointerDown={event => { pointerMode.current = event.pointerType === 'touch' || event.pointerType === 'pen' ? 'touch' : 'pointer' }}
              onClick={event => clickKey(event, key)}
            >{key === 'delete' ? <BackspaceIcon size={36} weight="bold" /> : key === 'confirm' ? '确认' : key}</button>)}
            </div>
          </section>
        </div>
        {error && <div className="practice-error" role="alert">{error}
          {phase === 'load-error' && <button className="text-button" onClick={() => void advance()}>重试</button>}
        </div>}
      </div>
      <dialog className="pause-dialog" ref={dialog} aria-labelledby="pause-title"
        onCancel={event => { event.preventDefault(); togglePause(false) }}>
        <h2 id="pause-title">已暂停</h2>
        {error && <p role="alert">{error}</p>}
        <button className="primary-button" autoFocus disabled={phase === 'saving'} onClick={() => togglePause(false)}>继续做题</button>
        <div className="pause-actions">
          {phase === 'ready' && <button className="text-button" onClick={() => void endOrSkip(true)}>跳过本题</button>}
          <button className="text-button" disabled={phase === 'saving'} onClick={() => void endOrSkip(false)}>
            {reviewing ? '结束错题专项' : '结束本轮'}
          </button>
        </div>
      </dialog>
    </main>
  )
}

export type { Result }
