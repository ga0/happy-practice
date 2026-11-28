import { useMemo } from 'react'
import { CaretLeftIcon } from '@phosphor-icons/react'
import { equationTerms, symbol } from './domain/math.ts'
import { masteryStreak, mistakeEntries } from './domain/mistakes.ts'
import type { History } from './domain/types.ts'
import './mistake-book.css'

interface Props {
  history: History | null
  error: string
  starting: boolean
  onBack: () => void
  onStart: () => void
  reload: () => void
}

export function MistakeBook({ history, error, starting, onBack, onStart, reload }: Props) {
  const entries = useMemo(() => history ? mistakeEntries(history) : [], [history])
  return (
    <main className="stats-page">
      <div className="stats-shell mistake-book">
        <nav className="stats-nav" aria-label="错题本">
          <button className="stats-nav-button" disabled={starting} onClick={onBack}>
            <CaretLeftIcon size={18} weight="bold" />返回训练
          </button>
        </nav>
        <header className="stats-heading mistake-book-heading">
          <div>
            <h1 id="mistake-book-title">错题本</h1>
            <p>每道题在专项中连续答对 {masteryStreak} 次后移出，可以随时停止。</p>
          </div>
          {history && <div className="history-status"><strong>共 {entries.length} 道错题</strong></div>}
        </header>
        <button className="export-button mistake-book-start" disabled={!entries.length || starting} onClick={onStart}>
          {starting ? '正在准备…' : '开始错题专项'}
        </button>
        {error && <div className="stats-error" role="alert">{error} <button className="stats-text-button" onClick={reload}>重试</button></div>}
        {entries.length > 0
          ? <div className="mistake-book-table-wrap">
            <table className="mistake-book-table" aria-label="错题本明细">
              <thead><tr>
                <th scope="col">题目</th>
                <th scope="col">最近错答</th>
                <th scope="col">正确答案</th>
                <th scope="col">答错次数</th>
                <th scope="col">专项连对</th>
              </tr></thead>
              <tbody>{entries.map(({ key, question, lastWrong, wrongCount, streak }) => {
                const operator = symbol(question.operation)
                return <tr key={key}>
                  <th scope="row">
                    <span>{equationTerms(question).join(` ${operator} `)}</span>
                    {question.kind === 'step' && <small>{question.left} {operator} {question.right} 的十位题</small>}
                  </th>
                  <td className="mistake-book-wrong">{lastWrong.raw}</td>
                  <td className="mistake-book-correct">{question.answer}</td>
                  <td>{wrongCount}</td>
                  <td className="mistake-book-streak">{streak} / {masteryStreak}</td>
                </tr>
              })}</tbody>
            </table>
          </div>
          : <p className="mistake-book-empty" role="status">
            {history ? '错题本目前是空的。' : error ? '暂时无法读取错题。' : '正在读取错题…'}
          </p>}
      </div>
    </main>
  )
}
