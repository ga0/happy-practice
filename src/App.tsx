import { useEffect, useRef, useState } from 'react'
import { ArrowsLeftRightIcon, ChartBarIcon, FlagPennantIcon, MagicWandIcon, NotebookIcon, PlayIcon, StackIcon, StepsIcon } from '@phosphor-icons/react'
import mage from './assets/mage.webp'
import monster from './assets/monster.webp'
import { MistakeBook } from './MistakeBook.tsx'
import { Practice } from './Practice.tsx'
import type { Result } from './Practice.tsx'
import { Statistics } from './Statistics.tsx'
import { config } from './domain/config.ts'
import { equationTerms, symbol } from './domain/math.ts'
import { mistakeEntries } from './domain/mistakes.ts'
import type { MistakeEntry } from './domain/mistakes.ts'
import { formatRoundDuration, roundRecordTarget } from './domain/roundSpeed.ts'
import { recentHistory } from './domain/stats.ts'
import type { Attempt, History, Round } from './domain/types.ts'
import { clearHistory, createRound, loadHistory, markActive, onHistoryCleared, recoverInterruptedRound } from './storage.ts'

type Screen = 'home' | 'practice' | 'stats' | 'mistakes' | 'result'

export function App() {
  const [screen, setScreen] = useState<Screen>('home')
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<History | null>(null)
  const [session, setSession] = useState<{
    round: Round
    history: { coverage: Attempt[]; recent: Attempt[] }
    recordTargetMs: number | null
    reviewItems: MistakeEntry[] | null
  } | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const startLock = useRef(false)
  const recovery = useRef<Promise<void> | null>(null)
  const historyGeneration = useRef(0)

  function recover() {
    recovery.current ??= recoverInterruptedRound().catch(error => {
      recovery.current = null
      throw error
    })
    return recovery.current
  }

  useEffect(() => {
    void recover().catch(() => setError('无法读取上次训练的状态，请重试。'))
  }, [])

  function resetHistoryView() {
    historyGeneration.current++
    setHistory({ rounds: [], presentations: [], attempts: [] })
    setSession(null)
    setResult(null)
    setError('')
    setScreen(current => current === 'practice' || current === 'result' ? 'home' : current)
  }

  useEffect(() => onHistoryCleared(resetHistoryView), [])

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', screen === 'stats' || screen === 'mistakes' ? '#f4f6f2' : '#142724')
    window.scrollTo(0, 0)
  }, [screen])

  async function reloadHistory() {
    const generation = historyGeneration.current
    setError('')
    try {
      await recover()
      const stored = await loadHistory()
      if (historyGeneration.current === generation) setHistory(stored)
    } catch {
      if (historyGeneration.current === generation) setError('暂时无法读取本地记录。')
    }
  }

  useEffect(() => {
    if (screen !== 'stats' && screen !== 'mistakes') return
    void reloadHistory()
    const refresh = () => { if (!document.hidden) void reloadHistory() }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [screen])

  function openMistakeBook() {
    setError('')
    setHistory(null)
    setScreen('mistakes')
  }

  async function start(mode?: 'review') {
    if (startLock.current) return
    startLock.current = true
    setStarting(true)
    setError('')
    const generation = historyGeneration.current
    try {
      await recover()
      const all = await loadHistory()
      if (historyGeneration.current !== generation) return
      const reviewItems = mode === 'review' ? mistakeEntries(all) : null
      if (reviewItems?.length === 0) {
        setHistory(all)
        return
      }
      const device = matchMedia('(pointer: coarse)').matches ? 'touchscreen' : 'desktop'
      const round = await createRound(device, all, mode)
      if (historyGeneration.current !== generation) return
      markActive({ roundId: round.id })
      setSession({
        round,
        history: { coverage: all.attempts, recent: recentHistory(all.rounds, all.attempts).attempts },
        recordTargetMs: mode === 'review' ? null : roundRecordTarget(all, round),
        reviewItems,
      })
      setScreen('practice')
    } catch {
      if (historyGeneration.current === generation) setError('本地训练记录暂时无法保存，请重试。')
    } finally {
      setStarting(false)
      startLock.current = false
    }
  }

  if (screen === 'practice' && session) return <Practice key={session.round.id} {...session} onDone={next => {
    setResult(next)
    setScreen('result')
  }} />
  if (screen === 'stats') return <Statistics history={history} error={error} reload={() => void reloadHistory()}
    onClear={async () => { await clearHistory(); resetHistoryView() }}
    onBack={() => { setError(''); setScreen('home') }} />
  if (screen === 'mistakes') return <MistakeBook history={history} error={error} starting={starting}
    reload={() => void reloadHistory()} onStart={() => void start('review')}
    onBack={() => { setError(''); setScreen('home') }} />
  return (
    <main className="home-page game-lobby">
      <div className="home-shell">
        <header className="home-header">
          <div className="brand"><i aria-hidden="true"><MagicWandIcon size={27} weight="duotone" /></i><span>数学专项训练</span></div>
          <div className="home-header-actions">
            <button className="parent-button" disabled={starting} onClick={openMistakeBook}>
              <NotebookIcon size={20} weight="bold" />错题本
            </button>
            <button className="parent-button" disabled={starting} onClick={() => { setError(''); setScreen('stats') }}>
              <ChartBarIcon size={20} weight="bold" />统计
            </button>
          </div>
        </header>
        {screen === 'result' && result ? <section className="result-panel">
          <header className="result-banner">
            <div className="result-icon" aria-hidden="true">
              {result.completed ? <MagicWandIcon size={32} weight="duotone" /> : <FlagPennantIcon size={32} weight="fill" />}
            </div>
            <div className="result-battle-title">
              <h1>{result.review ? (result.completed ? '错题专项完成！' : '错题专项已结束') : (result.completed ? '本轮练习完成！' : '本轮已结束')}</h1>
              <p>本轮施法 {result.casts} 次{result.review && ` · 最高 ${result.longest} 连击`}</p>
            </div>
            <img className="result-mage" src={mage} alt="" />
          </header>
          <div className="result-body">
            <dl className="result-metrics">
              <div><dt>完成题数</dt><dd>{result.answered}</dd></div>
              <div><dt>{result.review ? '答对次数' : '首次答对'}</dt><dd>{result.correct}</dd></div>
              <div><dt>{result.review ? '移出错题本' : '最高连击'}</dt><dd>{result.review ? result.mastered : result.longest}</dd></div>
            </dl>
            <div className="round-speed-result" aria-label="整轮用时">
              <span>本轮用时 <strong>{formatRoundDuration(result.elapsedMs)}</strong></span>
              {result.recordResult === 'faster' && <strong className="round-record-message">打破速度纪录！</strong>}
              {result.recordResult === 'first' && <strong className="round-record-message">建立了首个速度纪录！</strong>}
              {result.recordTargetMs !== null && <span>参考纪录 {formatRoundDuration(result.recordTargetMs)}</span>}
            </div>
            {result.skipped > 0 && <p className="round-note">跳过 {result.skipped} 题</p>}
            <section className="result-review" aria-labelledby="result-review-title">
              <div className="result-review-heading">
                <h2 id="result-review-title">本轮错题</h2>
                {result.mistakes.length > 0 && <span>{result.mistakes.length} 道</span>}
              </div>
              {result.mistakes.length === 0
                ? <p>{result.answered ? '本轮没有错题。' : '本轮没有提交答案。'}</p>
                : <ol className="mistake-list" role="list">
                  {result.mistakes.map(({ ordinal, question, response }) => {
                    const operator = symbol(question.operation)
                    return <li className="mistake" key={ordinal}>
                      <div className="mistake-question">
                        <span>第 {ordinal} 题{question.kind === 'step' ? ' · 十位计算' : ''}</span>
                        <strong>{equationTerms(question).join(` ${operator} `)}</strong>
                        {question.kind === 'step' && <small>原题 {question.left} {operator} {question.right}</small>}
                      </div>
                      <dl className="mistake-answers">
                        <div><dt>你的答案</dt><dd>{response}</dd></div>
                        <div><dt>正确答案</dt><dd>{question.answer}</dd></div>
                      </dl>
                    </li>
                  })}
                </ol>}
            </section>
            {error && <p className="home-error" role="alert">{error}</p>}
            <button className="primary-button" disabled={starting} onClick={result.review ? openMistakeBook : () => void start()}>
              {result.review ? '返回错题本' : starting ? '正在准备…' : '再练一轮'}
            </button>
            <button className="text-button" disabled={starting} onClick={() => { setError(''); setScreen('home') }}>返回开始</button>
          </div>
        </section> : <section className="start-panel">
          <div className="lobby-landscape">
            <div className="lobby-duel" aria-hidden="true">
              <img className="lobby-mage" src={mage} alt="" />
              <img className="lobby-monster" src={monster} alt="" />
            </div>
            <div className="lobby-hero-content">
              <h1>加减法<span>山谷守卫战</span></h1>
              <p className="home-lead">化身法师，答对一题就施法击退妖怪。连续答对，法术特效更强！</p>
              {error && <p className="home-error" role="alert">{error}</p>}
              <button className="primary-button" disabled={starting} onClick={() => void start()}>
                <PlayIcon size={19} weight="fill" aria-hidden="true" />{starting ? '正在准备…' : '开始训练'}
              </button>
            </div>
          </div>
          <dl className="lobby-round-facts">
            <div><dt><StackIcon weight="duotone" aria-hidden="true" />每轮题数</dt><dd>{config.roundSize} 题</dd></div>
            <div><dt><ArrowsLeftRightIcon weight="bold" aria-hidden="true" />运算顺序</dt><dd>加减交替</dd></div>
            <div><dt><StepsIcon weight="bold" aria-hidden="true" />练习重点</dt><dd>进位与退位</dd></div>
          </dl>
        </section>}
      </div>
    </main>
  )
}
