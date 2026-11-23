import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Action, Change, Commit, DiffQuery, MarcoApi, Overview, Recent, Ref, RemoteProgress, Repository, Result } from './contracts.ts'
import { CommitGraph } from './graph.tsx'
import { Reviews } from './reviews.tsx'
import { splitPatch } from './patch.ts'
import './renderer.css'

declare global {
  interface Window { marco: MarcoApi }
}

const kinds = { worktree: 'Repositório local', 'linked-worktree': 'Worktree vinculada', bare: 'Repositório bare' }
const statusNames: Record<string, string> = {
  '.': '—', M: 'Modificado', A: 'Adicionado', D: 'Excluído', R: 'Renomeado',
  C: 'Copiado', T: 'Tipo alterado', U: 'Conflito', '?': 'Não rastreado',
}
const tabs = [
  { key: 'all', label: 'Todos' },
  { key: 'index', label: 'Em stage' },
  { key: 'worktree', label: 'Na pasta' },
  { key: 'conflict', label: 'Conflitos' },
] as const
type Filter = typeof tabs[number]['key']

function includes(change: Change, filter: Filter) {
  if (filter === 'all') return true
  if (filter === 'conflict') return change.kind === 'conflict'
  return change.kind !== 'conflict' && change[filter] !== '.'
}

function Status({ code }: { code: string }) {
  const className = code === '.' ? 'muted-status' : code === 'D' || code === 'U'
    ? 'status danger' : code === 'A' ? 'status good' : 'status'
  return <span className={className}>{statusNames[code] ?? code}</span>
}

function ChangeList({ repo, busy, diff, act, ask, lastSubject }: {
  repo: Repository; busy: boolean; diff: (query: DiffQuery) => void;
  act: (action: Action) => void; ask: (prompt: PromptSpec) => void; lastSubject: string | null
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const counts = Object.fromEntries(tabs.map(tab => [tab.key, repo.changes.filter(change => includes(change, tab.key)).length]))
  const search = query.trim().toLocaleLowerCase()
  const matches = repo.changes.filter(change => includes(change, filter) &&
    [change.path, change.originalPath].some(name => name?.toLocaleLowerCase().includes(search)))
  const branch = repo.branch ?? (repo.head ? 'HEAD destacado' : '—')

  return <>
    <dl className="metadata">
      <div><dt>Branch</dt><dd title={branch}><span className="branch-dot" />{branch}</dd></div>
      <div><dt>HEAD</dt><dd className="mono" title={repo.head ?? undefined}>{repo.head?.slice(0, 12) ?? 'Sem commits'}</dd></div>
      <div><dt>Upstream</dt><dd title={repo.upstream ?? undefined}>{repo.upstream ?? '—'}{repo.upstream && <small>↑ {repo.ahead} &nbsp; ↓ {repo.behind}</small>}</dd></div>
    </dl>
    <section className="changes" aria-labelledby="changes-title">
      <div className="changes-heading">
        <h2 id="changes-title">Alterações</h2>
        {repo.kind !== 'bare' && <input type="search" aria-label="Filtrar arquivos" placeholder="Filtrar arquivos" value={query} onChange={event => setQuery(event.target.value)} />}
      </div>
      {repo.kind === 'bare'
        ? <div className="no-changes">Este repositório bare não tem pasta de trabalho.</div>
        : <>
          <div className="filters" aria-label="Tipo de alteração">
            {tabs.map(tab => <button key={tab.key} aria-pressed={filter === tab.key} onClick={() => setFilter(tab.key)}>
              {tab.label} <span>{counts[tab.key]}</span>
            </button>)}
          </div>
          {matches.length > 0 ? <div className="table-scroll"><table>
            <thead><tr><th scope="col">Arquivo</th><th scope="col">Stage</th><th scope="col">Pasta de trabalho</th><th scope="col">Ações</th></tr></thead>
            <tbody>{matches.map(change => {
              const segments = change.path.split('/')
              const name = segments.pop()
              return <tr key={change.path}>
                <td title={change.path}><button className="file-name plain" onClick={() => diff(change.kind === 'conflict'
                  ? { source: 'conflict', path: change.path, side: 'ours' }
                  : { source: change.worktree === '.' ? 'index' : 'worktree', path: change.path })}>{name}</button>
                  <span className="file-directory">{change.originalPath ? 'de ' + change.originalPath : segments.join('/')}</span>
                  {change.kind === 'conflict' && <span className="status danger">Conflito</span>}
                </td>
                <td><Status code={change.index} /></td><td><Status code={change.worktree} /></td>
                <td className="file-actions">{change.kind === 'conflict'
                  ? <button className="plain" disabled={busy} onClick={() => diff({ source: 'conflict', path: change.path, side: 'ours' })}>Resolver</button>
                  : <>
                    {change.worktree !== '.' && <button className="plain" disabled={busy} onClick={() => act({ type: 'stage', path: change.path })}>Incluir</button>}
                    {change.index !== '.' && <button className="plain" disabled={busy} onClick={() => act({ type: 'unstage', path: change.path })}>Retirar</button>}
                    {change.worktree !== '.' && !(change.index === 'A' && change.kind === 'tracked') && <button className="plain danger-text" disabled={busy} onClick={() => ask({
                      title: change.kind === 'untracked' ? 'Excluir arquivo não rastreado' : 'Descartar alterações',
                      description: change.path + (change.kind === 'untracked' ? ' será apagado do disco.' : ' voltará à versão do stage.') + ' Esta ação não pode ser desfeita.',
                      build: () => ({ type: 'discard', path: change.path }),
                    })}>Descartar</button>}
                  </>}</td>
              </tr>
            })}</tbody>
          </table></div> : <div className="no-changes">
            {repo.changes.length ? 'Nenhum arquivo corresponde ao filtro.' : 'A pasta de trabalho está limpa.'}
          </div>}
          <div className="changes-heading commit-footer">
            <div className="filter-row">
              <button className="secondary" disabled={busy || !repo.changes.some(change => change.worktree !== '.' && change.kind !== 'conflict')}
                onClick={() => act({ type: 'stageAll' })}>Incluir tudo</button>
              <button className="secondary" disabled={busy || !repo.changes.some(change => change.index !== '.' && change.kind !== 'conflict')}
                onClick={() => act({ type: 'unstageAll' })}>Retirar tudo</button>
            </div>
            <button className="primary" disabled={busy || !(repo.changes.some(change => change.index !== '.' && change.kind !== 'conflict') || repo.head)}
              onClick={() => ask({
                title: 'Criar commit', label: 'Mensagem do commit', multiline: true,
                option: repo.head ? { label: 'Corrigir o último commit (amend)', initial: lastSubject ?? undefined } : undefined,
                build: (message, amend) => amend || repo.changes.some(change => change.index !== '.' && change.kind !== 'conflict')
                  ? { type: 'commit', message, amend } : null,
              })}>Criar commit</button>
          </div>
        </>}
    </section>
  </>
}

type PromptSpec = {
  title: string; description?: string; label?: string; initial?: string; multiline?: boolean;
  option?: { label: string; initial?: string };
  build: (value: string, checked: boolean) => Action | null
}

function Prompt({ spec, close, act }: { spec: PromptSpec; close: () => void; act: (action: Action) => void }) {
  const [value, setValue] = useState(spec.initial ?? '')
  const [checked, setChecked] = useState(false)
  const submit = () => {
    const action = spec.build(value.trim(), checked)
    if (!action) return
    close()
    act(action)
  }
  return <div className="dialog-overlay" onKeyDown={event => { if (event.key === 'Escape') close() }}>
    <form role="dialog" aria-modal="true" aria-label={spec.title} className="prompt" onSubmit={event => {
      event.preventDefault()
      submit()
    }}>
      <h2>{spec.title}</h2>
      {spec.description && <p>{spec.description}</p>}
      {spec.label && <label>{spec.label}{spec.multiline
        ? <textarea autoFocus rows={6} value={value} onChange={event => setValue(event.target.value)} required
          onKeyDown={event => { if (event.key === 'Enter' && event.ctrlKey && value.trim()) { event.preventDefault(); submit() } }} />
        : <input autoFocus value={value} onChange={event => setValue(event.target.value)} required />}</label>}
      {spec.option && <label className="check-option"><input type="checkbox" checked={checked} onChange={event => {
        setChecked(event.target.checked)
        if (event.target.checked && !value.trim() && spec.option?.initial) setValue(spec.option.initial)
      }} />{spec.option.label}</label>}
      {spec.multiline && <small className="hint">Ctrl+Enter confirma.</small>}
      <div><button type="button" className="secondary" onClick={close}>Cancelar</button><button className="primary">Confirmar</button></div>
    </form>
  </div>
}

function DiffPanel({ repo, query, choose, close, busy, ask, act }: {
  repo: Repository; query: DiffQuery; choose: (query: DiffQuery) => void; close: () => void;
  busy: boolean; ask: (spec: PromptSpec) => void; act: (action: Action) => void
}) {
  const [content, setContent] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [failure, setFailure] = useState('')
  useEffect(() => {
    let stale = false
    setContent(null)
    setFailure('')
    window.marco.diff(repo.path, query).then(result => {
      if (stale) return
      if (result.ok) { setContent(result.value); setDraft(result.value) }
      else setFailure(result.message)
    }).catch(() => { if (!stale) setFailure('Não foi possível carregar a comparação.') })
    return () => { stale = true }
  }, [repo, query])
  const commitDiff = query.source === 'commit' || query.source === 'review'
  const editing = query.source === 'conflict' && query.side === 'working'
  const fileChange = query.source === 'index' || query.source === 'worktree'
    ? repo.changes.find(change => change.path === query.path) : undefined
  const hunked = fileChange?.kind === 'tracked' && content && !failure && !content.endsWith('[Prévia truncada]\n')
    && (query.source === 'index' || query.source === 'worktree') ? splitPatch(content) : null
  const colored = (line: string, index: number) => <span key={index} className={line.startsWith('+') ? 'diff-added'
    : line.startsWith('-') ? 'diff-removed' : line.startsWith('@@') ? 'diff-hunk' : ''}>{line || ' '}</span>
  const [picked, setPicked] = useState<Record<number, number[]>>({})
  useEffect(() => setPicked({}), [content])
  const toggle = (hunk: number, line: number) => setPicked(current => {
    const list = current[hunk] ?? []
    const next = list.includes(line) ? list.filter(item => item !== line) : [...list, line].sort((a, b) => a - b)
    return { ...current, [hunk]: next }
  })
  const hunkAction = (mode: 'stage' | 'unstage' | 'discard', index: number, hunk: string) => {
    const lines = picked[index]?.length ? picked[index] : undefined
    act({ type: 'hunk', path: (query as { path: string }).path, mode, index, hunk, lines })
  }
  return <aside className="diff-pane" aria-label="Inspeção de alterações">
    <div className="changes-heading"><h2>{query.source === 'review' ? 'Diff da revisão' : query.source === 'commit' ? 'Diff do commit' : 'Comparação'}</h2>
      <button className="plain" aria-label="Fechar comparação" onClick={close}>×</button></div>
    <div className="diff-title" title={commitDiff ? query.oid : query.path}>{commitDiff ? query.oid.slice(0, 12) : query.path}</div>
    {query.source === 'conflict' && <div className="filter-row">
      {(['base', 'ours', 'theirs', 'working'] as const).map(side =>
        <button className="plain" key={side} aria-pressed={query.side === side} onClick={() => choose({ ...query, side })}>{{ base: 'Base', ours: 'Versão atual', theirs: 'Outra versão', working: 'Editar' }[side]}</button>)}
    </div>}
    {query.source === 'index' || query.source === 'worktree' ? <div className="filter-row">
      <button className="plain" aria-pressed={query.source === 'index'} onClick={() => choose({ source: 'index', path: query.path })}>Stage</button>
      <button className="plain" aria-pressed={query.source === 'worktree'} onClick={() => choose({ source: 'worktree', path: query.path })}>Pasta de trabalho</button>
    </div> : null}
    {editing && !failure && content !== null ? <>
      <textarea className="conflict-editor" aria-label="Editar conteúdo do conflito" value={draft} onChange={event => setDraft(event.target.value)} />
      <div className="filter-row"><button className="primary" disabled={busy} onClick={() => ask({
        title: 'Salvar e marcar como resolvido', description: query.path,
        build: () => ({ type: 'editConflict', path: query.path, expected: content, content: draft }),
      })}>Salvar resolução</button></div>
    </> : hunked ? <div className="hunk-list" aria-live="polite">
      <pre className="hunk-header">{hunked.header.replace(/\n$/, '').split('\n').map((line, index) => <span key={index}>{line}</span>)}</pre>
      <p className="hunk-tip">Clique nas linhas + ou − para escolher só algumas.</p>
      {hunked.hunks.map((hunk, index) => {
        const count = picked[index]?.length ?? 0
        const unit = count ? (count === 1 ? '1 linha' : count + ' linhas') : 'trecho'
        const lines = picked[index]
        return <section className="hunk" key={index + ':' + hunk.slice(0, 80)} aria-label={'Trecho ' + (index + 1)}>
          <div className="hunk-bar">
            <span className="directory">Trecho {index + 1} de {hunked.hunks.length}</span>
            {count > 0 && <button className="plain" onClick={() => setPicked(current => ({ ...current, [index]: [] }))}>Limpar seleção</button>}
            {query.source === 'worktree'
              ? <>
                <button className="plain" disabled={busy} onClick={() => hunkAction('stage', index, hunk)}>Incluir {unit}</button>
                <button className="plain danger-text" disabled={busy} onClick={() => ask({
                  title: 'Descartar ' + unit, description: (count ? 'As linhas escolhidas do trecho ' : 'O trecho ') + (index + 1) + ' de ' + query.path + ' voltarão à versão do stage. Esta ação não pode ser desfeita.',
                  build: () => ({ type: 'hunk', path: query.path, mode: 'discard', index, hunk, lines: lines?.length ? lines : undefined }),
                })}>Descartar {unit}</button>
              </>
              : <button className="plain" disabled={busy} onClick={() => hunkAction('unstage', index, hunk)}>Retirar {unit}</button>}
          </div>
          <pre>{hunk.replace(/\n$/, '').split('\n').map((line, lineIndex) => line.startsWith('+') || line.startsWith('-')
            ? <span key={lineIndex} role="checkbox" tabIndex={0} aria-checked={!!lines?.includes(lineIndex)}
              className={(line.startsWith('+') ? 'diff-added' : 'diff-removed') + ' pickable' + (lines?.includes(lineIndex) ? ' picked' : '')}
              onClick={() => toggle(index, lineIndex)}
              onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); toggle(index, lineIndex) } }}>{line}</span>
            : colored(line, lineIndex))}</pre>
        </section>
      })}
    </div> : <pre aria-live="polite">{failure || (content === null ? 'Carregando…' : !content ? 'Nenhuma diferença neste contexto.' : ((all: string[], patchStart: number) => all.map((line, index) =>
      <span key={index} className={query.source === 'conflict' || patchStart < 0 || index < patchStart ? '' : line.startsWith('+') ? 'diff-added' : line.startsWith('-') ? 'diff-removed' : line.startsWith('@@') ? 'diff-hunk' : ''}>{line || '\u00a0'}</span>))(
      content.split('\n').slice(0, 10000),
      query.source === 'commit' ? content.split('\n').slice(0, 10000).findIndex(line => line.startsWith('diff --git ')) : 0))}</pre>}
    {query.source === 'conflict' && !editing && <div className="filter-row">
      {(['ours', 'theirs', 'edited'] as const).map(side => <button key={side} className="secondary" disabled={busy} onClick={() =>
        ask({ title: { ours: 'Usar versão atual', theirs: 'Usar outra versão', edited: 'Marcar edição local como resolvida' }[side], description: query.path, build: () => ({ type: 'resolve', path: query.path, side }) })}>
        {{ ours: 'Usar atual', theirs: 'Usar outra', edited: 'Marcar resolvido' }[side]}
      </button>)}
    </div>}
  </aside>
}

function BranchControls({ refs, repo, busy, act, ask, preview }: {
  refs: Ref[]; repo: Repository; busy: boolean; act: (action: Action) => void; ask: (prompt: PromptSpec) => void;
  preview: (oid: string) => void
}) {
  const [filter, setFilter] = useState('')
  const [target, setTarget] = useState('')
  const visible = refs.filter(ref => ref.short.toLowerCase().includes(filter.trim().toLowerCase()))
  const chosen = refs.find(ref => ref.name === target)
  const local = chosen?.type === 'local' ? chosen : null
  const canChange = repo.kind !== 'bare' && !busy
  return <section className="changes side-card" aria-label="Branches e tags">
    <div className="changes-heading"><h2>Branches e tags</h2><button className="plain" disabled={!canChange}
      onClick={() => ask({ title: 'Criar branch', label: 'Nome da branch', build: branch => ({ type: 'create', branch }) })}>+ Branch</button></div>
    <input type="search" aria-label="Filtrar branches e tags" placeholder="Filtrar referências" value={filter} onChange={event => setFilter(event.target.value)} />
    <div className="ref-list">
      {visible.map(ref => <button key={ref.name} className="ref-option" aria-pressed={target === ref.name}
        title={ref.name} onClick={() => setTarget(ref.name)}>
        <span>{ref.type === 'local' ? 'Branch' : ref.type === 'remote' ? 'Remoto' : 'Tag'}</span>
        <strong>{ref.short}</strong>
        {ref.type === 'local' && ref.short === repo.branch && <small>Atual</small>}
      </button>)}
      {!visible.length && <p>Nenhuma referência encontrada.</p>}
    </div>
    {chosen && <div className="filter-row branch-actions">
      <button className="plain" onClick={() => preview(chosen.oid)}>Ver diff</button>
      {local && <>
        <button className="plain" disabled={!canChange || local.short === repo.branch} onClick={() => act({ type: 'switch', branch: local.short })}>Trocar</button>
        <button className="plain" disabled={!canChange} onClick={() =>
          ask({ title: 'Renomear branch', label: 'Novo nome', initial: local.short, build: to => ({ type: 'rename', from: local.short, to }) })}>Renomear</button>
        <button className="plain" disabled={!canChange || local.short === repo.branch || !repo.head} onClick={() =>
          ask({ title: 'Integrar branch (merge)', description: 'Integrar ' + local.short + ' na branch atual.', build: () => ({ type: 'merge', branch: local.short }) })}>Merge</button>
        <button className="plain" disabled={!canChange || local.short === repo.branch || !repo.head} onClick={() =>
          ask({ title: 'Reaplicar commits (rebase)', description: 'Reaplicar os commits da branch atual sobre ' + local.short + '.', build: () => ({ type: 'rebase', branch: local.short }) })}>Rebase</button>
        <button className="plain" disabled={busy || local.short === repo.branch} onClick={() =>
          act({ type: 'worktreeAdd', branch: local.short })}>Nova worktree</button>
        <button className="plain danger-text" disabled={!canChange || local.short === repo.branch} onClick={() => ask({
          title: 'Excluir branch', description: 'Excluir a branch ' + local.short + '. Commits que não estão em outra branch ficam inacessíveis se a exclusão for forçada.',
          option: { label: 'Forçar exclusão mesmo sem merge' },
          build: (_value, force) => ({ type: 'deleteBranch', branch: local.short, force }),
        })}>Excluir</button>
      </>}
      {chosen.type === 'remote' && !chosen.short.endsWith('/HEAD') && <button className="plain" disabled={!canChange}
        onClick={() => act({ type: 'track', remoteBranch: chosen.short })}>Criar branch local</button>}
      {chosen.type === 'tag' && <button className="plain danger-text" disabled={busy} onClick={() => ask({
        title: 'Excluir tag', description: 'Excluir a tag local ' + chosen.short + '.', build: () => ({ type: 'deleteTag', name: chosen.short }),
      })}>Excluir tag</button>}
    </div>}
  </section>
}

type View = 'history' | 'changes' | 'worktrees' | 'stash' | 'network' | 'reviews'

function RepositoryView({ repo, busy, refresh, act, ask, revision }: {
  repo: Repository; busy: boolean; refresh: () => void; act: (action: Action) => void; ask: (spec: PromptSpec) => void; revision: number
}) {
  const [view, setView] = useState<View>('history')
  const [overview, setOverview] = useState<Overview | null>(null)
  const [commits, setCommits] = useState<Commit[]>([])
  const [tips, setTips] = useState<string[]>([])
  const [query, setQuery] = useState<DiffQuery | null>(null)
  const [selected, setSelected] = useState<Commit | null>(null)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [historyError, setHistoryError] = useState('')
  useEffect(() => {
    let stale = false
    setLoading(true)
    setHistoryError('')
    Promise.all([window.marco.overview(repo.path), window.marco.history(repo.path, 0)]).then(([existing, first]) => {
      if (stale) return
      if (existing.ok) setOverview(existing.value)
      else setHistoryError(existing.message)
      if (first.ok) {
        setCommits(first.value.commits)
        setTips(first.value.tips)
        setMore(first.value.more)
      } else setHistoryError(first.message)
    }).catch(() => { if (!stale) setHistoryError('Não foi possível consultar o repositório.') })
      .finally(() => { if (!stale) setLoading(false) })
    return () => { stale = true }
  }, [repo.path, repo.head, repo.branch, revision])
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
  const preview = (oid: string) => { setView('history'); setQuery({ source: 'commit', oid }) }
  const dismiss = () => { setQuery(null); setSelected(null) }
  const switchView = (next: View) => { setView(next); if (view !== next) dismiss() }
  const operation = overview?.operation
  return <>
    <section className="repo-header" aria-label="Repositório ativo">
      <div className="repo-title"><span className="eyebrow">{kinds[repo.kind]}</span><h1>{repo.name}</h1>
        <p title={repo.path} className="directory">{repo.path}</p></div>
      <button className="secondary" onClick={refresh} disabled={busy || loading}>↻ Atualizar</button>
    </section>
    {historyError && <div className="alert" role="alert">{historyError}</div>}
    {operation && <div className="operation-bar">
      <strong>{operation} em andamento</strong>
      <button className="plain" onClick={() => switchView('changes')}>Ver alterações</button>
      <button className="secondary" disabled={busy} onClick={() => act({ type: 'operation', operation, step: 'continue' })}>Continuar</button>
      {operation !== 'merge' && <button className="secondary" disabled={busy} onClick={() => ask({
        title: 'Pular a etapa atual', description: 'O Git vai descartar a etapa atual da operação.', build: () => ({ type: 'operation', operation, step: 'skip' }),
      })}>Pular</button>}
      <button className="secondary" disabled={busy} onClick={() => ask({
        title: 'Cancelar ' + operation, description: 'O Git tentará restaurar o estado anterior à operação.', build: () => ({ type: 'operation', operation, step: 'abort' }),
      })}>Abortar</button>
    </div>}
    <nav className="workspace-tabs" aria-label="Navegação do repositório">
      {([['history', 'Histórico'], ['changes', 'Alterações'], ['worktrees', 'Worktrees'], ['stash', 'Stash'], ['network', 'Remotos'], ['reviews', 'Revisões']] as const)
        .map(([key, label]) => <button key={key} aria-pressed={view === key} onClick={() => switchView(key)}>
          {label}{key === 'changes' && <span>{repo.changes.length}</span>}</button>)}
    </nav>
    <div className={'repo-layout' + (query ? ' with-diff' : '')}>
      <div className="repo-center">
        {view === 'history' && <section className="changes history-panel" aria-label="Histórico">
          <div className="changes-heading"><h2>Histórico de commits</h2>
            <span className="directory">{repo.branch ?? 'HEAD destacado'}</span></div>
          <CommitGraph commits={commits} refs={overview?.refs ?? []} head={repo.head}
            selected={selected?.oid ?? null} select={commit => { setSelected(commit); setQuery({ source: 'commit', oid: commit.oid }) }}
            more={more} load={() => void moreCommits()} loading={loading} />
          {selected && <div className="commit-actions"><span className="directory">{selected.author} · {selected.date.slice(0, 10)} · {selected.oid.slice(0, 12)}</span>
            <div className="filter-row"><button className="plain" disabled={busy || repo.kind === 'bare'} onClick={() =>
              ask({ title: 'Aplicar commit (cherry-pick)', description: selected.subject, build: () => ({ type: 'cherryPick', oid: selected.oid }) })}>Cherry-pick</button>
            <button className="plain" disabled={busy || repo.kind === 'bare'} onClick={() =>
              ask({ title: 'Reverter commit', description: 'Criar um novo commit que desfaz: ' + selected.subject, build: () => ({ type: 'revert', oid: selected.oid }) })}>Reverter</button>
            <button className="plain" disabled={busy} onClick={() =>
              ask({ title: 'Criar tag', label: 'Nome da tag', description: 'Tag no commit ' + selected.oid.slice(0, 12), build: name => ({ type: 'tag', name, oid: selected.oid }) })}>Tag</button>
            {(['soft', 'mixed', 'hard'] as const).map(mode => <button key={mode} className={'plain' + (mode === 'hard' ? ' danger-text' : '')}
              disabled={busy || repo.kind === 'bare' || !repo.branch} onClick={() => ask({
                title: 'Reset ' + mode, description: {
                  soft: 'Mover ' + repo.branch + ' para este commit mantendo stage e arquivos.',
                  mixed: 'Mover ' + repo.branch + ' para este commit, limpar o stage e manter os arquivos.',
                  hard: 'Mover ' + repo.branch + ' para este commit e APAGAR alterações não commitadas. Esta ação não pode ser desfeita.',
                }[mode], build: () => ({ type: 'reset', oid: selected.oid, mode }),
              })}>Reset {mode}</button>)}</div></div>}
        </section>}
        {view === 'changes' && <ChangeList repo={repo} busy={busy} diff={setQuery} act={act} ask={ask}
          lastSubject={commits.find(commit => commit.oid === repo.head)?.subject ?? null} />}
        {view === 'worktrees' && <section className="changes"><div className="changes-heading"><h2>Worktrees</h2></div>
          <p className="list-note">Para criar uma worktree, selecione uma branch no painel lateral.</p>
          {overview?.worktrees.map(item => <div className="data-row" key={item.path}>
            <div><strong>{item.branch ?? (item.bare ? 'Bare' : 'HEAD destacado')}</strong><small>{item.path}{item.locked ? ' · bloqueada' : ''}</small></div>
            <button className="plain" disabled={busy || item.bare || item.path === repo.path} onClick={() => act({ type: 'worktreeOpen', path: item.path })}>Abrir</button>
            <button className="plain" disabled={busy || item.bare || item.locked || item.path === repo.path} onClick={() => ask({
              title: 'Remover worktree', description: item.path, build: () => ({ type: 'worktreeRemove', path: item.path }),
            })}>Remover</button>
          </div>)}
        </section>}
        {view === 'stash' && <section className="changes"><div className="changes-heading"><h2>Stash</h2>
          <button className="secondary" disabled={busy || !repo.changes.length || repo.kind === 'bare'} onClick={() =>
            ask({ title: 'Guardar alterações no stash', label: 'Descrição', build: message => ({ type: 'stashSave', message }) })}>Guardar alterações</button></div>
          {!overview?.stashes.length && <div className="no-changes">Nenhum stash neste repositório.</div>}
          {overview?.stashes.map(item => <div className="data-row" key={item.key}>
            <div><strong>{item.subject}</strong><small>{item.key}</small></div>
            <button className="plain" disabled={busy} onClick={() => act({ type: 'stashApply', oid: item.oid })}>Aplicar</button>
            <button className="plain" disabled={busy} onClick={() => ask({ title: 'Aplicar e remover stash', description: item.subject, build: () => ({ type: 'stashPop', oid: item.oid }) })}>Pop</button>
            <button className="plain" disabled={busy} onClick={() => ask({ title: 'Excluir stash', description: item.subject, build: () => ({ type: 'stashDrop', oid: item.oid }) })}>Excluir</button>
          </div>)}</section>}
        {view === 'network' && <section className="changes"><div className="changes-heading"><h2>Remotos</h2></div>
          {!overview?.remotes.length && <div className="no-changes">Nenhum remoto configurado no repositório.</div>}
          {overview?.remotes.map(remote => <div className="data-row" key={remote}>
            <div><strong>{remote}</strong>{repo.upstream?.startsWith(remote + '/') && <small>{repo.upstream} · ↑ {repo.ahead} ↓ {repo.behind}</small>}</div>
            <button className="secondary" disabled={busy} onClick={() => act({ type: 'fetch', remote })}>Fetch</button>
            <button className="secondary" disabled={busy || !repo.branch || repo.kind === 'bare'} onClick={() => act({ type: 'pull', remote })}>Pull</button>
            <button className="primary" disabled={busy || !repo.branch || repo.kind === 'bare'} onClick={() => ask({
              title: 'Publicar commits (push)', description: 'Enviar a branch ' + repo.branch + ' para ' + remote + '.', build: () => ({ type: 'push', remote }),
            })}>Push</button>
          </div>)}</section>}
        {view === 'reviews' && <Reviews repo={repo} preview={setQuery} />}
      </div>
      {query ? <DiffPanel repo={repo} query={query} choose={setQuery} close={dismiss} busy={busy} ask={ask} act={act} />
        : <BranchControls refs={overview?.refs ?? []} repo={repo} busy={busy} act={act} ask={ask} preview={preview} />}
    </div>
  </>
}

function App() {
  const [recent, setRecent] = useState<Recent[]>([])
  const [repo, setRepo] = useState<Repository | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [prompt, setPrompt] = useState<PromptSpec | null>(null)

  function apply(result: Result<Repository> | null, remember: boolean) {
    if (!result) return
    if (!result.ok) {
      setError(result.message)
      setUntrusted(result.untrusted ?? null)
      return
    }
    setUntrusted(null)
    setRepo(result.value)
    if (remember) {
      const { path, name, kind } = result.value
      setRecent(items => [{ path, name, kind }, ...items.filter(item => item.path !== path)].slice(0, 12))
    }
  }

  const [untrusted, setUntrusted] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const [progress, setProgress] = useState<RemoteProgress | null>(null)
  const [cancelling, setCancelling] = useState(false)
  useEffect(() => window.marco.onProgress(value => {
    setProgress(value)
    if (!value) setCancelling(false)
  }), [])
  const busyRef = useRef(true)
  busyRef.current = busy || prompt !== null
  const hasRepo = repo !== null

  useEffect(() => {
    window.marco.initial().then(data => {
      setRecent(data.recent)
      apply(data.active, false)
    }).catch(() => setError('Não foi possível iniciar o GitTrama.')).finally(() => setBusy(false))
  }, [])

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
    try { apply(await call(), remember) }
    catch { setError('O GitTrama não conseguiu concluir a operação.') }
    finally { setBusy(false) }
  }
  const browse = () => void operation(window.marco.browse, true)
  async function act(action: Action) {
    if (!repo) return
    setBusy(true)
    setError('')
    try {
      const result = await window.marco.act(repo.path, action)
      if (!result) return
      if (!result.ok) { setError(result.message); return }
      apply({ ok: true, value: result.value.repository }, action.type === 'worktreeOpen')
      setRevision(value => value + 1)
      if (result.value.message) setError(result.value.message)
    } catch { setError('O GitTrama não conseguiu concluir a operação.') }
    finally { setBusy(false) }
  }

  return <div className="shell">
    <aside className="rail">
      <div className="brand"><span className="brand-icon" aria-hidden="true"><i /><i /><i /></span><span>GitTrama</span></div>
      <button className="primary rail-open" disabled={busy} onClick={browse}><span aria-hidden="true">＋</span> Abrir repositório</button>
      <nav aria-label="Repositórios recentes" className="recent">
        <h2>Recentes</h2>
        {recent.length === 0 && <p>Nenhum repositório aberto.</p>}
        {recent.map(item => <button className="recent-item" key={item.path} aria-current={repo?.path === item.path || undefined}
          title={item.path} disabled={busy} onClick={() => void operation(() => window.marco.openRecent(item.path), true)}>
          <span className="repo-icon" aria-hidden="true">◇</span>
          <span><strong>{item.name}</strong><small>{kinds[item.kind]}</small></span>
        </button>)}
      </nav>
    </aside>
    <main className="workspace" aria-busy={busy}>
      <header className="topbar"><span>Área de trabalho</span><span className="topbar-separator">/</span><strong>{repo?.name ?? 'Repositórios'}</strong></header>
      <div className="content">
        {progress && <div className="progress-panel" role="status" aria-live="polite">
          <div className="progress-text"><strong>{{ fetch: 'Fetch', pull: 'Pull', push: 'Push' }[progress.action]} em andamento</strong>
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
        {error && <div className="alert" role="alert">{error}
          {untrusted && <div className="trust-box">
            <p>Pasta: <span className="mono">{untrusted}</span></p>
            <p>Isso acontece com discos externos ou pastas criadas em outra instalação do Windows. Confie apenas em pastas que são suas.
              A liberação fica salva só no GitTrama e não altera a configuração global do Git.</p>
            <button className="primary" disabled={busy} onClick={() => {
              const target = untrusted
              void operation(() => window.marco.trust(target), true)
            }}>Confiar nesta pasta e abrir</button>
          </div>}
        </div>}
        {repo ? <RepositoryView key={repo.path} repo={repo} revision={revision} busy={busy}
          refresh={() => { setRevision(value => value + 1); void operation(window.marco.refresh, false) }} act={action => void act(action)} ask={setPrompt} />
          : <section className="welcome">
            <div className="welcome-mark" aria-hidden="true"><span /><span /><span /><span /></div>
            <h1>Abra um repositório Git</h1>
            <p>Escolha uma pasta para consultar a branch atual e revisar as alterações nos seus arquivos.</p>
            <button className="primary" onClick={browse} disabled={busy}><span aria-hidden="true">＋</span> Escolher pasta</button>
          </section>}
      </div>
      <footer className="footer"><span className={busy ? 'indicator loading' : 'indicator'} />
        <span role="status">{busy ? 'Consultando o Git…' : repo ? 'Repositório aberto' : 'Pronto'}</span>
      </footer>
    </main>
    {prompt && <Prompt spec={prompt} close={() => setPrompt(null)} act={action => void act(action)} />}
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
