import { useEffect, useMemo, useRef, useState } from 'react'
import type { Commit, Ref } from './contracts.ts'

const colors = ['#399687', '#a674d6', '#d78b40', '#5b8cdb', '#bd639d', '#738e42']
const height = 41
const pitch = 14
type Segment = { from: number; to: number; part: 'in' | 'out' | 'through'; color: number }
type Row = { lane: number; segments: Segment[] }

export function placeCommits(commits: Commit[]): Row[] {
  const frontier = new Map<number, string>()
  const lanes = new Map<string, number>()
  let firstFree = 0
  const reserve = (id: string, lane: number) => {
    frontier.set(lane, id)
    lanes.set(id, lane)
    while (frontier.has(firstFree)) firstFree++
  }
  return commits.map(commit => {
    const lane = lanes.get(commit.oid) ?? firstFree
    const segments: Segment[] = []
    for (const slot of frontier.keys()) {
      if (slot !== lane) segments.push({ from: slot, to: slot, part: 'through', color: slot })
    }
    if (frontier.delete(lane)) {
      lanes.delete(commit.oid)
      firstFree = Math.min(firstFree, lane)
      segments.push({ from: lane, to: lane, part: 'in', color: lane })
    }
    commit.parents.forEach((parent, index) => {
      const existing = lanes.get(parent)
      const next = existing ?? (index === 0 && !frontier.has(lane) ? lane : firstFree)
      if (existing === undefined) reserve(parent, next)
      segments.push({ from: lane, to: next, part: 'out', color: next })
    })
    return { lane, segments }
  })
}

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

export function CommitGraph({ commits, refs, head, selected, select, more, load, loading }: {
  commits: Commit[]; refs: Ref[]; head: string | null; selected: string | null;
  select: (commit: Commit) => void; more: boolean; load: () => void; loading: boolean
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState(0)
  const [visibleHeight, setVisibleHeight] = useState(440)
  const rows = useMemo(() => placeCommits(commits), [commits])
  const decorations = useMemo(() => {
    const result = new Map<string, Ref[]>()
    refs.forEach(ref => {
      const list = result.get(ref.oid) ?? []
      list.push(ref)
      result.set(ref.oid, list)
    })
    return result
  }, [refs])
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(() => setVisibleHeight(element.clientHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const start = Math.max(0, Math.min(Math.floor(scroll / height) - 4, Math.max(0, commits.length - 4)))
  const end = Math.min(commits.length, start + Math.ceil(visibleHeight / height) + 9)
  const width = Math.min(205, 20 + pitch * rows.reduce((max, row) =>
    row.segments.reduce((largest, segment) => Math.max(largest, segment.from, segment.to), Math.max(max, row.lane)), 0))
  return <>
    <div className="graph-scroll" ref={viewport} onScroll={event => setScroll(event.currentTarget.scrollTop)} aria-label="Grafo de commits">
      {!commits.length && <p className="no-changes">{loading ? 'Carregando histórico…' : 'Nenhum commit para mostrar.'}</p>}
      <div style={{ height: commits.length * height, position: 'relative' }}>
        <div style={{ position: 'absolute', insetInline: 0, top: start * height }}>
          {commits.slice(start, end).map((commit, index) => {
            const labels = decorations.get(commit.oid) ?? []
            return <button className="graph-row" key={commit.oid} aria-pressed={commit.oid === selected}
              title={commit.subject} onClick={() => select(commit)}
              onKeyDown={event => {
                const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
                if (!delta) return
                const next = start + index + delta
                if (!commits[next]) return
                event.preventDefault()
                viewport.current?.querySelector<HTMLElement>('[data-commit="' + commits[next].oid + '"]')?.focus()
                if (next < start || next >= end) viewport.current?.scrollTo({ top: next * height })
                select(commits[next])
              }} data-commit={commit.oid}>
              <Lanes row={rows[start + index]} width={width} />
              <span className="graph-subject">
                {commit.oid === head && <span className="ref head-ref">HEAD</span>}
                {labels.slice(0, 2).map(ref => <span key={ref.name} title={ref.name} className={'ref ref-' + ref.type}>{ref.short}</span>)}
                {labels.length > 2 && <span className="ref" title={labels.slice(2).map(ref => ref.name).join('\n')}>+{labels.length - 2}</span>}
                <span>{commit.subject || '(sem mensagem)'}</span>
              </span>
              <span className="graph-author">{commit.author}</span>
              <span className="graph-date">{commit.date.slice(0, 10)}</span>
            </button>
          })}
        </div>
      </div>
    </div>
    {more && <button className="secondary load-more" disabled={loading} onClick={load}>{loading ? 'Carregando…' : 'Carregar mais commits'}</button>}
  </>
}
