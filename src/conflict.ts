// Divide um arquivo com marcadores de conflito em partes comuns e blocos em conflito.
export type ConflictPart =
  | { kind: 'text'; text: string }
  | { kind: 'conflict'; ours: string; base: string | null; theirs: string; oursLabel: string; theirsLabel: string }

export type Choice = 'ours' | 'theirs' | 'ours-theirs' | 'theirs-ours' | 'base' | null

export function parseConflicts(content: string): ConflictPart[] | null {
  const lines = content.split(/(?<=\n)/)
  const parts: ConflictPart[] = []
  let text = ''
  let index = 0
  let found = false
  while (index < lines.length) {
    const line = lines[index]
    if (!line.startsWith('<<<<<<<')) { text += line; index++; continue }
    const oursLabel = line.slice(7).trim()
    let ours = ''
    let base: string | null = null
    let theirs = ''
    let section: 'ours' | 'base' | 'theirs' = 'ours'
    let cursor = index + 1
    let closed = false
    let theirsLabel = ''
    for (; cursor < lines.length; cursor++) {
      const current = lines[cursor]
      if (section === 'ours' && current.startsWith('|||||||')) { section = 'base'; base = ''; continue }
      if ((section === 'ours' || section === 'base') && /^=======\r?\n?$/.test(current)) { section = 'theirs'; continue }
      if (section === 'theirs' && current.startsWith('>>>>>>>')) { theirsLabel = current.slice(7).trim(); closed = true; break }
      if (section === 'ours') ours += current
      else if (section === 'base') base += current
      else theirs += current
    }
    if (!closed) { text += line; index++; continue }
    if (text) parts.push({ kind: 'text', text })
    text = ''
    parts.push({ kind: 'conflict', ours, base, theirs, oursLabel, theirsLabel })
    found = true
    index = cursor + 1
  }
  if (text) parts.push({ kind: 'text', text })
  return found ? parts : null
}

export function resolveBlock(part: Extract<ConflictPart, { kind: 'conflict' }>, choice: Choice): string | null {
  switch (choice) {
    case 'ours': return part.ours
    case 'theirs': return part.theirs
    case 'ours-theirs': return part.ours + part.theirs
    case 'theirs-ours': return part.theirs + part.ours
    case 'base': return part.base
    default: return null
  }
}

// Monta o resultado; blocos sem escolha mantêm os marcadores originais.
export function assemble(parts: ConflictPart[], choices: Choice[], custom: (string | null)[] = []): string {
  let conflict = 0
  return parts.map(part => {
    if (part.kind === 'text') return part.text
    const position = conflict++
    if (custom[position] != null) return custom[position]!
    const resolved = resolveBlock(part, choices[position] ?? null)
    if (resolved !== null) return resolved
    return '<<<<<<< ' + part.oursLabel + '\n' + part.ours + (part.base !== null ? '||||||| base\n' + part.base : '') +
      '=======\n' + part.theirs + '>>>>>>> ' + part.theirsLabel + '\n'
  }).join('')
}
