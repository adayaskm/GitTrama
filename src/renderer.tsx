import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type {
  Action, Change, Commit, DiffQuery, MarcoApi, Overview, Recent, Ref, RemoteProgress, Repository, Result, SearchMode, UndoState,
} from './contracts.ts'
import { branchMime, CommitGraph } from './graph.tsx'
import { Reviews } from './reviews.tsx'
import { relativeDate } from './shared.ts'
import { Avatar, Icon, Prompt, type PromptSpec } from './ui/common.tsx'
import { DiffView, type DiffMode } from './ui/diff.tsx'
import { FilesView } from './ui/files.tsx'
import { MergeEditor } from './ui/merge.tsx'
import { ContextMenu, Splitter, usePaneSize, type MenuItem, type MenuState } from './ui/menu.tsx'
import { CloneDialog, CommandPalette, type Command } from './ui/palette.tsx'
import { RebaseDialog } from './ui/rebase.tsx'
import './renderer.css'

declare global {
  interface Window { marco: MarcoApi }
}

const kinds = { worktree: 'Repositório local', 'linked-worktree': 'Worktree vinculada', bare: 'Repositório bare' }
const statusNames: Record<string, string> = {
  '.': '', M: 'Modificado', A: 'Adicionado', D: 'Excluído', R: 'Renomeado',
  C: 'Copiado', T: 'Tipo alterado', U: 'Conflito', '?': 'Novo',
}
const views = [
  { key: 'history', label: 'Histórico', icon: 'history' },
  { key: 'changes', label: 'Alterações', icon: 'changes' },
  { key: 'files', label: 'Arquivos', icon: 'file' },
  { key: 'stash', label: 'Stash', icon: 'stash' },
  { key: 'worktrees', label: 'Worktrees', icon: 'tree' },
  { key: 'network', label: 'Remotos', icon: 'cloud' },
  { key: 'reviews', label: 'Revisões', icon: 'review' },
] as const
type View = typeof views[number]['key']
type Theme = 'system' | 'light' | 'dark'
type Ask = (spec: PromptSpec) => void
type Act = (action: Action) => Promise<boolean>

// Sinais enviados pelos atalhos globais para a visão do repositório.
const signal = (name: 'search' | 'commit') => window.dispatchEvent(new CustomEvent('gittrama', { detail: name }))
function useSignal(name: string, handler: () => void) {
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => {
    const listener = (event: Event) => { if ((event as CustomEvent).detail === name) latest.current() }
    window.addEventListener('gittrama', listener)
    return () => window.removeEventListener('gittrama', listener)
  }, [name])
}

function stored<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  const value = localStorage.getItem(key) as T | null
  return value && allowed.includes(value) ? value : fallback
}

function StatusBadge({ code }: { code: string }) {
  if (code === '.') return null
  const tone = code === 'D' || code === 'U' ? 'danger' : code === 'A' || code === '?' ? 'good' : code === 'R' ? 'info' : 'warn'
  return <span className={'file-status ' + tone} title={statusNames[code] ?? code}>{code === '?' ? 'N' : code}</span>
}

function FileRow({ change, side, selected, busy, open, act, ask, history }: {
  change: Change; side: 'worktree' | 'index'; selected: boolean; busy: boolean; open: () => void; act: Act; ask: Ask; history: () => void
}) {
  const segments = change.path.split('/')
  const name = segments.pop()
  const conflict = change.kind === 'conflict'
  return <div className={'file-row' + (selected ? ' selected' : '')}>
    <button className="file-open plain" onClick={open} title={change.path}>
      <StatusBadge code={conflict ? 'U' : side === 'index' ? change.index : change.worktree} />
      <span className="file-label"><strong>{name}</strong><small>{change.originalPath ? 'de ' + change.originalPath : segments.join('/')}</small></span>
    </button>
    <span className="file-row-actions">
      {conflict ? <button className="plain" disabled={busy} onClick={open}>Resolver</button> : side === 'worktree' ? <>
        {change.kind === 'tracked' && <button className="plain icon-button" title="Histórico do arquivo" aria-label={'Histórico de ' + change.path} onClick={history}><Icon name="history" size={14} /></button>}
        {!(change.index === 'A' && change.kind === 'tracked') && <button className="plain danger-text" disabled={busy} onClick={() => ask({
          title: change.kind === 'untracked' ? 'Excluir arquivo novo' : 'Descartar alterações',
          description: change.path + (change.kind === 'untracked' ? ' será apagado do disco.' : ' voltará à versão do stage.') + ' Ctrl+Z desfaz.',
          build: () => ({ type: 'discard', path: change.path }),
        })}>Descartar</button>}
        <button className="plain accent-text" disabled={busy} onClick={() => void act({ type: 'stage', path: change.path })}>Incluir</button>
      </> : <button className="plain" disabled={busy} onClick={() => void act({ type: 'unstage', path: change.path })}>Retirar</button>}
    </span>
  </div>
}

function ChangesView({ repo, busy, act, ask, query, open, lastSubject, history }: {
  repo: Repository; busy: boolean; act: Act; ask: Ask; query: DiffQuery | null; open: (query: DiffQuery) => void;
  lastSubject: string | null; history: (path: string) => void
}) {
  const [filter, setFilter] = useState('')
  const [message, setMessage] = useState(() => sessionStorage.getItem('gittrama.draft:' + repo.path) ?? '')
  const [amend, setAmend] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { sessionStorage.setItem('gittrama.draft:' + repo.path, message) }, [message, repo.path])
  useSignal('commit', () => box.current?.focus())
  if (repo.kind === 'bare') return <div className="no-changes">Este repositório bare não tem pasta de trabalho.</div>
  const search = filter.trim().toLowerCase()
  const match = (change: Change) => !search || [change.path, change.originalPath].some(name => name?.toLowerCase().includes(search))
  const conflicts = repo.changes.filter(change => change.kind === 'conflict' && match(change))
  const unstaged = repo.changes.filter(change => change.kind !== 'conflict' && change.worktree !== '.' && match(change))
  const staged = repo.changes.filter(change => change.kind !== 'conflict' && change.index !== '.' && match(change))
  const hasStaged = repo.changes.some(change => change.kind !== 'conflict' && change.index !== '.')
  const isSelected = (change: Change, side: string) => !!query && 'path' in query && query.path === change.path &&
    (query.source === side || (query.source === 'conflict' && change.kind === 'conflict'))
  const openFile = (change: Change, side: 'worktree' | 'index') => open(change.kind === 'conflict'
    ? { source: 'conflict', path: change.path, side: 'working' } : { source: side, path: change.path })
  const canCommit = !busy && !!message.trim() && (hasStaged || (amend && !!repo.head))
  const commit = async () => {
    if (!canCommit) return
    if (await act({ type: 'commit', message: message.trim(), amend })) { setMessage(''); setAmend(false) }
  }
  const section = (title: string, list: Change[], side: 'worktree' | 'index', extra?: React.ReactNode) => <section className="file-section">
    <header><h3>{title} <span className="count">{list.length}</span></h3>{extra}</header>
    {list.length ? list.map(change => <FileRow key={side + change.path} change={change} side={side} selected={isSelected(change, side)} busy={busy}
      open={() => openFile(change, side)} act={act} ask={ask} history={() => history(change.path)} />)
      : <p className="list-note">{search ? 'Nada corresponde ao filtro.' : side === 'index' ? 'Nada no stage.' : 'Nenhuma alteração.'}</p>}
  </section>
  return <div className="changes-view">
    <div className="changes-toolbar">
      <input type="search" aria-label="Filtrar arquivos" placeholder="Filtrar arquivos" value={filter} onChange={event => setFilter(event.target.value)} />
      <span className="list-note">{repo.changes.length ? repo.changes.length + ' arquivo(s) alterado(s)' : 'Pasta de trabalho limpa'}</span>
    </div>
    <div className="changes-lists">
      {conflicts.length > 0 && <section className="file-section conflict-section">
        <header><h3>Conflitos <span className="count danger">{conflicts.length}</span></h3></header>
        {conflicts.map(change => <FileRow key={'c' + change.path} change={change} side="worktree" selected={isSelected(change, 'conflict')} busy={busy}
          open={() => openFile(change, 'worktree')} act={act} ask={ask} history={() => history(change.path)} />)}
      </section>}
      {section('Não incluídas', unstaged, 'worktree', <button className="plain accent-text" disabled={busy || !unstaged.length} onClick={() => void act({ type: 'stageAll' })}>Incluir tudo</button>)}
      {section('No stage', staged, 'index', <button className="plain" disabled={busy || !staged.length} onClick={() => void act({ type: 'unstageAll' })}>Retirar tudo</button>)}
    </div>
    <form className="commit-box" onSubmit={event => { event.preventDefault(); void commit() }}>
      <textarea ref={box} rows={4} aria-label="Mensagem do commit" placeholder={'Resumo do commit\n\nDescrição (opcional)'} value={message}
        onChange={event => setMessage(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && event.ctrlKey) { event.preventDefault(); void commit() } }} />
      <div className="commit-row">
        {repo.head && <label className="check-option"><input type="checkbox" checked={amend} onChange={event => {
          setAmend(event.target.checked)
          if (event.target.checked && !message.trim() && lastSubject) setMessage(lastSubject)
        }} />Corrigir último commit</label>}
        <span className="list-note">{message.split('\n')[0].length > 72 ? 'Resumo com mais de 72 caracteres' : ''}</span>
        <button className="primary" disabled={!canCommit} title="Ctrl+Enter">
          <Icon name="commit" size={15} />{amend ? 'Corrigir commit' : hasStaged ? 'Commit' : 'Inclua arquivos para commitar'}
        </button>
      </div>
    </form>
  </div>
}

function RefSidebar({ refs, repo, busy, act, ask, show, overview, go, menu }: {
  refs: Ref[]; repo: Repository; busy: boolean; act: Act; ask: Ask; show: (oid: string) => void; overview: Overview | null; go: (view: View) => void;
  menu: (ref: Ref, x: number, y: number) => void
}) {
  const [filter, setFilter] = useState('')
  const [target, setTarget] = useState('')
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const search = filter.trim().toLowerCase()
  const visible = refs.filter(ref => !search || ref.short.toLowerCase().includes(search))
  const chosen = refs.find(ref => ref.name === target)
  const local = chosen?.type === 'local' ? chosen : null
  const canChange = repo.kind !== 'bare' && !busy
  const group = (key: string, title: string, items: Ref[], icon: string) => <section className="ref-group">
    <button className="ref-group-title plain" aria-expanded={!closed[key]} onClick={() => setClosed(state => ({ ...state, [key]: !state[key] }))}>
      <span className="chevron">{closed[key] ? '▸' : '▾'}</span><Icon name={icon} size={14} />{title}<span className="count">{items.length}</span>
    </button>
    {!closed[key] && items.map(ref => <button key={ref.name} className={'ref-item' + (ref.type === 'local' && ref.short === repo.branch ? ' current' : '')}
      aria-pressed={target === ref.name} title={ref.name + (ref.type === 'local' ? '\nDuplo clique troca de branch; arraste para um commit para merge/rebase.' : ref.type === 'remote' ? '\nDuplo clique faz checkout.' : '') + '\nBotão direito: mais ações.'}
      draggable={ref.type === 'local'}
      onDragStart={ref.type === 'local' ? event => { event.dataTransfer.setData(branchMime, ref.short); event.dataTransfer.effectAllowed = 'move' } : undefined}
      onClick={() => { setTarget(ref.name); show(ref.oid) }}
      onContextMenu={event => { event.preventDefault(); setTarget(ref.name); menu(ref, event.clientX, event.clientY) }}
      onDoubleClick={() => {
        if (!canChange) return
        if (ref.type === 'local' && ref.short !== repo.branch) void act({ type: 'switch', branch: ref.short })
        else if (ref.type === 'remote' && !ref.short.endsWith('/HEAD')) {
          // Branch remota: troca para a local de mesmo nome ou cria uma que acompanha a remota.
          const name = ref.short.slice(ref.short.indexOf('/') + 1)
          if (name === repo.branch) return
          void act(refs.some(item => item.type === 'local' && item.short === name) ? { type: 'switch', branch: name } : { type: 'track', remoteBranch: ref.short })
        }
      }}>
      {ref.type === 'local' && ref.short === repo.branch && <span className="current-dot" aria-label="atual" />}
      <span className="ref-name">{ref.short}</span>
      {ref.type === 'local' && ref.short === repo.branch && repo.upstream && <small>↑{repo.ahead} ↓{repo.behind}</small>}
    </button>)}
  </section>
  return <aside className="ref-sidebar" aria-label="Branches e tags">
    <div className="ref-search">
      <input type="search" aria-label="Filtrar branches e tags" placeholder="Filtrar" value={filter} onChange={event => setFilter(event.target.value)} />
      <button className="plain icon-button" title="Nova branch" aria-label="Nova branch" disabled={!canChange}
        onClick={() => ask({ title: 'Criar branch', description: 'A branch nasce no commit atual e passa a ser a branch ativa.', label: 'Nome da branch', build: branch => ({ type: 'create', branch }) })}><Icon name="plus" size={15} /></button>
    </div>
    <div className="ref-groups">
      {group('local', 'Local', visible.filter(ref => ref.type === 'local'), 'branch')}
      {group('remote', 'Remotos', visible.filter(ref => ref.type === 'remote'), 'cloud')}
      {group('tag', 'Tags', visible.filter(ref => ref.type === 'tag'), 'commit')}
      <button className="ref-group-title plain" onClick={() => go('stash')}><span className="chevron" /><Icon name="stash" size={14} />Stashes<span className="count">{overview?.stashes.length ?? 0}</span></button>
      <button className="ref-group-title plain" onClick={() => go('worktrees')}><span className="chevron" /><Icon name="tree" size={14} />Worktrees<span className="count">{overview?.worktrees.length ?? 0}</span></button>
    </div>
    {chosen && <div className="ref-actions">
      <strong title={chosen.name}>{chosen.short}</strong>
      {local && <div className="ref-buttons">
        <button className="plain" disabled={!canChange || local.short === repo.branch} onClick={() => void act({ type: 'switch', branch: local.short })}>Trocar</button>
        <button className="plain" disabled={!canChange || local.short === repo.branch || !repo.head} onClick={() =>
          ask({ title: 'Merge', description: 'Integrar ' + local.short + ' em ' + (repo.branch ?? 'HEAD') + '.', build: () => ({ type: 'merge', branch: local.short }) })}>Merge</button>
        <button className="plain" disabled={!canChange || local.short === repo.branch || !repo.head} onClick={() =>
          ask({ title: 'Rebase', description: 'Reaplicar os commits de ' + (repo.branch ?? 'HEAD') + ' sobre ' + local.short + '.', build: () => ({ type: 'rebase', branch: local.short }) })}>Rebase</button>
        <button className="plain" disabled={!canChange} onClick={() =>
          ask({ title: 'Renomear branch', label: 'Novo nome', initial: local.short, build: to => ({ type: 'rename', from: local.short, to }) })}>Renomear</button>
        <button className="plain" disabled={busy || local.short === repo.branch} onClick={() => void act({ type: 'worktreeAdd', branch: local.short })}>Worktree</button>
        <button className="plain danger-text" disabled={!canChange || local.short === repo.branch} onClick={() => ask({
          title: 'Excluir branch', description: 'Excluir ' + local.short + '. Ctrl+Z recria a branch no mesmo commit.',
          option: { label: 'Forçar exclusão mesmo sem merge' }, build: (_value, force) => ({ type: 'deleteBranch', branch: local.short, force }),
        })}>Excluir</button>
      </div>}
      {chosen.type === 'remote' && !chosen.short.endsWith('/HEAD') && <div className="ref-buttons">
        <button className="plain" disabled={!canChange} onClick={() => void act({ type: 'track', remoteBranch: chosen.short })}>Criar branch local</button></div>}
      {chosen.type === 'tag' && <div className="ref-buttons"><button className="plain danger-text" disabled={busy} onClick={() => ask({
        title: 'Excluir tag', description: 'Excluir a tag local ' + chosen.short + '.', build: () => ({ type: 'deleteTag', name: chosen.short }),
      })}>Excluir tag</button></div>}
    </div>}
  </aside>
}

function DetailPanel({ repo, query, choose, commit, close, busy, act, ask, mode, setMode, wide, setWide, rebase }: {
  repo: Repository; query: DiffQuery; choose: (query: DiffQuery) => void; commit: Commit | null; close: () => void; busy: boolean; act: Act; ask: Ask;
  mode: DiffMode; setMode: (mode: DiffMode) => void; wide: boolean; setWide: (wide: boolean) => void; rebase: (oid: string) => void
}) {
  const [content, setContent] = useState<string | null>(null)
  const [failure, setFailure] = useState('')
  const conflict = query.source === 'conflict'
  useEffect(() => {
    if (conflict) return
    let stale = false
    setContent(null)
    setFailure('')
    window.marco.diff(repo.path, query).then(result => {
      if (stale) return
      if (result.ok) setContent(result.value)
      else setFailure(result.message)
    }).catch(() => { if (!stale) setFailure('Não foi possível carregar a comparação.') })
    return () => { stale = true }
  }, [repo, query, conflict])
  const confirm = (title: string, description: string, run: () => void) => ask({ title, description, run })
  const fileChange = 'path' in query && (query.source === 'index' || query.source === 'worktree') ? repo.changes.find(change => change.path === query.path) : undefined
  const hunkable = fileChange?.kind === 'tracked' && (query.source === 'index' || query.source === 'worktree')
  const commitOid = query.source === 'commit' ? query.oid : null
  const title = conflict ? 'Resolver conflito' : query.source === 'commit' ? 'Commit' : query.source === 'review' ? 'Revisão' : query.source === 'index' ? 'No stage' : 'Na pasta de trabalho'
  return <aside className={'detail-panel' + (wide ? ' wide' : '')} aria-label="Detalhes">
    <div className="panel-header">
      <h2>{title}</h2>
      {'path' in query && <span className="panel-path mono" title={query.path}>{query.path}</span>}
      <span className="spacer" />
      {!conflict && <div className="segmented" role="group" aria-label="Modo do diff">
        <button aria-pressed={mode === 'unified'} onClick={() => setMode('unified')}>Unificado</button>
        <button aria-pressed={mode === 'split'} onClick={() => setMode('split')}>Lado a lado</button>
      </div>}
      <button className="plain icon-button" title={wide ? 'Reduzir' : 'Expandir'} aria-label={wide ? 'Reduzir painel' : 'Expandir painel'} onClick={() => setWide(!wide)}><Icon name="expand" size={15} /></button>
      <button className="plain icon-button" aria-label="Fechar painel" title="Fechar (Esc)" onClick={close}><Icon name="close" size={15} /></button>
    </div>
    {(query.source === 'index' || query.source === 'worktree') && fileChange && fileChange.index !== '.' && fileChange.worktree !== '.' && <div className="segmented panel-switch" role="group" aria-label="Versão comparada">
      <button aria-pressed={query.source === 'worktree'} onClick={() => choose({ source: 'worktree', path: fileChange.path })}>Na pasta</button>
      <button aria-pressed={query.source === 'index'} onClick={() => choose({ source: 'index', path: fileChange.path })}>No stage</button>
    </div>}
    {commitOid && <div className="commit-card">
      {commit && <div className="commit-who"><Avatar name={commit.author} email={commit.email} size={34} />
        <div><strong>{commit.author}</strong><small>{relativeDate(commit.date)} · <span className="mono" title={commit.oid}>{commit.oid.slice(0, 10)}</span>
          {commit.parents.length > 1 && ' · merge'}</small></div></div>}
      <div className="commit-buttons">
        <button className="plain" disabled={busy || repo.kind === 'bare'} onClick={() => ask({ title: 'Cherry-pick', description: 'Aplicar ' + commitOid.slice(0, 10) + ' na branch atual.', build: () => ({ type: 'cherryPick', oid: commitOid }) })}>Cherry-pick</button>
        <button className="plain" disabled={busy || repo.kind === 'bare'} onClick={() => ask({ title: 'Reverter commit', description: 'Criar um novo commit que desfaz ' + commitOid.slice(0, 10) + '.', build: () => ({ type: 'revert', oid: commitOid }) })}>Reverter</button>
        <button className="plain" disabled={busy} onClick={() => ask({ title: 'Criar tag', label: 'Nome da tag', description: 'Tag no commit ' + commitOid.slice(0, 12), build: name => ({ type: 'tag', name, oid: commitOid }) })}>Tag</button>
        <button className="plain" disabled={busy || repo.kind === 'bare' || !repo.branch || commitOid === repo.head} onClick={() => rebase(commitOid)}>Rebase interativo daqui</button>
        <button className="plain" disabled={busy || repo.kind === 'bare' || !repo.branch} onClick={() => ask({
          title: 'Reset de ' + (repo.branch ?? ''), description: 'Mover ' + repo.branch + ' para ' + commitOid.slice(0, 10) + '. Escolha o que acontece com o stage e os arquivos.',
          choices: [
            { label: 'Soft (mantém tudo)', action: { type: 'reset', oid: commitOid, mode: 'soft' } },
            { label: 'Mixed (limpa o stage)', action: { type: 'reset', oid: commitOid, mode: 'mixed' } },
            { label: 'Hard (apaga alterações)', action: { type: 'reset', oid: commitOid, mode: 'hard' }, danger: true },
          ],
        })}>Reset…</button>
      </div>
    </div>}
    <div className="panel-body">
      {conflict ? <MergeEditor repo={repo} path={query.path} busy={busy} act={action => void act(action)} ask={confirm} />
        : failure ? <div className="alert" role="alert">{failure}</div>
        : content === null ? <div className="diff-empty">Carregando…</div>
        : <DiffView text={content} mode={mode} ask={confirm}
          actions={hunkable ? { source: query.source as 'worktree' | 'index', busy, run: (hunkMode, index, hunk, lines) =>
            void act({ type: 'hunk', path: (query as { path: string }).path, mode: hunkMode, index, hunk, lines }) } : undefined} />}
    </div>
  </aside>
}

function RepositoryView({ repo, busy, act, ask, revision, view, setView, undo, runUndo, refresh }: {
  repo: Repository; busy: boolean; act: Act; ask: Ask; revision: number; view: View; setView: (view: View) => void;
  undo: UndoState; runUndo: (direction: 'undo' | 'redo') => void; refresh: () => void
}) {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [commits, setCommits] = useState<Commit[]>([])
  const [tips, setTips] = useState<string[]>([])
  const [query, setQuery] = useState<DiffQuery | null>(null)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [historyError, setHistoryError] = useState('')
  const [mode, setModeState] = useState<DiffMode>(() => stored('gittrama.diffMode', 'unified', ['unified', 'split'] as const))
  const [wide, setWide] = useState(false)
  const [rebaseBase, setRebaseBase] = useState<string | null>(null)
  const [searchText, setSearchText] = useState('')
  const [searchMode, setSearchMode] = useState<SearchMode>('message')
  const [results, setResults] = useState<Commit[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [fileTarget, setFileTarget] = useState<string | null>(null)
  const [slow, setSlow] = useState(false)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const layout = useRef<HTMLDivElement>(null)
  const [side, setSide, resetSide] = usePaneSize('sidebar', 228, 150, 560)
  const [detailWidth, setDetailWidth, resetDetail] = usePaneSize('detail', 520, 320, 2000)
  const searchBox = useRef<HTMLInputElement>(null)
  const setMode = (value: DiffMode) => { setModeState(value); localStorage.setItem('gittrama.diffMode', value) }
  useEffect(() => {
    let stale = false
    setLoading(true)
    setHistoryError('')
    const started = performance.now()
    Promise.all([window.marco.overview(repo.path), window.marco.history(repo.path, 0)]).then(([existing, first]) => {
      if (stale) return
      if (existing.ok) setOverview(existing.value)
      else setHistoryError(existing.message)
      if (first.ok) { setCommits(first.value.commits); setTips(first.value.tips); setMore(first.value.more); setSlow(performance.now() - started > 600 && first.value.more) }
      else setHistoryError(first.message)
    }).catch(() => { if (!stale) setHistoryError('Não foi possível consultar o repositório.') })
      .finally(() => { if (!stale) setLoading(false) })
    return () => { stale = true }
  }, [repo.path, repo.head, repo.branch, revision])
  useEffect(() => {
    // Fecha o painel se o arquivo aberto saiu da lista de alterações.
    if (query && (query.source === 'index' || query.source === 'worktree' || query.source === 'conflict') &&
      !repo.changes.some(change => change.path === query.path)) setQuery(null)
  }, [repo.changes, query])
  useSignal('search', () => { setView('history'); requestAnimationFrame(() => searchBox.current?.focus()) })
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('.dialog-overlay') && query) { setQuery(null); setWide(false) }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [query])
  async function moreCommits() {
    if (loading) return
    setLoading(true)
    try {
      const result = await window.marco.history(repo.path, commits.length, tips)
      if (!result.ok) { setHistoryError(result.message); return }
      setCommits(previous => [...previous, ...result.value.commits])
      setMore(result.value.more)
    } catch { setHistoryError('Não foi possível ler mais commits.') }
    finally { setLoading(false) }
  }
  async function search(event?: React.FormEvent) {
    event?.preventDefault()
    if (!searchText.trim()) { setResults(null); return }
    setSearching(true)
    try {
      const result = await window.marco.search(repo.path, searchText, searchMode)
      if (result.ok) { setResults(result.value); setHistoryError('') }
      else setHistoryError(result.message)
    } catch { setHistoryError('A busca falhou.') }
    finally { setSearching(false) }
  }
  const refs = overview?.refs ?? []
  const shown = results ?? commits
  const selectedOid = query?.source === 'commit' ? query.oid : null
  const selectedCommit = selectedOid ? shown.find(commit => commit.oid === selectedOid) ?? commits.find(commit => commit.oid === selectedOid) ?? null : null
  const showCommit = (oid: string) => { if (view !== 'history') setView('history'); setQuery({ source: 'commit', oid }) }
  const drop = (branch: string, target: Commit) => {
    const current = repo.branch
    if (!current || repo.kind === 'bare') { ask({ title: 'Arrastar branch', description: 'Troque para uma branch antes de fazer merge ou rebase.', info: true }); return }
    // Arrastar a branch atual sobre outra, ou outra branch sobre qualquer commit: a operação sempre altera a branch atual.
    const there = refs.filter(ref => ref.type === 'local' && ref.oid === target.oid).map(ref => ref.short)
    const other = branch !== current ? branch : there.find(name => name !== current)
    if (!other) { ask({ title: 'Arrastar branch', description: 'Solte ' + branch + ' sobre um commit que tenha outra branch local.', info: true }); return }
    ask({
      title: other + ' → ' + current,
      description: 'O GitTrama altera sempre a branch atual (' + current + '). Ctrl+Z desfaz o resultado.',
      choices: [
        { label: 'Merge ' + other + ' em ' + current, action: { type: 'merge', branch: other } },
        { label: 'Rebase ' + current + ' sobre ' + other, action: { type: 'rebase', branch: other } },
      ],
    })
  }
  const detail = query && view !== 'files' && view !== 'reviews' ? query : view === 'reviews' && query ? query : null
  const remote = repo.upstream?.split('/')[0] ?? overview?.remotes[0] ?? null
  const current = repo.branch
  const editable = repo.kind !== 'bare' && !busy
  const copy = (text: string) => { void navigator.clipboard.writeText(text).catch(() => {}) }
  const branchHere = (oid: string, from: string) => ask({ title: 'Criar branch em ' + from, label: 'Nome da branch',
    description: 'A nova branch aponta para ' + oid.slice(0, 10) + '. A branch atual não muda.', build: branch => ({ type: 'branchAt', branch, oid }) })
  const tagHere = (oid: string) => ask({ title: 'Criar tag', label: 'Nome da tag', description: 'Tag no commit ' + oid.slice(0, 12), build: name => ({ type: 'tag', name, oid }) })
  const resetHere = (oid: string, from: string) => ask({
    title: 'Reset de ' + current, description: 'Mover ' + current + ' para ' + from + '. Escolha o que acontece com o stage e os arquivos.',
    choices: [
      { label: 'Soft (mantém tudo)', action: { type: 'reset', oid, mode: 'soft' } },
      { label: 'Mixed (limpa o stage)', action: { type: 'reset', oid, mode: 'mixed' } },
      { label: 'Hard (apaga alterações)', action: { type: 'reset', oid, mode: 'hard' }, danger: true },
    ],
  })
  const integrate = (name: string): MenuItem[] => current && name !== current ? [
    { label: 'Merge ' + name + ' em ' + current, icon: 'branch', disabled: !editable || !repo.head,
      run: () => ask({ title: 'Merge', description: 'Integrar ' + name + ' em ' + current + '. Ctrl+Z desfaz.', build: () => ({ type: 'merge', branch: name }) }) },
    { label: 'Rebase ' + current + ' sobre ' + name, icon: 'branch', disabled: !editable || !repo.head,
      run: () => ask({ title: 'Rebase', description: 'Reaplicar os commits de ' + current + ' sobre ' + name + '. Ctrl+Z desfaz.', build: () => ({ type: 'rebase', branch: name }) }) },
    { label: 'Reset ' + current + ' para aqui…', icon: 'undo', disabled: !editable, run: () => { const ref = refs.find(item => item.short === name && item.type !== 'tag'); if (ref) resetHere(ref.oid, name) } },
  ] : []
  // Remove separadores repetidos ou nas pontas.
  const tidy = (items: MenuItem[]) => items.filter((item, index) => item !== 'separator' ||
    (index > 0 && index < items.length - 1 && items[index - 1] !== 'separator'))
    .filter((item, index, list) => item !== 'separator' || (index > 0 && index < list.length - 1))
  function refMenu(ref: Ref, x: number, y: number) {
    const items: MenuItem[] = []
    const common: MenuItem[] = [
      { label: 'Criar branch aqui…', icon: 'plus', disabled: busy || repo.kind === 'bare', run: () => branchHere(ref.oid, ref.short) },
      { label: 'Criar tag aqui…', icon: 'commit', disabled: busy, run: () => tagHere(ref.oid) },
      'separator',
      { label: 'Ver no histórico', icon: 'history', run: () => showCommit(ref.oid) },
      { label: 'Copiar nome', icon: 'clone', run: () => copy(ref.short) },
    ]
    if (ref.type === 'local') {
      const isCurrent = ref.short === current
      if (!isCurrent) items.push({ label: 'Checkout ' + ref.short, icon: 'branch', hint: 'duplo clique', disabled: !editable, run: () => void act({ type: 'switch', branch: ref.short }) })
      else if (remote) items.push(
        { label: 'Pull', icon: 'pull', disabled: !editable, run: () => void act({ type: 'pull', remote }) },
        { label: 'Push', icon: 'push', disabled: !editable, run: () => ask({ title: 'Publicar commits (push)', description: 'Enviar a branch ' + ref.short + ' para ' + remote + '.', build: () => ({ type: 'push', remote }) }) },
        { label: 'Fetch', icon: 'fetch', disabled: busy, run: () => void act({ type: 'fetch', remote }) })
      items.push('separator', ...integrate(ref.short), 'separator', ...common.slice(0, 2),
        { label: 'Renomear…', icon: 'file', disabled: !editable, run: () => ask({ title: 'Renomear branch', label: 'Novo nome', initial: ref.short, build: to => ({ type: 'rename', from: ref.short, to }) }) })
      if (!isCurrent) items.push({ label: 'Abrir em nova worktree', icon: 'tree', disabled: busy, run: () => void act({ type: 'worktreeAdd', branch: ref.short }) })
      items.push(...common.slice(2))
      if (!isCurrent) items.push('separator', { label: 'Excluir ' + ref.short, icon: 'close', danger: true, disabled: !editable, run: () => ask({
        title: 'Excluir branch', description: 'Excluir ' + ref.short + '. Ctrl+Z recria a branch no mesmo commit.',
        option: { label: 'Forçar exclusão mesmo sem merge' }, build: (_value, force) => ({ type: 'deleteBranch', branch: ref.short, force }),
      }) })
    } else if (ref.type === 'remote') {
      if (!ref.short.endsWith('/HEAD')) {
        const owner = (overview?.remotes ?? []).filter(name => ref.short.startsWith(name + '/')).sort((a, b) => b.length - a.length)[0] ?? ref.short.split('/')[0]
        const name = ref.short.slice(owner.length + 1)
        const existing = refs.some(item => item.type === 'local' && item.short === name)
        items.push({ label: 'Checkout ' + name, icon: 'branch', disabled: !editable || name === current,
          hint: existing ? 'branch local' : 'cria local', run: () => void act(existing ? { type: 'switch', branch: name } : { type: 'track', remoteBranch: ref.short }) },
        'separator', ...integrate(ref.short), 'separator', ...common, 'separator',
        { label: 'Excluir ' + name + ' do ' + owner, icon: 'close', danger: true, disabled: !editable, run: () => ask({
          title: 'Excluir branch do remoto', description: 'Apaga a branch ' + name + ' no servidor ' + owner + '. Isso afeta todos que usam o repositório e não pode ser desfeito pelo GitTrama.',
          build: () => ({ type: 'deleteRemoteBranch', remoteBranch: ref.short }),
        }) })
      } else items.push(...common.slice(3))
    } else {
      items.push(...common, 'separator', { label: 'Excluir tag ' + ref.short, icon: 'close', danger: true, disabled: busy, run: () => ask({
        title: 'Excluir tag', description: 'Excluir a tag local ' + ref.short + '. Ctrl+Z recria.', build: () => ({ type: 'deleteTag', name: ref.short }),
      }) })
    }
    setMenu({ x, y, title: ref.short, items: tidy(items) })
  }
  function commitMenu(commit: Commit, x: number, y: number) {
    const isHead = commit.oid === repo.head
    setMenu({ x, y, title: commit.oid.slice(0, 10) + ' · ' + commit.subject, items: tidy([
      { label: 'Criar branch aqui…', icon: 'plus', disabled: busy || repo.kind === 'bare', run: () => branchHere(commit.oid, commit.oid.slice(0, 10)) },
      { label: 'Criar tag aqui…', icon: 'commit', disabled: busy, run: () => tagHere(commit.oid) },
      'separator',
      { label: 'Cherry-pick', icon: 'commit', disabled: !editable || isHead, run: () => ask({ title: 'Cherry-pick', description: 'Aplicar ' + commit.oid.slice(0, 10) + ' na branch atual.', build: () => ({ type: 'cherryPick', oid: commit.oid }) }) },
      { label: 'Reverter', icon: 'undo', disabled: !editable, run: () => ask({ title: 'Reverter commit', description: 'Criar um novo commit que desfaz ' + commit.oid.slice(0, 10) + '.', build: () => ({ type: 'revert', oid: commit.oid }) }) },
      ...(current ? [{ label: 'Reset ' + current + ' para aqui…', icon: 'undo', disabled: !editable || isHead, run: () => resetHere(commit.oid, commit.oid.slice(0, 10)) } as MenuItem,
        { label: 'Rebase interativo daqui…', icon: 'history', disabled: !editable || isHead, run: () => setRebaseBase(commit.oid) } as MenuItem] : []),
      'separator',
      { label: 'Copiar hash', icon: 'clone', run: () => copy(commit.oid) },
      { label: 'Copiar mensagem', icon: 'clone', run: () => copy(commit.subject) },
    ]) })
  }
  const sideColumn = `min(${side}px, 40%)`
  const columns = !detail ? sideColumn + ' 8px minmax(0, 1fr)'
    : wide ? sideColumn + ' 8px 0px 0px minmax(0, 1fr)'
    : sideColumn + ` 8px minmax(0, 1fr) 8px min(${detailWidth}px, calc(100% - min(${side}px, 40%) - 296px))`
  const detailLimit = () => (layout.current?.clientWidth ?? 2000) - Math.min(side, (layout.current?.clientWidth ?? 0) * 0.4) - 296
  const operation = overview?.operation
  const changeCount = repo.changes.length
  return <>
    <section className="repo-toolbar" aria-label="Ações do repositório">
      <div className="toolbar-group">
        <button className="tool" disabled={busy || !undo.undo} title={undo.undo ? 'Desfazer: ' + undo.undo + ' (Ctrl+Z)' : 'Nada para desfazer'} onClick={() => runUndo('undo')}><Icon name="undo" /><span>Desfazer</span></button>
        <button className="tool" disabled={busy || !undo.redo} title={undo.redo ? 'Refazer: ' + undo.redo + ' (Ctrl+Shift+Z)' : 'Nada para refazer'} onClick={() => runUndo('redo')}><Icon name="redo" /><span>Refazer</span></button>
      </div>
      <div className="toolbar-group">
        <button className="tool" disabled={busy || !remote} title={remote ? 'Fetch de ' + remote : 'Sem remoto'} onClick={() => remote && void act({ type: 'fetch', remote })}><Icon name="fetch" /><span>Fetch</span></button>
        <button className="tool" disabled={busy || !remote || !repo.branch || repo.kind === 'bare'} onClick={() => remote && void act({ type: 'pull', remote })}>
          <Icon name="pull" /><span>Pull</span>{repo.behind > 0 && <b className="tool-badge">{repo.behind}</b>}</button>
        <button className="tool" disabled={busy || !remote || !repo.branch || repo.kind === 'bare'} onClick={() => remote && ask({
          title: 'Publicar commits (push)', description: 'Enviar a branch ' + repo.branch + ' para ' + remote + '.', build: () => ({ type: 'push', remote }),
        })}><Icon name="push" /><span>Push</span>{repo.ahead > 0 && <b className="tool-badge">{repo.ahead}</b>}</button>
      </div>
      <div className="toolbar-group">
        <button className="tool" disabled={busy || repo.kind === 'bare'} onClick={() => ask({ title: 'Criar branch', label: 'Nome da branch', build: branch => ({ type: 'create', branch }) })}><Icon name="branch" /><span>Branch</span></button>
        <button className="tool" disabled={busy || !changeCount || repo.kind === 'bare'} onClick={() => ask({ title: 'Guardar alterações no stash', label: 'Descrição', build: message => ({ type: 'stashSave', message }) })}><Icon name="stash" /><span>Stash</span></button>
        <button className="tool" disabled={busy || !overview?.stashes.length} onClick={() => overview?.stashes[0] && ask({ title: 'Aplicar e remover o último stash', description: overview.stashes[0].subject, build: () => ({ type: 'stashPop', oid: overview.stashes[0].oid }) })}><Icon name="stash" /><span>Pop</span></button>
      </div>
      <span className="spacer" />
      <div className="repo-badge" title={repo.path}>
        <span className="branch-pill"><Icon name="branch" size={13} />{repo.branch ?? (repo.head ? 'HEAD destacado' : 'sem commits')}</span>
        {repo.upstream && <small>{repo.upstream} · ↑{repo.ahead} ↓{repo.behind}</small>}
      </div>
      <button className="tool" disabled={busy || loading} title="Atualizar (F5)" onClick={refresh}><Icon name="refresh" /></button>
    </section>
    {historyError && <div className="alert" role="alert">{historyError}</div>}
    {operation && <div className="operation-bar">
      <strong>{{ merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert' }[operation]} em andamento</strong>
      {repo.changes.some(change => change.kind === 'conflict') && <span>Resolva os conflitos e continue.</span>}
      <span className="spacer" />
      <button className="plain" onClick={() => setView('changes')}>Ver alterações</button>
      <button className="secondary" disabled={busy} onClick={() => void act({ type: 'operation', operation, step: 'continue' })}>Continuar</button>
      {operation !== 'merge' && <button className="secondary" disabled={busy} onClick={() => ask({
        title: 'Pular a etapa atual', description: 'O Git vai descartar a etapa atual da operação.', build: () => ({ type: 'operation', operation, step: 'skip' }),
      })}>Pular</button>}
      <button className="secondary danger-text" disabled={busy} onClick={() => ask({
        title: 'Abortar ' + operation, description: 'O Git tentará restaurar o estado anterior à operação.', build: () => ({ type: 'operation', operation, step: 'abort' }),
      })}>Abortar</button>
    </div>}
    <div ref={layout} className={'repo-layout' + (detail ? ' with-detail' : '') + (detail && wide ? ' detail-wide' : '')} style={{ gridTemplateColumns: columns }}>
      <RefSidebar refs={refs} repo={repo} busy={busy} act={act} ask={ask} show={showCommit} overview={overview} go={setView} menu={refMenu} />
      <Splitter label="Largura da barra de branches" value={side} change={setSide} reset={resetSide} />
      <div className="repo-center">
        <nav className="view-tabs" aria-label="Navegação do repositório">
          {views.map((item, index) => <button key={item.key} aria-pressed={view === item.key} title={item.label + ' (Ctrl+' + (index + 1) + ')'}
            onClick={() => { setView(item.key); if (item.key !== view) { setQuery(null); setWide(false) } }}>
            <Icon name={item.icon} size={15} /><span className="tab-label">{item.label}</span>
            {item.key === 'changes' && changeCount > 0 && <span className="count">{changeCount}</span>}
            {item.key === 'stash' && !!overview?.stashes.length && <span className="count">{overview.stashes.length}</span>}
          </button>)}
        </nav>
        {view === 'history' && <section className="history-panel" aria-label="Histórico">
          <form className="search-bar" onSubmit={search}>
            <Icon name="search" size={15} />
            <input ref={searchBox} type="search" aria-label="Buscar commits" placeholder="Buscar commits (Ctrl+F)" value={searchText}
              onChange={event => { setSearchText(event.target.value); if (!event.target.value) setResults(null) }} />
            <select aria-label="Buscar por" value={searchMode} onChange={event => setSearchMode(event.target.value as SearchMode)}>
              <option value="message">Mensagem</option><option value="author">Autor</option><option value="hash">Hash</option><option value="content">Conteúdo alterado</option>
            </select>
            <button className="secondary" disabled={searching}>{searching ? 'Buscando…' : 'Buscar'}</button>
            {results && <button type="button" className="plain" onClick={() => { setResults(null); setSearchText('') }}>Limpar ({results.length})</button>}
          </form>
          {slow && <div className="tip-bar"><Icon name="history" size={15} /><span>Este histórico é grande e está lento. O Git pode gravar um índice (commit-graph) que acelera a leitura.</span>
            <button className="secondary" disabled={busy} onClick={() => void act({ type: 'optimize' }).then(ok => { if (ok) setSlow(false) })}>Otimizar</button>
            <button className="plain icon-button" aria-label="Dispensar" onClick={() => setSlow(false)}><Icon name="close" size={13} /></button></div>}
          <div className="graph-header" aria-hidden="true"><span>Grafo e mensagem</span><span>Autor</span><span>Data</span></div>
          <CommitGraph commits={shown} refs={refs} head={repo.head} current={repo.branch} selected={selectedOid}
            select={commit => setQuery({ source: 'commit', oid: commit.oid })} flat={!!results}
            more={!results && more} load={() => void moreCommits()} loading={loading || searching} drop={busy ? undefined : drop}
            context={commitMenu} refContext={refMenu} />
        </section>}
        {view === 'changes' && <ChangesView repo={repo} busy={busy} act={act} ask={ask} query={query} open={setQuery}
          lastSubject={commits.find(commit => commit.oid === repo.head)?.subject ?? null}
          history={path => { setFileTarget(path); setQuery(null); setView('files') }} />}
        {view === 'files' && <FilesView repo={repo} revision={revision} mode={mode} initial={fileTarget} />}
        {view === 'worktrees' && <section className="list-view"><div className="changes-heading"><h2>Worktrees</h2>
          <span className="list-note">Para criar, escolha uma branch local na barra lateral.</span></div>
          {overview?.worktrees.map(item => <div className="data-row" key={item.path}>
            <Icon name="tree" /><div><strong>{item.branch ?? (item.bare ? 'Bare' : 'HEAD destacado')}</strong><small>{item.path}{item.locked ? ' · bloqueada' : ''}{item.path === repo.path ? ' · atual' : ''}</small></div>
            <button className="plain" disabled={busy || item.bare || item.path === repo.path} onClick={() => void act({ type: 'worktreeOpen', path: item.path })}>Abrir</button>
            <button className="plain danger-text" disabled={busy || item.bare || item.locked || item.path === repo.path} onClick={() => ask({
              title: 'Remover worktree', description: item.path, build: () => ({ type: 'worktreeRemove', path: item.path }),
            })}>Remover</button>
          </div>)}
        </section>}
        {view === 'stash' && <section className="list-view"><div className="changes-heading"><h2>Stash</h2>
          <button className="secondary" disabled={busy || !changeCount || repo.kind === 'bare'} onClick={() =>
            ask({ title: 'Guardar alterações no stash', label: 'Descrição', build: message => ({ type: 'stashSave', message }) })}>Guardar alterações</button></div>
          {!overview?.stashes.length && <div className="no-changes">Nenhum stash neste repositório.</div>}
          {overview?.stashes.map(item => <div className="data-row" key={item.key}>
            <Icon name="stash" /><div><strong>{item.subject}</strong><small>{item.key}</small></div>
            <button className="plain" onClick={() => showCommit(item.oid)}>Ver</button>
            <button className="plain" disabled={busy} onClick={() => void act({ type: 'stashApply', oid: item.oid })}>Aplicar</button>
            <button className="plain" disabled={busy} onClick={() => ask({ title: 'Aplicar e remover stash', description: item.subject, build: () => ({ type: 'stashPop', oid: item.oid }) })}>Pop</button>
            <button className="plain danger-text" disabled={busy} onClick={() => ask({ title: 'Excluir stash', description: item.subject, build: () => ({ type: 'stashDrop', oid: item.oid }) })}>Excluir</button>
          </div>)}</section>}
        {view === 'network' && <section className="list-view"><div className="changes-heading"><h2>Remotos</h2></div>
          {!overview?.remotes.length && <div className="no-changes">Nenhum remoto configurado no repositório.</div>}
          {overview?.remotes.map(name => <div className="data-row" key={name}>
            <Icon name="cloud" /><div><strong>{name}</strong>{repo.upstream?.startsWith(name + '/') && <small>{repo.upstream} · ↑ {repo.ahead} ↓ {repo.behind}</small>}</div>
            <button className="secondary" disabled={busy} onClick={() => void act({ type: 'fetch', remote: name })}>Fetch</button>
            <button className="secondary" disabled={busy || !repo.branch || repo.kind === 'bare'} onClick={() => void act({ type: 'pull', remote: name })}>Pull</button>
            <button className="primary" disabled={busy || !repo.branch || repo.kind === 'bare'} onClick={() => ask({
              title: 'Publicar commits (push)', description: 'Enviar a branch ' + repo.branch + ' para ' + name + '.', build: () => ({ type: 'push', remote: name }),
            })}>Push</button>
          </div>)}</section>}
        {view === 'reviews' && <Reviews repo={repo} preview={setQuery} />}
      </div>
      {detail && <div className="splitter-slot"><Splitter label="Largura do painel de detalhes" value={detailWidth} change={setDetailWidth} reset={resetDetail} invert limit={detailLimit} /></div>}
      {detail && <DetailPanel repo={repo} query={detail} choose={setQuery} commit={selectedCommit} busy={busy} act={act} ask={ask}
        close={() => { setQuery(null); setWide(false) }} mode={mode} setMode={setMode} wide={wide} setWide={setWide} rebase={setRebaseBase} />}
    </div>
    {menu && <ContextMenu menu={menu} close={closeMenu} />}
    {rebaseBase && <RebaseDialog repo={repo} base={rebaseBase} close={() => setRebaseBase(null)} act={action => void act(action)} />}
  </>
}

function App() {
  const [recent, setRecent] = useState<Recent[]>([])
  const [tabs, setTabs] = useState<Recent[]>(() => { try { return JSON.parse(localStorage.getItem('gittrama.tabs') ?? '[]') } catch { return [] } })
  const [repo, setRepo] = useState<Repository | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(true)
  const [prompt, setPrompt] = useState<PromptSpec | null>(null)
  const [palette, setPalette] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [untrusted, setUntrusted] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const [progress, setProgress] = useState<RemoteProgress | null>(null)
  const [cancelling, setCancelling] = useState(false)
  // Cada aba lembra a própria visão.
  const [viewMap, setViewMap] = useState<Record<string, View>>({})
  const view: View = (repo && viewMap[repo.path]) || 'history'
  const setView = useCallback((next: View) => { if (repo) setViewMap(map => ({ ...map, [repo.path]: next })) }, [repo?.path])
  const [undo, setUndo] = useState<UndoState>({ undo: null, redo: null })
  const [theme, setTheme] = useState<Theme>(() => stored('gittrama.theme', 'dark', ['system', 'light', 'dark'] as const))
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const change = () => setSystemDark(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('gittrama.theme', theme) }, [dark, theme])
  useEffect(() => { localStorage.setItem('gittrama.tabs', JSON.stringify(tabs)) }, [tabs])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => window.marco.onProgress(value => { setProgress(value); if (!value) setCancelling(false) }), [])

  const busyRef = useRef(true)
  busyRef.current = busy || prompt !== null
  const hasRepo = repo !== null

  function apply(result: Result<Repository> | null, remember: boolean) {
    if (!result) return false
    if (!result.ok) { setError(result.message); setUntrusted(result.untrusted ?? null); return false }
    setUntrusted(null)
    setRepo(result.value)
    const { path, name, kind } = result.value
    setTabs(items => items.some(item => item.path === path) ? items : [...items, { path, name, kind }].slice(-12))
    if (remember) setRecent(items => [{ path, name, kind }, ...items.filter(item => item.path !== path)].slice(0, 12))
    return true
  }

  useEffect(() => {
    window.marco.initial().then(data => { setRecent(data.recent); apply(data.active, false) })
      .catch(() => setError('Não foi possível iniciar o GitTrama.')).finally(() => setBusy(false))
  }, [])

  const refreshUndo = useCallback(() => {
    if (!repo) return
    window.marco.undoState(repo.path).then(setUndo).catch(() => setUndo({ undo: null, redo: null }))
  }, [repo?.path])
  useEffect(() => { refreshUndo() }, [refreshUndo, revision, repo?.head])

  useEffect(() => {
    if (!hasRepo) return
    let running = false
    let again: 'files' | 'refs' | null = null
    const silent = async (kind: 'files' | 'refs') => {
      if (busyRef.current) return
      if (running) { again = again === 'refs' ? 'refs' : kind; return }
      running = true
      try {
        const result = await window.marco.refresh()
        if (result.ok && !busyRef.current) {
          setRepo(result.value)
          if (kind === 'refs') setRevision(value => value + 1)
        }
      } catch { /* A falha aparece na próxima ação explícita. */ }
      finally {
        running = false
        if (again) { const next = again; again = null; void silent(next) }
      }
    }
    const stop = window.marco.onChanged(kind => void silent(kind))
    const focus = () => void silent('refs')
    window.addEventListener('focus', focus)
    return () => { stop(); window.removeEventListener('focus', focus) }
  }, [hasRepo])

  async function operation(call: () => Promise<Result<Repository> | null>, remember: boolean) {
    setBusy(true)
    setError('')
    try { const opened = apply(await call(), remember); if (opened) setRevision(value => value + 1); return opened }
    catch { setError('O GitTrama não conseguiu concluir a operação.'); return false }
    finally { setBusy(false) }
  }
  const browse = () => void operation(window.marco.browse, true)
  const init = () => void operation(window.marco.init, true)
  const refresh = () => { setRevision(value => value + 1); void operation(window.marco.refresh, false) }
  const openTab = (path: string) => { if (path !== repo?.path) void operation(() => window.marco.openRecent(path), true) }
  const closeTab = (path: string) => {
    const rest = tabs.filter(item => item.path !== path)
    setTabs(rest)
    if (path === repo?.path) {
      if (rest.length) openTab(rest[rest.length - 1].path)
      else { setRepo(null); setUndo({ undo: null, redo: null }) }
    }
  }
  const act: Act = async action => {
    if (!repo) return false
    setBusy(true)
    setError('')
    try {
      const result = await window.marco.act(repo.path, action)
      if (!result) return false
      if (!result.ok) { setError(result.message); return false }
      apply({ ok: true, value: result.value.repository }, action.type === 'worktreeOpen')
      setRevision(value => value + 1)
      if (result.value.dirty && (action.type === 'switch' || action.type === 'track') && !action.stash) {
        // A troca parou por causa de alterações locais: oferece guardá-las no stash e trocar.
        const target = action.type === 'switch' ? action.branch : action.remoteBranch.slice(action.remoteBranch.indexOf('/') + 1)
        setPrompt({
          title: 'Não foi possível trocar para ' + target,
          description: result.value.message + ' Você pode guardar as alterações no stash e trocar agora; elas ficam na visão Stash para aplicar depois.',
          choices: [{ label: 'Guardar no stash e trocar', action: { ...action, stash: true } }],
        })
        return false
      }
      if (result.value.message) setNotice(result.value.message)
      else if ((action.type === 'switch' || action.type === 'track') && action.stash) setNotice('Alterações guardadas no stash. Para trazê-las de volta, use Aplicar na visão Stash.')
      return true
    } catch { setError('O GitTrama não conseguiu concluir a operação.'); return false }
    finally { setBusy(false) }
  }
  async function runUndo(direction: 'undo' | 'redo') {
    if (!repo || busyRef.current) return
    setBusy(true)
    setError('')
    try {
      const result = await window.marco.undo(repo.path, direction)
      if (!result.ok) { setError(result.message); return }
      apply({ ok: true, value: result.value.repository }, false)
      setRevision(value => value + 1)
      if (result.value.message) setNotice(result.value.message)
    } catch { setError('Não foi possível ' + (direction === 'undo' ? 'desfazer.' : 'refazer.')) }
    finally { setBusy(false) }
  }

  const commands: Command[] = useMemo(() => {
    const list: Command[] = [
      { id: 'open', group: 'Repositório', label: 'Abrir repositório', icon: 'folder', shortcut: 'Ctrl+O', run: browse },
      { id: 'clone', group: 'Repositório', label: 'Clonar repositório', icon: 'clone', run: () => setCloning(true) },
      { id: 'init', group: 'Repositório', label: 'Criar repositório novo', icon: 'plus', run: init },
      { id: 'theme-light', group: 'Aparência', label: 'Tema claro', icon: 'sun', run: () => setTheme('light') },
      { id: 'theme-dark', group: 'Aparência', label: 'Tema escuro', icon: 'moon', run: () => setTheme('dark') },
      { id: 'theme-system', group: 'Aparência', label: 'Tema do sistema', icon: 'command', run: () => setTheme('system') },
    ]
    recent.forEach(item => list.push({ id: 'recent:' + item.path, group: 'Abrir', label: item.name + ' — ' + item.path, icon: 'folder', run: () => void operation(() => window.marco.openRecent(item.path), true) }))
    if (repo) {
      views.forEach((item, index) => list.push({ id: 'view:' + item.key, group: 'Ir para', label: item.label, icon: item.icon, shortcut: 'Ctrl+' + (index + 1), run: () => setView(item.key) }))
      list.push(
        { id: 'refresh', group: 'Repositório', label: 'Atualizar', icon: 'refresh', shortcut: 'F5', run: refresh },
        { id: 'undo', group: 'Editar', label: undo.undo ? 'Desfazer: ' + undo.undo : 'Desfazer', icon: 'undo', shortcut: 'Ctrl+Z', disabled: !undo.undo, run: () => void runUndo('undo') },
        { id: 'redo', group: 'Editar', label: undo.redo ? 'Refazer: ' + undo.redo : 'Refazer', icon: 'redo', shortcut: 'Ctrl+Shift+Z', disabled: !undo.redo, run: () => void runUndo('redo') },
        { id: 'search', group: 'Histórico', label: 'Buscar commits', icon: 'search', shortcut: 'Ctrl+F', run: () => signal('search') },
        { id: 'commit', group: 'Alterações', label: 'Escrever commit', icon: 'commit', shortcut: 'Ctrl+Enter', run: () => { setView('changes'); setTimeout(() => signal('commit'), 50) } },
        { id: 'optimize', group: 'Repositório', label: 'Otimizar histórico (commit-graph)', icon: 'refresh', run: () => void act({ type: 'optimize' }).then(ok => { if (ok) setNotice('Repositório otimizado.') }) },
        { id: 'stage-all', group: 'Alterações', label: 'Incluir tudo no stage', icon: 'plus', run: () => void act({ type: 'stageAll' }) },
        { id: 'unstage-all', group: 'Alterações', label: 'Retirar tudo do stage', icon: 'close', run: () => void act({ type: 'unstageAll' }) },
        { id: 'branch', group: 'Branch', label: 'Criar branch', icon: 'branch', run: () => setPrompt({ title: 'Criar branch', label: 'Nome da branch', build: branch => ({ type: 'create', branch }) }) },
        { id: 'stash', group: 'Stash', label: 'Guardar alterações no stash', icon: 'stash', run: () => setPrompt({ title: 'Guardar alterações no stash', label: 'Descrição', build: message => ({ type: 'stashSave', message }) }) },
        { id: 'close-tab', group: 'Abas', label: 'Fechar aba atual', icon: 'close', shortcut: 'Ctrl+W', run: () => closeTab(repo.path) },
      )
      const remote = repo.upstream?.split('/')[0] ?? 'origin'
      list.push(
        { id: 'fetch', group: 'Remoto', label: 'Fetch de ' + remote, icon: 'fetch', run: () => void act({ type: 'fetch', remote }) },
        { id: 'pull', group: 'Remoto', label: 'Pull de ' + remote, icon: 'pull', disabled: !repo.branch, run: () => void act({ type: 'pull', remote }) },
        { id: 'push', group: 'Remoto', label: 'Push para ' + remote, icon: 'push', disabled: !repo.branch, run: () => setPrompt({ title: 'Publicar commits (push)', description: 'Enviar a branch ' + repo.branch + ' para ' + remote + '.', build: () => ({ type: 'push', remote }) }) },
      )
    }
    return list
  }, [repo, recent, undo, tabs])

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      const modal = !!document.querySelector('.dialog-overlay')
      const key = event.key.toLowerCase()
      if (event.ctrlKey && !event.altKey && key === 'k') { event.preventDefault(); if (!modal) setPalette(true); return }
      if (modal) return
      if (event.key === 'F5') { event.preventDefault(); if (repo && !busyRef.current) refresh(); return }
      if (!event.ctrlKey || event.altKey) return
      if (key === 'o') { event.preventDefault(); if (!busyRef.current) browse() }
      else if (key === 'f' && repo) { event.preventDefault(); signal('search') }
      else if (key === 'w' && repo) { event.preventDefault(); closeTab(repo.path) }
      else if (key === 'enter' && repo && !typing) { event.preventDefault(); setView('changes'); setTimeout(() => signal('commit'), 50) }
      else if (/^[1-7]$/.test(event.key) && repo) { event.preventDefault(); setView(views[Number(event.key) - 1].key) }
      else if (key === 'tab' && tabs.length > 1 && repo) {
        event.preventDefault()
        const index = tabs.findIndex(item => item.path === repo.path)
        openTab(tabs[(index + (event.shiftKey ? tabs.length - 1 : 1)) % tabs.length].path)
      } else if (!typing && repo && ((key === 'z' && event.shiftKey) || key === 'y')) { event.preventDefault(); void runUndo('redo') }
      else if (!typing && repo && key === 'z') { event.preventDefault(); void runUndo('undo') }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })

  return <div className="shell">
    <aside className="rail">
      <div className="brand"><span className="brand-icon" aria-hidden="true"><i /><i /><i /></span><span>GitTrama</span></div>
      <div className="rail-actions">
        <button className="rail-button" disabled={busy} onClick={browse} title="Abrir (Ctrl+O)"><Icon name="folder" /><span>Abrir</span></button>
        <button className="rail-button" disabled={busy} onClick={() => setCloning(true)}><Icon name="clone" /><span>Clonar</span></button>
        <button className="rail-button" disabled={busy} onClick={init}><Icon name="plus" /><span>Criar</span></button>
      </div>
      <nav aria-label="Repositórios recentes" className="recent">
        <h2>Recentes</h2>
        {recent.length === 0 && <p>Nenhum repositório aberto.</p>}
        {recent.map(item => <button className="recent-item" key={item.path} aria-current={repo?.path === item.path || undefined}
          title={item.path} disabled={busy} onClick={() => void operation(() => window.marco.openRecent(item.path), true)}>
          <span className="repo-icon" aria-hidden="true">{item.name.slice(0, 1).toUpperCase()}</span>
          <span><strong>{item.name}</strong><small>{kinds[item.kind]}</small></span>
        </button>)}
      </nav>
      <div className="rail-footer">
        <button className="rail-button" onClick={() => setPalette(true)} title="Paleta de comandos (Ctrl+K)"><Icon name="command" /><span>Comandos</span><kbd>Ctrl K</kbd></button>
        <button className="rail-button" onClick={() => setTheme(dark ? 'light' : 'dark')} title={'Tema: ' + { system: 'sistema', light: 'claro', dark: 'escuro' }[theme]}>
          <Icon name={dark ? 'sun' : 'moon'} /><span>{dark ? 'Tema claro' : 'Tema escuro'}</span></button>
      </div>
    </aside>
    <main className="workspace" aria-busy={busy}>
      <header className="tabbar" role="tablist" aria-label="Repositórios abertos">
        {tabs.map(item => <div key={item.path} role="tab" aria-selected={item.path === repo?.path} className="repo-tab" title={item.path}>
          <button className="plain tab-open" disabled={busy} onClick={() => openTab(item.path)}>{item.name}</button>
          <button className="plain tab-close" aria-label={'Fechar ' + item.name} onClick={() => closeTab(item.path)}><Icon name="close" size={12} /></button>
        </div>)}
        <button className="plain tab-add" title="Abrir repositório" aria-label="Abrir repositório" disabled={busy} onClick={browse}><Icon name="plus" size={14} /></button>
      </header>
      <div className="content">
        {progress && <div className="progress-panel" role="status" aria-live="polite">
          <div className="progress-text"><strong>{{ fetch: 'Fetch', pull: 'Pull', push: 'Push', clone: 'Clone' }[progress.action]} em andamento</strong>
            <span className="mono">{progress.line}</span></div>
          {(() => {
            const percent = /(\d{1,3})%/.exec(progress.line)?.[1]
            return <div className={'progress-track' + (percent ? '' : ' indeterminate')}><i style={percent ? { width: Math.min(100, Number(percent)) + '%' } : undefined} /></div>
          })()}
          <button className="secondary" disabled={cancelling} onClick={() => {
            setCancelling(true)
            void window.marco.cancel().catch(() => setCancelling(false))
          }}>{cancelling ? 'Cancelando…' : 'Cancelar'}</button>
        </div>}
        {error && <div className="alert" role="alert"><span>{error}</span><button className="plain icon-button" aria-label="Fechar aviso" onClick={() => { setError(''); setUntrusted(null) }}><Icon name="close" size={13} /></button>
          {untrusted && <div className="trust-box">
            <p>Pasta: <span className="mono">{untrusted}</span></p>
            <p>Isso acontece com discos externos ou pastas criadas em outra instalação do Windows. Confie apenas em pastas que são suas.
              A liberação fica salva só no GitTrama e não altera a configuração global do Git.</p>
            <button className="primary" disabled={busy} onClick={() => { const target = untrusted; void operation(() => window.marco.trust(target), true) }}>Confiar nesta pasta e abrir</button>
          </div>}
        </div>}
        {repo ? <RepositoryView key={repo.path} repo={repo} revision={revision} busy={busy} act={act} ask={setPrompt}
          view={view} setView={setView} undo={undo} runUndo={direction => void runUndo(direction)} refresh={refresh} />
          : <section className="welcome">
            <div className="welcome-mark" aria-hidden="true"><span /><span /><span /><span /></div>
            <h1>Bem-vindo ao GitTrama</h1>
            <p>Abra uma pasta com Git, clone um repositório remoto ou comece um projeto novo.</p>
            <div className="welcome-actions">
              <button className="welcome-card" onClick={browse} disabled={busy}><Icon name="folder" size={22} /><strong>Abrir</strong><small>Pasta já versionada</small></button>
              <button className="welcome-card" onClick={() => setCloning(true)} disabled={busy}><Icon name="clone" size={22} /><strong>Clonar</strong><small>GitHub, GitLab ou outro</small></button>
              <button className="welcome-card" onClick={init} disabled={busy}><Icon name="plus" size={22} /><strong>Criar</strong><small>Repositório novo</small></button>
            </div>
            <p className="list-note">Ctrl+K abre a paleta de comandos.</p>
          </section>}
      </div>
      <footer className="footer"><span className={busy ? 'indicator loading' : 'indicator'} />
        <span role="status">{busy ? 'Consultando o Git…' : repo ? repo.path : 'Pronto'}</span>
        {notice && <span className="notice" role="status">{notice}</span>}
      </footer>
    </main>
    {prompt && <Prompt spec={prompt} close={() => setPrompt(null)} act={action => void act(action)} />}
    {palette && <CommandPalette commands={commands} close={() => setPalette(false)} />}
    {cloning && <CloneDialog close={() => setCloning(false)} clone={(url, folder) => void operation(() => window.marco.clone(url, folder), true)} />}
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
