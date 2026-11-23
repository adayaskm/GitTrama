// Distribui os commits em faixas do grafo (sem dependências de interface).
import type { Commit } from './contracts.ts'

export type Segment = { from: number; to: number; part: 'in' | 'out' | 'through'; color: number }
export type Row = { lane: number; segments: Segment[] }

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
