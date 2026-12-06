import { useEffect, useMemo, useRef, useState } from 'react'
import type { BlameLine, Commit, Repository } from '../contracts.ts'
import { highlight, languageFor } from '../highlight.ts'
import { hue, relativeDate } from '../shared.ts'
import { Avatar, Icon } from './common.tsx'
import { DiffView, type DiffMode } from './diff.tsx'
import { Splitter, usePaneSize } from './menu.tsx'

const blameHeight = 20

function BlameView({ lines, file, openCommit }: { lines: BlameLine[]; file: string; openCommit: (oid: string) => void }) {
  const viewport = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState(0)
  const [visible, setVisible] = useState(600)
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(() => setVisible(element.clientHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const language = languageFor(file)
  const start = Math.max(0, Math.floor(scroll / blameHeight) - 10)
  const end = Math.min(lines.length, start + Math.ceil(visible / blameHeight) + 20)
  return <div className="blame-scroll" ref={viewport} onScroll={event => setScroll(event.currentTarget.scrollTop)}>
    <div style={{ height: lines.length * blameHeight, position: 'relative' }}>
      <div style={{ position: 'absolute', insetInline: 0, top: start * blameHeight }}>
        {lines.slice(start, end).map((line, offset) => {
          const index = start + offset
          const first = index === 0 || lines[index - 1].oid !== line.oid
          return <div className={'blame-row' + (first ? ' first' : '')} key={index} style={{ height: blameHeight }}>
            <span className="blame-bar" style={{ background: `hsl(${hue(line.oid)} 55% 52%)` }} />
            <button className="blame-meta plain" title={line.summary + '\n' + line.author + ' · ' + line.date.slice(0, 10)} onClick={() => openCommit(line.oid)}>
              {first ? <><span className="mono">{line.oid.slice(0, 7)}</span> <span className="blame-author">{line.author}</span> <span className="blame-date">{relativeDate(line.date)}</span></> : ''}
            </button>
            <span className="ln">{line.line}</span>
            <span className="code">{highlight(line.content.replace(/\r$/, ''), language).map((token, tokenIndex) =>
              <span key={tokenIndex} className={token.kind === 'plain' ? undefined : 'tok-' + token.kind}>{token.text}</span>)}</span>
          </div>
        })}
      </div>
    </div>
  </div>
}

export function FilesView({ repo, revision, mode, initial }: { repo: Repository; revision: number; mode: DiffMode; initial?: string | null }) {
  const [files, setFiles] = useState<string[] | null>(null)
  const [filter, setFilter] = useState('')
  const [file, setFile] = useState<string | null>(initial ?? null)
  const [tab, setTab] = useState<'history' | 'blame'>('history')
  const [log, setLog] = useState<Commit[] | null>(null)
  const [blame, setBlame] = useState<BlameLine[] | null>(null)
  const [commit, setCommit] = useState<string | null>(null)
  const [diff, setDiff] = useState<string | null>(null)
  const [failure, setFailure] = useState('')
  const wanted = useRef<string | null>(null)
  const [listWidth, setListWidth, resetList] = usePaneSize('files', 250, 160, 640)
  const [logWidth, setLogWidth, resetLog] = usePaneSize('fileLog', 280, 180, 720)
  useEffect(() => { if (initial) { setFile(initial); setTab('history') } }, [initial])
  useEffect(() => {
    window.marco.files(repo.path).then(result => result.ok ? setFiles(result.value) : setFailure(result.message))
      .catch(() => setFailure('Não foi possível listar os arquivos.'))
  }, [repo.path, revision])
  useEffect(() => {
    if (!file) return
    let stale = false
    setLog(null); setBlame(null); setCommit(null); setDiff(null); setFailure('')
    const request = tab === 'history' ? window.marco.fileLog(repo.path, file).then(result => {
      if (stale) return
      if (!result.ok) { setFailure(result.message); return }
      setLog(result.value)
      const target = result.value.find(item => item.oid === wanted.current) ?? result.value[0]
      wanted.current = null
      if (target) setCommit(target.oid)
    }) : window.marco.blame(repo.path, file, null).then(result => {
      if (stale) return
      if (result.ok) setBlame(result.value)
      else setFailure(result.message)
    })
    request.catch(() => { if (!stale) setFailure('Não foi possível consultar o arquivo.') })
    return () => { stale = true }
  }, [repo.path, file, tab, revision])
  useEffect(() => {
    if (!file || !commit) return
    let stale = false
    setDiff(null)
    window.marco.diff(repo.path, { source: 'fileCommit', oid: commit, path: file }).then(result => {
      if (!stale) setDiff(result.ok ? result.value : '')
      if (!stale && !result.ok) setFailure(result.message)
    }).catch(() => { if (!stale) setDiff('') })
    return () => { stale = true }
  }, [repo.path, file, commit])
  const shown = useMemo(() => {
    const search = filter.trim().toLowerCase()
    return (files ?? []).filter(name => !search || name.toLowerCase().includes(search)).slice(0, 400)
  }, [files, filter])

  if (repo.kind === 'bare') return <div className="no-changes">Repositórios bare não têm arquivos de trabalho.</div>
  return <div className="files-view" style={{ gridTemplateColumns: `min(${listWidth}px, 45%) 6px minmax(0, 1fr)` }}>
    <aside className="files-list">
      <input type="search" placeholder="Procurar arquivo" aria-label="Procurar arquivo" value={filter} onChange={event => setFilter(event.target.value)} />
      <div className="files-scroll">
        {!files && <p className="list-note">Carregando…</p>}
        {shown.map(name => {
          const parts = name.split('/')
          const base = parts.pop()
          return <button key={name} className="file-entry" aria-pressed={file === name} title={name} onClick={() => setFile(name)}>
            <Icon name="file" size={14} /><span><strong>{base}</strong><small>{parts.join('/')}</small></span>
          </button>
        })}
        {files && files.length > 0 && shown.length === 400 && <p className="list-note">Refine a busca para ver mais arquivos.</p>}
        {files && !files.length && <p className="list-note">Nenhum arquivo rastreado.</p>}
      </div>
    </aside>
    <Splitter label="Largura da lista de arquivos" value={listWidth} change={setListWidth} reset={resetList} />
    <section className="files-detail">
      {!file ? <div className="no-changes">Escolha um arquivo para ver o histórico e o blame.</div> : <>
        <div className="changes-heading">
          <h2 className="mono" title={file}>{file}</h2>
          <div className="segmented" role="group" aria-label="Modo">
            <button aria-pressed={tab === 'history'} onClick={() => setTab('history')}><Icon name="history" size={14} /> Histórico</button>
            <button aria-pressed={tab === 'blame'} onClick={() => setTab('blame')}><Icon name="commit" size={14} /> Blame</button>
          </div>
        </div>
        {failure && <div className="alert" role="alert">{failure}</div>}
        {tab === 'history' ? <div className="file-history" style={{ gridTemplateColumns: `min(${logWidth}px, 55%) 6px minmax(0, 1fr)` }}>
          <div className="file-commits">
            {!log && !failure && <p className="list-note">Carregando histórico…</p>}
            {log?.map(item => <button key={item.oid} className="file-commit" aria-pressed={commit === item.oid} onClick={() => setCommit(item.oid)}>
              <Avatar name={item.author} email={item.email} size={24} />
              <span><strong>{item.subject || '(sem mensagem)'}</strong><small>{item.author} · {relativeDate(item.date)} · <span className="mono">{item.oid.slice(0, 7)}</span></small></span>
            </button>)}
            {log && !log.length && <p className="list-note">Sem commits para este arquivo.</p>}
          </div>
          <Splitter label="Largura da lista de commits do arquivo" value={logWidth} change={setLogWidth} reset={resetLog} />
          <div className="file-diff">{diff === null ? <div className="diff-empty">{commit ? 'Carregando…' : ''}</div> : <DiffView text={diff} mode={mode} />}</div>
        </div> : blame ? <BlameView lines={blame} file={file} openCommit={oid => { wanted.current = oid; setTab('history') }} />
          : !failure && <p className="list-note">Calculando blame…</p>}
      </>}
    </section>
  </div>
}
