// Monta um trecho só com as linhas escolhidas. `selected` usa índices das linhas do trecho
// (0 é a linha "@@"). Para aplicar no sentido normal (incluir no stage), linhas "-" não
// escolhidas viram contexto e linhas "+" não escolhidas somem. No sentido inverso (retirar
// do stage ou descartar), a regra se inverte. O resultado deve ser aplicado com --recount.
export function selectLines(hunk: string, selected: number[], reverse: boolean): string | null {
  const lines = hunk.replace(/\n$/, '').split('\n')
  if (!lines[0]?.startsWith('@@ ')) return null
  const chosen = new Set(selected)
  // Cada linha +/- pode vir seguida de um marcador "\ No newline at end of file".
  type Entry = { index: number; text: string; marker?: string }
  const output = [lines[0]]
  let changes = 0
  let index = 1
  while (index < lines.length) {
    const sign = lines[index][0]
    if (sign !== '+' && sign !== '-') { output.push(lines[index++]); continue }
    // Bloco contíguo de mudanças: separa remoções e adições na ordem original.
    const removed: Entry[] = []
    const added: Entry[] = []
    while (index < lines.length && (lines[index][0] === '+' || lines[index][0] === '-')) {
      const entry: Entry = { index, text: lines[index] }
      index++
      if (lines[index]?.startsWith('\\')) entry.marker = lines[index++]
      ;(entry.text[0] === '-' ? removed : added).push(entry)
    }
    // "base" é o lado presente no arquivo onde o patch será aplicado; suas linhas não
    // escolhidas viram contexto. As do outro lado só entram se escolhidas e são
    // emparelhadas por posição para manter a ordem do arquivo.
    const [base, other] = reverse ? [added, removed] : [removed, added]
    let flushed = 0
    const flush = (limit: number) => {
      for (; flushed < other.length && flushed < limit; flushed++) {
        const entry = other[flushed]
        if (!chosen.has(entry.index)) continue
        output.push(entry.text, ...(entry.marker ? [entry.marker] : []))
        changes++
      }
    }
    base.forEach((entry, position) => {
      if (chosen.has(entry.index)) {
        output.push(entry.text, ...(entry.marker ? [entry.marker] : []))
        changes++
        return
      }
      flush(position)
      output.push(' ' + entry.text.slice(1), ...(entry.marker ? [entry.marker] : []))
    })
    flush(Infinity)
  }
  return changes ? output.join('\n') + '\n' : null
}

export type FilePatch ={ header: string; hunks: string[] }

// Divide o diff de um único arquivo em cabeçalho e trechos (@@ ... @@).
// Cada trecho inclui suas linhas de contexto e marcadores "\ No newline at end of file".
export function splitPatch(diff: string): FilePatch | null {
  if (!diff.startsWith('diff --git ')) return null
  const lines = diff.split('\n')
  if (lines.at(-1) === '') lines.pop()
  if (lines.slice(1).some(line => line.startsWith('diff --git '))) return null
  const first = lines.findIndex(line => line.startsWith('@@ '))
  if (first < 0) return null
  const header = lines.slice(0, first)
  if (header.some(line => line.startsWith('Binary files ') || line === 'GIT binary patch')) return null
  const hunks: string[] = []
  let current: string[] = []
  for (const line of lines.slice(first)) {
    if (line.startsWith('@@ ') && current.length) { hunks.push(current.join('\n') + '\n'); current = [] }
    current.push(line)
  }
  if (current.length) hunks.push(current.join('\n') + '\n')
  return { header: header.join('\n') + '\n', hunks }
}
