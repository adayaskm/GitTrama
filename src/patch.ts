export type FilePatch = { header: string; hunks: string[] }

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
