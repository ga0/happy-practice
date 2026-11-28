import { useEffect, useRef, useState } from 'react'
import { DownloadSimpleIcon, GearSixIcon, TrashIcon, UploadSimpleIcon, XIcon } from '@phosphor-icons/react'
import { config } from './domain/config.ts'
import { BackupError } from './domain/historyBackup.ts'
import { importHistory, loadHistory } from './storage.ts'

export function ParentSettings({ onClear, onImported }: { onClear: () => Promise<void>; onImported: () => void }) {
  const [exportState, setExportState] = useState<'idle' | 'working' | 'done' | 'error'>('idle')
  const [importStatus, setImportStatus] = useState<{ state: 'idle' | 'working' | 'done' | 'error'; message: string }>({ state: 'idle', message: '' })
  const [clearState, setClearState] = useState<'idle' | 'confirm' | 'working' | 'done' | 'error'>('idle')
  const dialog = useRef<HTMLDialogElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const clearButton = useRef<HTMLButtonElement>(null)
  const backupInput = useRef<HTMLInputElement>(null)
  const transferring = exportState === 'working' || importStatus.state === 'working'
  const confirming = clearState === 'confirm' || clearState === 'working' || clearState === 'error'

  useEffect(() => {
    if (clearState === 'confirm' || clearState === 'error') cancelButton.current?.focus()
    else if (clearState === 'done') closeButton.current?.focus()
  }, [clearState])

  function open() {
    setClearState('idle')
    if (exportState !== 'working') setExportState('idle')
    if (importStatus.state !== 'working') setImportStatus({ state: 'idle', message: '' })
    dialog.current?.showModal()
  }

  function cancelClear() {
    setClearState('idle')
    requestAnimationFrame(() => clearButton.current?.focus())
  }

  async function exportHistory() {
    setExportState('working')
    try {
      const data = await loadHistory()
      data.attempts.sort((a, b) => (a.activity.confirmedAt ?? 0) - (b.activity.confirmedAt ?? 0))
      data.presentations.sort((a, b) => (a.activity.shownAt ?? 0) - (b.activity.shownAt ?? 0))
      const file = new Blob([JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), config, ...data }, null, 2)],
        { type: 'application/json' })
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
      link.href = url
      link.download = `数学专项训练-${date}.json`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
      setExportState('done')
    } catch {
      setExportState('error')
    }
  }

  async function restoreHistory(file: File) {
    setImportStatus({ state: 'working', message: '' })
    setExportState('idle')
    try {
      const result = await importHistory(await file.text())
      const message = result.rounds || result.presentations || result.attempts || result.updated
        ? `导入完成，新增 ${result.rounds} 轮、${result.attempts} 条作答${result.updated ? '，并补全了已有训练进度' : ''}。`
        : '没有需要新增的记录。'
      setImportStatus({ state: 'done', message })
      onImported()
    } catch (error) {
      setImportStatus({
        state: 'error',
        message: error instanceof BackupError ? error.message : '导入失败，已有记录仍保留。请重试。',
      })
    }
  }

  async function confirmClear() {
    if (clearState !== 'confirm' && clearState !== 'error') return
    setClearState('working')
    try {
      await onClear()
      setExportState('idle')
      setImportStatus({ state: 'idle', message: '' })
      setClearState('done')
    } catch {
      setClearState('error')
    }
  }

  return (
    <>
      <button className="stats-nav-button" onClick={open}><GearSixIcon size={19} />设置</button>
      <dialog className="settings-dialog" ref={dialog} role={confirming ? 'alertdialog' : undefined}
        aria-labelledby="settings-title" aria-describedby={confirming ? 'clear-description' : undefined}
        onCancel={event => {
          if (!confirming) return
          event.preventDefault()
          if (clearState !== 'working') cancelClear()
        }}>
        {confirming ? <>
          <h2 id="settings-title">确认清空练习记录？</h2>
          <p id="clear-description">此浏览器为当前网页保存的全部练习记录都会删除。统计和速度奖励基准将从新作答重新累计。删除后无法恢复。</p>
          {clearState === 'error' && <p className="settings-error" role="alert">清空失败，原始记录仍然保留。请重试。</p>}
          <div className="clear-actions">
            <button className="stats-nav-button" ref={cancelButton} disabled={clearState === 'working'} onClick={cancelClear}>取消</button>
            <button className="clear-button clear-confirm" disabled={clearState === 'working'} onClick={() => void confirmClear()}>
              {clearState === 'working' ? '正在清空…' : '确认清空'}
            </button>
          </div>
        </> : <>
          <div className="settings-heading"><h2 id="settings-title">设置</h2>
            <button className="stats-nav-button" ref={closeButton} aria-label="关闭设置" onClick={() => dialog.current?.close()}>
              <XIcon size={22} />
            </button>
          </div>
          <p>记录保存在当前浏览器。导入备份 JSON 会合并已有记录，并跳过重复作答。</p>
          <div className="backup-actions">
            <button className="export-button" onClick={() => void exportHistory()} disabled={transferring}>
              <DownloadSimpleIcon size={21} weight="bold" />{exportState === 'working' ? '正在导出…' : '导出原始记录'}
            </button>
            <button className="stats-nav-button import-button" onClick={() => backupInput.current?.click()} disabled={transferring}>
              <UploadSimpleIcon size={21} weight="bold" />{importStatus.state === 'working' ? '正在导入…' : '导入练习记录'}
            </button>
            <input type="file" accept=".json,application/json" ref={backupInput} hidden
              onChange={event => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (file) void restoreHistory(file)
              }} />
          </div>
          {exportState === 'done' && <p role="status">已请求保存 JSON 文件。</p>}
          {exportState === 'error' && <p className="settings-error" role="alert">导出失败，请重试。</p>}
          {importStatus.state === 'done' && <p role="status">{importStatus.message}</p>}
          {importStatus.state === 'error' && <p className="settings-error" role="alert">{importStatus.message}</p>}
          <div className="settings-clear">
            <button className="clear-button" ref={clearButton} disabled={transferring} onClick={() => setClearState('confirm')}>
              <TrashIcon size={19} aria-hidden="true" />清空练习记录
            </button>
            {clearState === 'done' && <p role="status">练习记录已清空。</p>}
          </div>
        </>}
      </dialog>
    </>
  )
}
