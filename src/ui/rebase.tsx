import { useEffect, useState } from 'react'
import type { Action, RangeCommit, RebaseStep, Repository } from '../contracts.ts'
import { Modal } from './common.tsx'

type Row = RangeCommit & { action: RebaseStep['action']; text: string }
const actions: [RebaseStep['action'], string][] = [
  ['pick', 'Manter'], ['reword', 'Editar mensagem'], ['squash', 'Juntar (squash)'], ['fixup', 'Juntar sem mensagem'], ['drop', 'Remover'],
]

export function RebaseDialog({ repo, base, close, act }: { repo: Repository; base: string; close: () => void; act: (action: Action) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [failure, setFailure] = useState('')
  useEffect(() => {
    window.marco.commitRange(repo.path, base).then(result => {
      if (!result.ok) { setFailure(result.message); return }
      // Exibido do mais novo para o mais antigo, como no grafo.
      setRows(result.value.map(commit => ({ ...commit, action: 'pick' as const, text: commit.message })).reverse())
    }).catch(() => setFailure('Não foi possível ler os commits.'))
  }, [repo.path, base])
  const move = (index: number, delta: number) => setRows(list => {
    if (!list) return list
    const target = index + delta
    if (target < 0 || target >= list.length) return list
    const next = [...list]
    ;[next[index], next[target]] = [next[target], next[index]]
    return next
  })
  const update = (index: number, change: Partial<Row>) => setRows(list => list && list.map((row, position) => position === index ? { ...row, ...change } : row))
  const ordered = rows ? [...rows].reverse() : []
  const kept = ordered.filter(row => row.action !== 'drop')
  const problem = !rows ? '' : rows.some(row => row.merge) ? 'O intervalo contém commits de merge; só histórico linear é aceito.'
    : !kept.length ? 'Mantenha ao menos um commit.'
    : kept[0].action === 'squash' || kept[0].action === 'fixup' ? 'O commit mais antigo mantido não pode ser juntado a um anterior.'
    : ordered.some(row => (row.action === 'reword' || row.action === 'squash') && !row.text.trim()) ? 'Escreva a mensagem dos commits editados.' : ''
  const submit = () => {
    if (!rows || problem) return
    const steps: RebaseStep[] = ordered.map(row => row.action === 'reword' || row.action === 'squash'
      ? { oid: row.oid, action: row.action, message: row.text.trim() } : { oid: row.oid, action: row.action })
    close()
    act({ type: 'interactiveRebase', base, steps })
  }
  return <Modal label="Rebase interativo" close={close} wide>
    <div className="prompt rebase-dialog">
      <h2>Rebase interativo</h2>
      <p>Reorganize os commits de <strong>{repo.branch}</strong> depois de <span className="mono">{base.slice(0, 10)}</span>. O mais novo fica no topo. Ctrl+Z desfaz o rebase inteiro.</p>
      {failure && <div className="alert" role="alert">{failure}</div>}
      {!rows && !failure && <p>Carregando commits…</p>}
      {rows && <ol className="rebase-list">
        {rows.map((row, index) => <li key={row.oid} className={'rebase-row action-' + row.action}>
          <div className="rebase-line">
            <span className="rebase-order">
              <button className="plain icon-button" aria-label="Mover para cima" disabled={index === 0} onClick={() => move(index, -1)}>▲</button>
              <button className="plain icon-button" aria-label="Mover para baixo" disabled={index === rows.length - 1} onClick={() => move(index, 1)}>▼</button>
            </span>
            <select aria-label={'Ação para ' + row.subject} value={row.action} onChange={event => update(index, { action: event.target.value as RebaseStep['action'] })}>
              {actions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <span className="mono">{row.oid.slice(0, 8)}</span>
            <span className="rebase-subject" title={row.message}>{row.subject}</span>
            {row.merge && <span className="status danger">merge</span>}
          </div>
          {(row.action === 'reword' || row.action === 'squash') && <textarea rows={3} aria-label={'Mensagem de ' + row.subject} value={row.text}
            placeholder={row.action === 'squash' ? 'Mensagem do commit combinado' : 'Nova mensagem'}
            onChange={event => update(index, { text: event.target.value })} />}
        </li>)}
      </ol>}
      {problem && <p className="hint danger-text">{problem}</p>}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={close}>Cancelar</button>
        <button className="primary" disabled={!rows || !!problem} onClick={submit}>Iniciar rebase</button>
      </div>
    </div>
  </Modal>
}
