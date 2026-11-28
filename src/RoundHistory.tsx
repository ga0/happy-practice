import { useMemo, useState } from 'react'
import { roundRecords } from './domain/roundHistory.ts'
import type { History } from './domain/types.ts'
import './round-history.css'

const pageSize = 20
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
})
const statusLabels = {
  active: '进行中', completed: '已完成', ended: '提前结束', interrupted: '已中断',
}

export function RoundHistory({ history, failed }: { history: History | null; failed: boolean }) {
  const [visible, setVisible] = useState(pageSize)
  const records = useMemo(() => history ? roundRecords(history) : [], [history])

  return (
    <section aria-labelledby="round-history-title">
      <header className="stats-heading">
        <h1 id="round-history-title">练习记录</h1>
        {history && <div className="history-status"><strong>共 {records.length} 轮</strong></div>}
      </header>
      {records.length > 0 ? <div className="round-history-card">
        <table className="round-history-table" aria-labelledby="round-history-title">
          <thead><tr>
            <th scope="col">练习时间</th>
            <th scope="col">答对</th>
            <th scope="col">答错</th>
          </tr></thead>
          <tbody>
            {records.slice(0, visible).map(({ round, correct, wrong, skipped }) => <tr key={round.id}>
              <th scope="row">
                <time className="round-history-time" dateTime={new Date(round.startedAt).toISOString()}>
                  <span>{dateFormat.format(round.startedAt)}</span>
                  <span>{timeFormat.format(round.startedAt)}</span>
                </time>
                <span className="round-history-meta">
                  第 {round.sequence} 轮 · {round.mode === 'review' ? '错题专项 · ' : ''}{statusLabels[round.status]}{skipped > 0 ? ` · 跳过 ${skipped} 题` : ''}
                </span>
              </th>
              <td className="round-history-correct">{correct}</td>
              <td className="round-history-wrong">{wrong}</td>
            </tr>)}
          </tbody>
        </table>
        {visible < records.length && <div className="round-history-more">
          <button className="stats-nav-button" onClick={() => setVisible(current => current + pageSize)}>查看更多</button>
        </div>}
      </div> : history ? <p className="round-history-card round-history-empty">完成一轮或提交后结束练习，即可在这里查看答对和答错的题数。</p>
        : !failed && <p className="round-history-card round-history-empty" role="status">正在读取练习记录</p>}
    </section>
  )
}
