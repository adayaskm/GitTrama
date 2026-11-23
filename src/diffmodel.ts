// Modelo de diff para exibição: arquivos, trechos, linhas numeradas, pares lado a lado e diferença por palavra.
export type DiffLine = { kind: 'context' | 'add' | 'del' | 'meta'; text: string; old: number | null; new: number | null; index: number }
export type DiffHunk = { header: string; lines: DiffLine[]; raw: string }
export type DiffFile = { header: string[]; name: string; oldName: string | null; binary: boolean; hunks: DiffHunk[] }
export type ParsedDiff = { preamble: string; files: DiffFile[] }
export type SplitRow = { left: DiffLine | null; right: DiffLine | null }
export type Piece = { text: string; changed: boolean }

function unquote(name: string) {
  if (!name.startsWith('"')) return name
  try { return JSON.parse(name) as string } catch { return name.slice(1, -1) }
}

export function parseDiff(text: string): ParsedDiff {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const first = lines.findIndex(line => line.startsWith('diff --git '))
  const preamble = first < 0 ? lines.join('\n') : lines.slice(0, first).join('\n')
  const files: DiffFile[] = []
  if (first < 0) return { preamble, files }
  let file: DiffFile | null = null
  let hunk: DiffHunk | null = null
  let oldLine = 0
  let newLine = 0
  for (let index = first; index < lines.length; index++) {
    const line = lines[index]
    if (line.startsWith('diff --git ')) {
      const match = /^diff --git (?:"?a\/)(.+?)"? (?:"?b\/)(.+?)"?$/.exec(line)
      file = { header: [line], name: match ? unquote(match[2]) : line.slice(11), oldName: null, binary: false, hunks: [] }
      files.push(file)
      hunk = null
      continue
    }
    if (!file) continue
    if (!hunk) {
      if (line.startsWith('@@ ')) {
        // cai para o tratamento do trecho abaixo
      } else {
        file.header.push(line)
        if (line.startsWith('rename from ')) file.oldName = unquote(line.slice(12))
        if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true
        continue
      }
    }
    if (line.startsWith('@@ ')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
      oldLine = match ? Number(match[1]) : 0
      newLine = match ? Number(match[2]) : 0
      hunk = { header: line, lines: [], raw: line + '\n' }
      file.hunks.push(hunk)
      continue
    }
    if (!hunk) continue
    hunk.raw += line + '\n'
    const position = hunk.lines.length + 1
    if (line.startsWith('+')) hunk.lines.push({ kind: 'add', text: line.slice(1), old: null, new: newLine++, index: position })
    else if (line.startsWith('-')) hunk.lines.push({ kind: 'del', text: line.slice(1), old: oldLine++, new: null, index: position })
    else if (line.startsWith('\\')) hunk.lines.push({ kind: 'meta', text: line, old: null, new: null, index: position })
    else hunk.lines.push({ kind: 'context', text: line.slice(1), old: oldLine++, new: newLine++, index: position })
  }
  return { preamble, files }
}

// Emparelha remoções e adições de cada bloco por posição, como no modo lado a lado.
export function splitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = []
  let removed: DiffLine[] = []
  let added: DiffLine[] = []
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index++) {
      rows.push({ left: removed[index] ?? null, right: added[index] ?? null })
    }
    removed = []
    added = []
  }
  for (const line of lines) {
    if (line.kind === 'del') { removed.push(line); continue }
    if (line.kind === 'add') { added.push(line); continue }
    flush()
    if (line.kind === 'meta') continue
    rows.push({ left: line, right: line })
  }
  flush()
  return rows
}

function tokens(text: string) {
  return text.match(/\w+|\s+|[^\w\s]/gu) ?? []
}

// Diferença por palavra entre duas linhas (LCS sobre tokens, limitada para linhas grandes).
export function wordDiff(before: string, after: string): { left: Piece[]; right: Piece[] } {
  const a = tokens(before)
  const b = tokens(after)
  if (a.length * b.length > 40000) return { left: [{ text: before, changed: true }], right: [{ text: after, changed: true }] }
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const left: Piece[] = []
  const right: Piece[] = []
  const push = (list: Piece[], text: string, changed: boolean) => {
    const last = list.at(-1)
    if (last && last.changed === changed) last.text += text
    else list.push({ text, changed })
  }
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push(left, a[i], false); push(right, b[j], false); i++; j++ }
    else if (table[i + 1][j] >= table[i][j + 1]) push(left, a[i++], true)
    else push(right, b[j++], true)
  }
  while (i < a.length) push(left, a[i++], true)
  while (j < b.length) push(right, b[j++], true)
  return { left, right }
}
