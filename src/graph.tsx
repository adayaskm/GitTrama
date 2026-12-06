import { useEffect, useMemo, useRef, useState } from 'react'
import type { Commit, Ref } from './contracts.ts'
import { placeCommits, type Row } from './layout.ts'
import { relativeDate } from './shared.ts'
import { Avatar } from './ui/common.tsx'

const colors = ['#399687', '#a674d6', '#d78b40', '#5b8cdb', '#bd639d', '#738e42']
const height = 41
const pitch = 14
export { placeCommits } from './layout.ts'

function Lanes({ row, width }: { row: Row; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = canvas.current
    const drawing = target?.getContext('2d')
    if (!target || !drawing) return
    const scale = Math.min(2, window.devicePixelRatio || 1)
    target.width = width * scale
    target.height = height * scale
    drawing.scale(scale, scale)
    const x = (lane: number) => Math.min(width - 8, 8 + pitch * lane)
    drawing.lineWidth = 1.6
    for (const segment of row.segments) {
      drawing.strokeStyle = colors[segment.color % colors.length]
      const y1 = segment.part === 'out' ? height / 2 : 0
      const y2 = segment.part === 'in' ? height / 2 : height
      drawing.beginPath()
      drawing.moveTo(x(segment.from), y1)
      drawing.bezierCurveTo(x(segment.from), (y1 + y2) / 2, x(segment.to), (y1 + y2) / 2, x(segment.to), y2)
      drawing.stroke()
    }
    drawing.fillStyle = colors[row.lane % colors.length]
    drawing.beginPath()
    drawing.arc(x(row.lane), height / 2, 4.1, 0, Math.PI * 2)
    drawing.fill()
  }, [row, width])
  return <canvas aria-hidden="true" ref={canvas} style={{ width, height }} />
}


export const branchMime = 'application/x-gittrama-branch'

export function CommitGraph({ commits, refs, head, current, selected, select, more, load, loading, flat, drop, context, refContext }: {
  commits: Commit[]; refs: Ref[]; head: string | null; current: string | null; selected: string | null;
  select: (commit: Commit) => void; more: boolean; load: () => void; loading: boolean; flat?: boolean;
  drop?: (branch: string, target: Commit) => void; context?: (commit: Commit, x: number, y: number) => void;
  refContext?: (ref: Ref, x: number, y: number) => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState(0)
  const [visibleHeight, setVisibleHeight] = useState(440)
  const [over, setOver] = useState<string | null>(null)
  const rows = useMemo(() => flat ? [] : placeCommits(commits), [commits, flat])
  const decorations = useMemo(() => {
    const result = new Map<string, Ref[]>()
    refs.forEach(ref => {
      const list = result.get(ref.oid) ?? []
      list.push(ref)
      result.set(ref.oid, list)
    })
    for (const list of result.values()) list.sort((a, b) => Number(b.short === current) - Number(a.short === current) || ['local', 'remote', 'tag'].indexOf(a.type) - ['local', 'remote', 'tag'].indexOf(b.type))
    return result
  }, [refs, current])
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(() => setVisibleHeight(element.clientHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!selected || !viewport.current) return
    const index = commits.findIndex(commit => commit.oid === selected)
    if (index < 0) return
    const top = index * height
    const element = viewport.current
    if (top < element.scrollTop || top + height > element.scrollTop + element.clientHeight) element.scrollTo({ top: Math.max(0, top - element.clientHeight / 3) })
  }, [selected, commits])
  const start = Math.max(0, Math.min(Math.floor(scroll / height) - 4, Math.max(0, commits.length - 4)))
  const end = Math.min(commits.length, start + Math.ceil(visibleHeight / height) + 9)
  const width = flat ? 0 : Math.min(205, 20 + pitch * rows.reduce((max, row) =>
    row.segments.reduce((largest, segment) => Math.max(largest, segment.from, segment.to), Math.max(max, row.lane)), 0))
  return <>
    <div className="graph-scroll" ref={viewport} onScroll={event => {
      const element = event.currentTarget
      setScroll(element.scrollTop)
      // Carrega a próxima página antes de chegar ao fim.
      if (more && !loading && element.scrollTop + element.clientHeight > element.scrollHeight - height * 40) load()
    }} aria-label="Grafo de commits">
      {!commits.length && <p className="no-changes">{loading ? 'Carregando histórico…' : 'Nenhum commit para mostrar.'}</p>}
      <div style={{ height: commits.length * height, position: 'relative' }}>
        <div style={{ position: 'absolute', insetInline: 0, top: start * height }}>
          {commits.slice(start, end).map((commit, index) => {
            const labels = decorations.get(commit.oid) ?? []
            return <div role="button" tabIndex={0} className={'graph-row' + (over === commit.oid ? ' drop-over' : '')} key={commit.oid}
              aria-pressed={commit.oid === selected} title={commit.subject} onClick={() => select(commit)}
              onContextMenu={context ? event => { event.preventDefault(); select(commit); context(commit, event.clientX, event.clientY) } : undefined}
              onDragOver={drop ? event => {
                if (!event.dataTransfer.types.includes(branchMime)) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                if (over !== commit.oid) setOver(commit.oid)
              } : undefined}
              onDragLeave={drop ? () => setOver(value => value === commit.oid ? null : value) : undefined}
              onDrop={drop ? event => {
                const branch = event.dataTransfer.getData(branchMime)
                setOver(null)
                if (!branch) return
                event.preventDefault()
                drop(branch, commit)
              } : undefined}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(commit); return }
                const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
                if (!delta) return
                const next = start + index + delta
                if (!commits[next]) return
                event.preventDefault()
                select(commits[next])
                requestAnimationFrame(() => viewport.current?.querySelector<HTMLElement>('[data-commit="' + commits[next].oid + '"]')?.focus())
              }} data-commit={commit.oid}>
              {flat ? <span /> : <Lanes row={rows[start + index]} width={width} />}
              <span className="graph-subject">
                {commit.oid === head && <span className="ref head-ref">HEAD</span>}
                {labels.slice(0, 3).map(ref => <span key={ref.name} title={ref.name + (ref.type === 'local' && drop ? '\nArraste para outro commit para fazer merge ou rebase.' : '')}
                  className={'ref ref-' + ref.type + (ref.short === current && ref.type === 'local' ? ' ref-current' : '')}
                  draggable={ref.type === 'local' && !!drop}
                  onContextMenu={refContext ? event => { event.preventDefault(); event.stopPropagation(); refContext(ref, event.clientX, event.clientY) } : undefined}
                  onDragStart={ref.type === 'local' && drop ? event => {
                    event.stopPropagation()
                    event.dataTransfer.setData(branchMime, ref.short)
                    event.dataTransfer.effectAllowed = 'move'
                  } : undefined}>{ref.short}</span>)}
                {labels.length > 3 && <span className="ref" title={labels.slice(3).map(ref => ref.name).join('\n')}>+{labels.length - 3}</span>}
                <span className="graph-text">{commit.subject || '(sem mensagem)'}</span>
              </span>
              <span className="graph-author"><Avatar name={commit.author} email={commit.email} size={20} /><span>{commit.author}</span></span>
              <span className="graph-date" title={commit.date}>{relativeDate(commit.date)}</span>
            </div>
          })}
        </div>
      </div>
    </div>
    {more && <button className="secondary load-more" disabled={loading} onClick={load}>{loading ? 'Carregando…' : 'Carregar mais commits'}</button>}
  </>
}
