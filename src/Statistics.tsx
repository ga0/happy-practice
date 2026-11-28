import { useEffect, useMemo, useRef, useState } from 'react'
import { CaretLeftIcon, ChartBarIcon, ClockCounterClockwiseIcon } from '@phosphor-icons/react'
import { ParentSettings } from './ParentSettings.tsx'
import { RoundHistory } from './RoundHistory.tsx'
import { config } from './domain/config.ts'
import { digits, heatmapRows, symbol } from './domain/math.ts'
import { countAnswers, factSummaries, recentHistory, regroupSummary, relatedWholeSummary, summarize } from './domain/stats.ts'
import type { Attempt, History, Operation } from './domain/types.ts'

const operations = { add: '加法', sub: '减法' }
const seconds = (value: number | null) => value === null ? '—' : `${(value / 1000).toFixed(1)} 秒`
const compactSeconds = (value: number) => `${(value / 1000).toFixed(1)}秒`
const emptySummary = summarize([])

function percent(value: number | null) {
  if (value === null) return '—'
  if (value > 0.999 && value < 1) return '>99.9%'
  if (value > 0 && value < 0.001) return '<0.1%'
  return `${Math.round(value * 1000) / 10}%`
}

function cellColor(ratio: number, metric: 'accuracy' | 'speed') {
  const from = metric === 'accuracy' ? [247, 203, 161] : [233, 242, 249]
  const to = metric === 'accuracy' ? [179, 224, 204] : [92, 163, 200]
  const rgb = from.map((component, index) => Math.round(component + (to[index] - component) * ratio))
  return `rgb(${rgb.join(',')})`
}

function RegroupCard({ operation, attempts }: { operation: Operation; attempts: Attempt[] }) {
  const [open, setOpen] = useState(false)
  const heading = operation === 'add' ? '进位加法' : '退位减法'
  const summary = regroupSummary(attempts, operation)
  const steps = attempts.filter(({ question }) => question.operation === operation && question.kind === 'step')
    .sort((a, b) => (b.activity.confirmedAt ?? 0) - (a.activity.confirmedAt ?? 0))
  return (
    <article className="regroup-card">
      <h2>{heading}</h2>
      <div className="regroup-main">
        <strong>{percent(summary.accuracy)}</strong>
        <div>{summary.amount ? <b>答对 {summary.correct} / {summary.amount} 题</b> : <b>暂无作答</b>}
          <span>正确整题速度 {seconds(summary.medianMs)}</span></div>
      </div>
      <div className="regroup-caption">
        <span>整题 · 无提示首次作答</span>
        {steps.length > 0 && <button className="stats-text-button" aria-expanded={open} onClick={() => setOpen(!open)}>步骤题详情</button>}
      </div>
      {open && steps.length > 0 && <div className="step-results">
        <p>以下题目已给出个位结果，只问十位。</p>
        <ul>{steps.map(({ id, question, raw, correct }) => <li key={id}>
          {question.left} {symbol(operation)} {question.right}，{operation === 'add' ? '个位相加' : '退位后个位相减'}得 {question.exposure.intermediate}。
          十位作答 {raw}，{correct ? '答对' : `正确结果为 ${question.answer}`}。
        </li>)}</ul>
      </div>}
    </article>
  )
}

interface Props {
  history: History | null
  error: string
  reload: () => void
  onBack: () => void
  onClear: () => Promise<void>
}

export function Statistics({ history, error, reload, onBack, onClear }: Props) {
  const [showRecords, setShowRecords] = useState(false)
  const [operation, setOperation] = useState<Operation>('add')
  const [metric, setMetric] = useState<'accuracy' | 'speed'>('accuracy')
  const [selection, setSelection] = useState<{ key: string; left: number; right: number } | null>(null)
  const detail = useRef<HTMLElement>(null)
  const totals = useMemo(() => history ? countAnswers(history.attempts) : null, [history])
  const windowed = useMemo(() => history ? recentHistory(history.rounds, history.attempts) : { rounds: [], attempts: [] }, [history])
  const grouped = useMemo(() => factSummaries(windowed.attempts), [windowed])
  const rows = useMemo(() => heatmapRows(operation), [operation])
  const active = windowed.rounds.filter(round => round.status === 'active').length
  const selectedSummary = selection ? grouped.get(selection.key) ?? emptySummary : null
  const related = selection ? relatedWholeSummary(windowed.attempts, selection.key) : null
  useEffect(() => { if (selection) detail.current?.scrollIntoView({ block: 'nearest' }) }, [selection])

  function changeOperation(next: Operation) {
    setOperation(next)
    setSelection(null)
  }

  return (
    <main className="stats-page">
      <div className="stats-shell">
        <nav className="stats-nav" aria-label="统计">
          <button className="stats-nav-button" onClick={onBack}><CaretLeftIcon size={18} weight="bold" />返回训练</button>
          <div className="stats-nav-actions">
            <button className="stats-nav-button" onClick={() => { setShowRecords(!showRecords); window.scrollTo(0, 0) }}>
              {showRecords ? <><ChartBarIcon size={19} />查看热力图</> : <><ClockCounterClockwiseIcon size={19} />练习记录</>}
            </button>
            <ParentSettings onClear={async () => { await onClear(); setSelection(null) }} onImported={reload} />
          </div>
        </nav>
        {error && <div className="stats-error" role="alert">{error} <button className="stats-text-button" onClick={reload}>重试</button></div>}
        {showRecords && <RoundHistory history={history} failed={Boolean(error)} />}
        <div hidden={showRecords}>
        <section className="answer-totals" aria-labelledby="answer-totals-title">
          <div>
            <h2 id="answer-totals-title">累计作答</h2>
            <p>含常规练习和错题专项</p>
          </div>
          <dl>
            <div><dt>总正确率</dt><dd>{percent(totals?.accuracy ?? null)}</dd></div>
            <div><dt>答对</dt><dd>{totals?.correct ?? '—'}</dd></div>
            <div><dt>答错</dt><dd>{totals?.wrong ?? '—'}</dd></div>
          </dl>
        </section>
        <header className="stats-heading">
          <div>
            <h1>{operations[operation]}练习热力图</h1>
            <p>每格统计一道基础算式的无提示首次作答。</p>
          </div>
          <div className="history-status">
            <strong>最近 {config.historyRounds} 轮常规练习</strong>
            <span>{history ? `已统计 ${windowed.rounds.length} 轮${active ? `，${active} 轮进行中` : ''}` : error ? '记录暂未载入' : '正在读取记录'}</span>
          </div>
        </header>
        <div className="operation-tabs" role="group" aria-label="统计运算">
          <button aria-pressed={operation === 'add'} onClick={() => changeOperation('add')}>加法</button>
          <button aria-pressed={operation === 'sub'} onClick={() => changeOperation('sub')}>减法</button>
        </div>
        <section className="heat-card" aria-label="基础算式统计">
          <div className="heat-toolbar">
            <div className="metric-tabs" role="group" aria-label="热力图指标">
              <button aria-pressed={metric === 'accuracy'} onClick={() => setMetric('accuracy')}>正确率</button>
              <button aria-pressed={metric === 'speed'} onClick={() => setMetric('speed')}>速度</button>
            </div>
            <p>点格子查看次数与用时</p>
          </div>
          <div className={`heat-scroll${operation === 'sub' ? ' heat-scroll-sub' : ''}`} tabIndex={0} aria-label="可滚动热力图">
            <table className="heat-grid" aria-label={`${operations[operation]}基础事实${metric === 'accuracy' ? '正确率' : '速度'}`}>
              <thead><tr><th scope="col">{symbol(operation)}</th>{digits.map(right => <th scope="col" key={right}>{right}</th>)}</tr></thead>
              <tbody>
                {rows.map((row, left) => <tr key={left}><th scope="row">{left}</th>
                  {row.map((key, right) => {
                    if (key === null) return <td className="unused" key={right} />
                    const summary = grouped.get(key) ?? emptySummary
                    const value = metric === 'accuracy' ? summary.accuracy : summary.medianMs
                    const sampleCount = metric === 'accuracy' ? summary.amount : summary.speedAmount
                    const few = sampleCount > 0 && sampleCount < config.fewSamples
                    const ratio = metric === 'accuracy' ? value ?? 0 : 1 - Math.min(1, (value ?? 0) / 10_000)
                    const label = value === null ? '—' : metric === 'accuracy' ? percent(value) : compactSeconds(value)
                    const spokenLabel = value === null ? '无样本' : label
                    return <td key={right}><button
                      className={`heat-cell${few ? ' few' : ''}${value === null ? ' empty' : ''}`}
                      type="button" aria-pressed={selection?.key === key}
                      aria-label={`${left} ${symbol(operation)} ${right}，${spokenLabel}${few ? '，样本少' : ''}`}
                      style={value !== null && !few ? { backgroundColor: cellColor(ratio, metric) } : undefined}
                      onClick={() => setSelection(selection?.key === key ? null : { key, left, right })}
                    >{label}{few && <small>样本少</small>}</button></td>
                  })}
                </tr>)}
              </tbody>
            </table>
          </div>
          <div className="heat-legend" aria-label={metric === 'accuracy' ? '正确率色阶' : '速度色阶'}>
            <div className="legend-scale"><span>{metric === 'accuracy' ? '0%' : '0 秒'}</span>
              <span className={`legend-ramp ${metric}`} aria-hidden="true" />
              <span>{metric === 'accuracy' ? '100%' : '10 秒及以上'}</span></div>
            <span className="legend-key"><i className="legend-empty" />无样本</span>
            <span className="legend-key"><i className="legend-few" />样本少（少于 {config.fewSamples} 条）</span>
          </div>
          {selection && selectedSummary && related && <section className="fact-detail" ref={detail}
            aria-label={`${selection.left} ${symbol(operation)} ${selection.right} 的详情`}>
            <div className="detail-title">
              <h2>{selection.left} {symbol(operation)} {selection.right}</h2>
              {operation === 'add' && selection.left !== selection.right && <span>与 {selection.right} + {selection.left} 合并统计</span>}
            </div>
            <div className="detail-metrics">
              <div><span>无提示首次答对</span><b>{selectedSummary.amount ? `${selectedSummary.correct} / ${selectedSummary.amount} 次` : '暂无样本'}</b></div>
              <div><span>速度中位数</span><b>{seconds(selectedSummary.medianMs)}</b></div>
              <div><span>样本来源</span><b>{selectedSummary.roundCount} 轮</b></div>
              <div><span>出题目的</span><b>覆盖 {selectedSummary.coverage} · 诊断 {selectedSummary.diagnosis}</b></div>
            </div>
            <details className="related-details">
              <summary>包含此组合的整题</summary>
              <p>{related.amount ? `答对 ${related.correct} / ${related.amount} 题，速度中位数 ${seconds(related.medianMs)}。` : '暂无关联整题作答。'} 这部分单独统计。</p>
            </details>
          </section>}
        </section>
        <div className="regroup-grid">
          <RegroupCard operation="add" attempts={windowed.attempts} />
          <RegroupCard operation="sub" attempts={windowed.attempts} />
        </div>
        <p className="stats-footnote">速度按正确、无中断的作答计算，包含看题和输入时间。</p>
        </div>
      </div>
    </main>
  )
}
