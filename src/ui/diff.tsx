import { Fragment, useEffect, useMemo, useState } from 'react'
import { parseDiff, splitRows, wordDiff, type DiffHunk, type DiffLine, type Piece } from '../diffmodel.ts'
import { highlight, languageFor } from '../highlight.ts'

export type DiffMode = 'unified' | 'split'
export type HunkActions = {
  source: 'worktree' | 'index'
  busy: boolean
  run: (mode: 'stage' | 'unstage' | 'discard', index: number, hunk: string, lines?: number[]) => void
}

const lineLimit = 6000

function Code({ text, language, pieces }: { text: string; language: string | null; pieces?: Piece[] }) {
  const clean = text.replace(/\r$/, '')
  if (pieces) {
    return <>{pieces.map((piece, index) => <span key={index} className={piece.changed ? 'word-changed' : undefined}>{piece.text.replace(/\r$/, '')}</span>)}</>
  }
  if (!clean) return <>{' '}</>
  return <>{highlight(clean, language).map((token, index) => token.kind === 'plain'
    ? <Fragment key={index}>{token.text}</Fragment>
    : <span key={index} className={'tok-' + token.kind}>{token.text}</span>)}</>
}

// Pares de linhas removida/adicionada para destacar as palavras alteradas.
function pairPieces(lines: DiffLine[]) {
  const pieces = new Map<number, Piece[]>()
  for (const row of splitRows(lines)) {
    if (row.left && row.right && row.left !== row.right && row.left.kind === 'del' && row.right.kind === 'add') {
      if (row.left.text.length + row.right.text.length > 600) continue
      const diff = wordDiff(row.left.text, row.right.text)
      const changed = diff.left.filter(piece => piece.changed).reduce((sum, piece) => sum + piece.text.length, 0)
      if (changed > row.left.text.length * 0.7) continue
      pieces.set(row.left.index, diff.left)
      pieces.set(row.right.index, diff.right)
    }
  }
  return pieces
}

function UnifiedHunk({ hunk, language, picked, toggle }: {
  hunk: DiffHunk; language: string | null; picked?: number[]; toggle?: (line: number) => void
}) {
  const pieces = useMemo(() => pairPieces(hunk.lines), [hunk])
  return <div className="diff-table" role="table">
    {hunk.lines.map(line => {
      if (line.kind === 'meta') return <div key={line.index} className="diff-row meta"><span className="ln" /><span className="ln" /><span className="code">{line.text}</span></div>
      const pickable = toggle && (line.kind === 'add' || line.kind === 'del')
      const isPicked = !!picked?.includes(line.index)
      return <div key={line.index} role={pickable ? 'checkbox' : 'row'} aria-checked={pickable ? isPicked : undefined} tabIndex={pickable ? 0 : undefined}
        className={'diff-row ' + line.kind + (pickable ? ' pickable' : '') + (isPicked ? ' picked' : '')}
        onClick={pickable ? () => toggle(line.index) : undefined}
        onKeyDown={pickable ? event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); toggle(line.index) } } : undefined}>
        <span className="ln">{line.old ?? ''}</span><span className="ln">{line.new ?? ''}</span>
        <span className="sign">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span>
        <span className="code"><Code text={line.text} language={language} pieces={pieces.get(line.index)} /></span>
      </div>
    })}
  </div>
}

function SplitHunk({ hunk, language }: { hunk: DiffHunk; language: string | null }) {
  const rows = useMemo(() => splitRows(hunk.lines), [hunk])
  const pieces = useMemo(() => pairPieces(hunk.lines), [hunk])
  const side = (line: DiffLine | null, which: 'left' | 'right') => {
    if (!line) return <><span className="ln" /><span className="code empty" /></>
    const kind = line.kind === 'context' ? 'context' : line.kind
    return <><span className={'ln ' + kind}>{which === 'left' ? line.old : line.new}</span>
      <span className={'code ' + kind}><Code text={line.text} language={language} pieces={pieces.get(line.index)} /></span></>
  }
  return <div className="diff-split" role="table">
    {rows.map((row, index) => <div key={index} className="split-row" role="row">
      {side(row.left, 'left')}{side(row.right, 'right')}
    </div>)}
  </div>
}

export function DiffView({ text, mode, actions, ask, emptyText }: {
  text: string; mode: DiffMode; actions?: HunkActions;
  ask?: (title: string, description: string, run: () => void) => void; emptyText?: string
}) {
  const parsed = useMemo(() => parseDiff(text), [text])
  const [picked, setPicked] = useState<Record<string, number[]>>({})
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  useEffect(() => setPicked({}), [text])
  const truncated = text.endsWith('[Prévia truncada]\n')
  let budget = lineLimit
  if (!parsed.files.length && !parsed.preamble.trim()) return <div className="diff-empty">{emptyText ?? 'Nenhuma diferença neste contexto.'}</div>
  if (!parsed.files.length) return <pre className="diff-plain">{parsed.preamble}</pre>
  return <div className="diff-view">
    {parsed.preamble.trim() && <pre className="commit-message">{parsed.preamble.trim()}</pre>}
    {parsed.files.map((file, fileIndex) => {
      const language = languageFor(file.name)
      const key = fileIndex + ':' + file.name
      const added = file.hunks.reduce((sum, hunk) => sum + hunk.lines.filter(line => line.kind === 'add').length, 0)
      const removed = file.hunks.reduce((sum, hunk) => sum + hunk.lines.filter(line => line.kind === 'del').length, 0)
      const isCollapsed = collapsed[key] ?? (parsed.files.length > 1 && fileIndex >= 25)
      return <section className="diff-file" key={key}>
        <button className="diff-file-header" aria-expanded={!isCollapsed} onClick={() => setCollapsed(state => ({ ...state, [key]: !isCollapsed }))}>
          <span className="chevron">{isCollapsed ? '▸' : '▾'}</span>
          <span className="diff-file-name" title={file.name}>{file.oldName ? file.oldName + ' → ' : ''}{file.name}</span>
          {file.binary ? <span className="badge">binário</span> : <span className="diff-stats"><b className="plus">+{added}</b> <b className="minus">−{removed}</b></span>}
        </button>
        {!isCollapsed && file.hunks.map((hunk, hunkIndex) => {
          if (budget <= 0) return hunkIndex === 0 ? <div key="limit" className="diff-empty">Diff muito grande para exibir por completo.</div> : null
          budget -= hunk.lines.length
          const pickKey = key + ':' + hunkIndex
          const lines = picked[pickKey]
          const count = lines?.length ?? 0
          const unit = count ? (count === 1 ? '1 linha' : count + ' linhas') : 'trecho'
          const usable = actions && parsed.files.length === 1 && !truncated && !file.binary
          return <div className="diff-hunk" key={hunkIndex}>
            <div className="hunk-bar">
              <span className="hunk-header">{hunk.header}</span>
              {usable && <span className="hunk-actions">
                {count > 0 && <button className="plain" onClick={() => setPicked(state => ({ ...state, [pickKey]: [] }))}>Limpar seleção</button>}
                {actions.source === 'worktree' ? <>
                  <button className="plain" disabled={actions.busy} onClick={() => actions.run('stage', hunkIndex, hunk.raw, lines?.length ? lines : undefined)}>Incluir {unit}</button>
                  <button className="plain danger-text" disabled={actions.busy} onClick={() => {
                    const run = () => actions.run('discard', hunkIndex, hunk.raw, lines?.length ? lines : undefined)
                    if (ask) ask('Descartar ' + unit, (count ? 'As linhas escolhidas' : 'O trecho') + ' voltarão à versão do stage. Esta ação pode ser desfeita com Ctrl+Z.', run)
                    else run()
                  }}>Descartar {unit}</button>
                </> : <button className="plain" disabled={actions.busy} onClick={() => actions.run('unstage', hunkIndex, hunk.raw, lines?.length ? lines : undefined)}>Retirar {unit}</button>}
              </span>}
            </div>
            {mode === 'split'
              ? <SplitHunk hunk={hunk} language={language} />
              : <UnifiedHunk hunk={hunk} language={language} picked={lines}
                toggle={usable ? line => setPicked(state => {
                  const list = state[pickKey] ?? []
                  return { ...state, [pickKey]: list.includes(line) ? list.filter(item => item !== line) : [...list, line].sort((a, b) => a - b) }
                }) : undefined} />}
          </div>
        })}
      </section>
    })}
    {truncated && <div className="diff-empty">Prévia truncada pelo tamanho. As ações por trecho ficam desativadas.</div>}
  </div>
}
