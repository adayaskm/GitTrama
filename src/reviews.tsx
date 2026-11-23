import { useEffect, useState } from 'react'
import type { DiffQuery, Repository, Review, ReviewRemote, Result } from './contracts.ts'

export function Reviews({ repo, preview }: { repo: Repository; preview: (query: DiffQuery) => void }) {
  const [remotes, setRemotes] = useState<ReviewRemote[]>([])
  const [remote, setRemote] = useState('')
  const [items, setItems] = useState<Review[]>([])
  const [page, setPage] = useState(0)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState<'token' | 'create' | null>(null)
  const [token, setToken] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [head, setHead] = useState(repo.branch ?? '')
  const [base, setBase] = useState('')
  const target = remotes.find(item => item.remote === remote)
  const label = target?.provider === 'github' ? 'Pull request' : 'Merge request'

  useEffect(() => {
    let stale = false
    window.marco.reviewRemotes(repo.path).then(result => {
      if (stale) return
      if (!result.ok) { setError(result.message); return }
      setRemotes(result.value)
      setRemote(previous => result.value.some(item => item.remote === previous) ? previous : result.value[0]?.remote ?? '')
    }).catch(() => { if (!stale) setError('Não foi possível encontrar os remotos.') })
    return () => { stale = true }
  }, [repo.path])

  async function perform<T>(call: () => Promise<Result<T>>, done: (value: T) => void) {
    setBusy(true)
    setError('')
    try {
      const result = await call()
      if (result.ok) done(result.value)
      else setError(result.message)
    } catch { setError('Não foi possível concluir a operação no provedor.') }
    finally { setBusy(false) }
  }
  function load(next: number) {
    void perform(() => window.marco.reviewList(repo.path, remote, next), result => {
      setItems(previous => next === 1 ? result.items : [...previous, ...result.items])
      setPage(next)
      setMore(result.more)
    })
  }
  function switchRemote(value: string) {
    setRemote(value)
    setItems([])
    setPage(0)
    setMore(false)
    setForm(null)
    setToken('')
  }
  function changeConnection(connected: boolean) {
    setRemotes(previous => previous.map(item => item.provider === target?.provider ? { ...item, connected } : item))
    setItems([])
    setPage(0)
    setMore(false)
    setForm(null)
    setToken('')
  }

  return <section className="changes">
    <div className="changes-heading"><h2>Revisões</h2></div>
    {error && <p className="alert review-error" role="alert">{error}</p>}
    {!target ? <div className="no-changes">Adicione um remoto de github.com ou gitlab.com pelo Git para consultar revisões.</div> : <>
      <div className="filter-row review-tools">
        <label>Remoto <select value={remote} onChange={event => switchRemote(event.target.value)} disabled={busy}>
          {remotes.map(item => <option key={item.remote} value={item.remote}>{item.remote} · {item.project}</option>)}
        </select></label>
        <button className="secondary" disabled={busy} onClick={() => load(1)}>Consultar</button>
        {target.connected ? <button className="plain" disabled={busy} onClick={() =>
          void perform(() => window.marco.reviewDisconnect(repo.path, remote), () => changeConnection(false))}>Desconectar</button>
          : <button className="plain" disabled={busy} onClick={() => setForm('token')}>Conectar token</button>}
        <button className="primary" disabled={busy || !target.connected} onClick={() => setForm('create')}>Criar {label}</button>
      </div>
      {form === 'token' && <form className="review-form" onSubmit={event => {
        event.preventDefault()
        const value = token.trim()
        setToken('')
        void perform(() => window.marco.reviewConnect(repo.path, remote, value), () => changeConnection(true))
      }}>
        <label>Token de acesso pessoal<input type="password" autoComplete="off" required value={token} onChange={event => setToken(event.target.value)} /></label>
        <p className="list-note">O token é enviado ao provedor escolhido e guardado com a proteção do sistema operacional.</p>
        <button type="button" className="secondary" onClick={() => { setForm(null); setToken('') }}>Cancelar</button>
        <button className="primary" disabled={busy}>Conectar</button>
      </form>}
      {form === 'create' && <form className="review-form" onSubmit={event => {
        event.preventDefault()
        void perform(() => window.marco.reviewCreate(repo.path, remote, { title, body, head, base }), created => {
          setItems(previous => [created, ...previous.filter(item => item.number !== created.number)])
          setForm(null)
          setTitle('')
          setBody('')
        })
      }}>
        <label>Título<input required maxLength={255} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>Branch de origem<input required value={head} onChange={event => setHead(event.target.value)} /></label>
        <label>Branch de destino<input required placeholder="main" value={base} onChange={event => setBase(event.target.value)} /></label>
        <label>Descrição<textarea maxLength={20000} value={body} onChange={event => setBody(event.target.value)} /></label>
        <button type="button" className="secondary" onClick={() => setForm(null)}>Cancelar</button>
        <button className="primary" disabled={busy}>Publicar {label}</button>
      </form>}
      {!items.length && <div className="no-changes">{page ? 'Nenhuma revisão aberta.' : 'Consulte o remoto para listar as revisões abertas.'}</div>}
      {items.map(item => <div className="data-row" key={item.number}>
        <div><strong>#{item.number} {item.title}</strong><small>{item.head} → {item.base} · {item.author}</small></div>
        <button className="plain" disabled={!item.oid || busy} title="Os commits precisam estar disponíveis localmente. Faça fetch se necessário."
          onClick={() => { if (item.oid) preview({ source: 'review', remote, oid: item.oid, base: item.base, baseOid: item.baseOid }) }}>Comparar branches</button>
        <button className="secondary" disabled={busy} onClick={() =>
          void perform(() => window.marco.reviewOpen(repo.path, remote, item.number), () => {})}>Abrir no navegador</button>
      </div>)}
      {more && <button className="secondary load-more" disabled={busy} onClick={() => load(page + 1)}>Próxima página</button>}
    </>}
  </section>
}
