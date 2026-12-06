import path from 'node:path'
import type { BlameLine, Commit, RangeCommit, Repository, SearchMode } from './contracts.ts'
import { GitError, runGit } from './git.ts'

const fullOid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const logFormat = '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%s'

export function cloneSource(value: unknown): string {
  if (typeof value !== 'string') throw new GitError('Informe o endereço do repositório.')
  const url = value.trim()
  if (!url || url.length > 2048 || url.startsWith('-') || /[\0\r\n]/.test(url)) throw new GitError('Endereço de repositório inválido.')
  if (/^(https?|ssh|git|file):\/\//i.test(url) || /^[\w.-]+@[\w.-]+:[^\s]+$/.test(url) || path.isAbsolute(url)) return url
  throw new GitError('Use um endereço https://, ssh://, git@servidor:caminho ou uma pasta local.')
}

export function folderName(value: unknown): string {
  if (typeof value !== 'string') throw new GitError('Informe o nome da pasta.')
  const name = value.trim()
  if (!name || name === '.' || name === '..' || name.length > 200 || /[<>:"/\\|?*\0]/.test(name) || /[. ]$/.test(name)) {
    throw new GitError('Nome de pasta inválido.')
  }
  return name
}

export { suggestFolder } from './shared.ts'

export function parseLog(value: string): Commit[] {
  const parts = value.split('\0')
  const commits: Commit[] = []
  for (let index = 0; index + 5 < parts.length; index += 6) {
    const [oid, parents, author, email, date, subject] = parts.slice(index, index + 6)
    commits.push({ oid: oid.replace(/^\n/, ''), parents: parents ? parents.split(' ') : [], author, email, date, subject })
  }
  return commits
}

function trackedPath(repo: Repository, file: unknown) {
  if (typeof file !== 'string' || !file || file.length > 4096 || file.includes('\0') || path.isAbsolute(file)) throw new GitError('Arquivo inválido.')
  const normalized = file.replace(/\\/g, '/')
  if (normalized.split('/').includes('..')) throw new GitError('Arquivo fora do repositório.')
  if (repo.kind === 'bare') throw new GitError('Esta consulta precisa de uma pasta de trabalho.')
  return normalized
}

export async function listFiles(git: string, repo: Repository): Promise<string[]> {
  if (repo.kind === 'bare') return []
  const value = await runGit(git, repo.path, ['ls-files', '-z', '--cached'], false, undefined, 30000)
  return value.split('\0').filter(Boolean).slice(0, 200000)
}

export async function fileLog(git: string, repo: Repository, file: unknown): Promise<Commit[]> {
  const name = trackedPath(repo, file)
  const value = await runGit(git, repo.path, ['log', '-z', '--follow', '--max-count=500', '--no-show-signature', '--no-textconv', '--no-ext-diff', logFormat, '--', name], false, undefined, 45000)
  return parseLog(value)
}

// Nome que o arquivo tinha num commit do seu histórico (acompanha renomeações).
export async function pathAtCommit(git: string, repo: Repository, file: unknown, oid: string): Promise<string> {
  const name = trackedPath(repo, file)
  const value = await runGit(git, repo.path, ['-c', 'core.quotePath=false', 'log', '--follow', '--name-only', '--format=%x01%H', '--', name], false, undefined, 45000)
  let current: string | null = null
  for (const line of value.split('\n')) {
    if (line.startsWith('\x01')) { current = line.slice(1).trim(); continue }
    if (current === oid && line.trim()) return line.replace(/\r$/, '')
  }
  return name
}

export async function blame(git: string, repo: Repository, file: unknown, revision: unknown): Promise<BlameLine[]> {
  const name = trackedPath(repo, file)
  if (revision !== null && (typeof revision !== 'string' || !fullOid.test(revision))) throw new GitError('Commit inválido.')
  const value = await runGit(git, repo.path, ['blame', '--porcelain', '--no-textconv', ...(revision ? [revision] : []), '--', name], false, undefined, 60000)
  const lines: BlameLine[] = []
  const info = new Map<string, { author: string; date: string; summary: string }>()
  const rows = value.split('\n')
  let current: { oid: string; line: number } | null = null
  let pending: { author?: string; time?: number; summary?: string } = {}
  for (const row of rows) {
    const header = /^([0-9a-f]{40,64}) \d+ (\d+)/.exec(row)
    if (header) { current = { oid: header[1], line: Number(header[2]) }; pending = {}; continue }
    if (!current) continue
    if (row.startsWith('author ')) pending.author = row.slice(7)
    else if (row.startsWith('author-time ')) pending.time = Number(row.slice(12))
    else if (row.startsWith('summary ')) pending.summary = row.slice(8)
    else if (row.startsWith('\t')) {
      if (!info.has(current.oid)) {
        info.set(current.oid, {
          author: pending.author ?? '', summary: pending.summary ?? '',
          date: pending.time ? new Date(pending.time * 1000).toISOString() : '',
        })
      }
      const meta = info.get(current.oid)!
      lines.push({ line: current.line, oid: current.oid, author: meta.author, date: meta.date, summary: meta.summary, content: row.slice(1) })
      if (lines.length >= 50000) break
      current = null
    }
  }
  return lines
}

export async function searchCommits(git: string, repo: Repository, query: unknown, mode: unknown): Promise<Commit[]> {
  if (typeof query !== 'string' || !query.trim() || query.length > 500 || query.includes('\0')) throw new GitError('Digite o que procurar.')
  const text = query.trim()
  // --no-textconv/--no-ext-diff: a busca por conteúdo não executa conversores definidos na config do repositório.
  const args = ['log', '-z', '--all', '--max-count=300', '--no-show-signature', '--no-textconv', '--no-ext-diff', logFormat]
  switch (mode as SearchMode) {
    case 'message': args.push('--regexp-ignore-case', '--fixed-strings', '--grep=' + text); break
    case 'author': args.push('--regexp-ignore-case', '--fixed-strings', '--author=' + text); break
    case 'content': args.push('-S' + text); break
    case 'hash': {
      if (!/^[0-9a-f]{4,64}$/i.test(text)) throw new GitError('Digite pelo menos 4 caracteres hexadecimais do hash.')
      const resolved = await runGit(git, repo.path, ['rev-parse', '--verify', '--quiet', text.toLowerCase() + '^{commit}'], true)
      if (!resolved.trim()) return []
      return parseLog(await runGit(git, repo.path, ['log', '-z', '--max-count=1', '--no-show-signature', logFormat, resolved.trim(), '--']))
    }
    default: throw new GitError('Tipo de busca inválido.')
  }
  return parseLog(await runGit(git, repo.path, [...args, '--'], false, undefined, 60000))
}

// Commits de base (exclusivo) até HEAD, do mais antigo ao mais novo, com a mensagem completa.
export async function commitRange(git: string, repo: Repository, base: unknown): Promise<RangeCommit[]> {
  if (typeof base !== 'string' || !fullOid.test(base)) throw new GitError('Commit base inválido.')
  if (!repo.head) throw new GitError('O repositório não tem commits.')
  const value = await runGit(git, repo.path, ['log', '-z', '--reverse', '--max-count=500', '--no-show-signature',
    '--format=%H%x00%P%x00%s%x00%B', base + '..HEAD', '--'], false, undefined, 30000)
  const parts = value.split('\0')
  const commits: RangeCommit[] = []
  for (let index = 0; index + 3 < parts.length; index += 4) {
    const [oid, parents, subject, message] = parts.slice(index, index + 4)
    commits.push({ oid: oid.replace(/^\n/, ''), subject, message: message.replace(/\n+$/, ''), merge: parents.split(' ').length > 1 })
  }
  return commits
}
