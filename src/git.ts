import { execFile, spawn } from 'node:child_process'
import { access, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { Change, Repository } from './contracts.ts'

export class GitError extends Error {
  untrusted?: string
  dirty?: boolean
}

// "Your local changes ... would be overwritten" / "untracked working tree files would be overwritten":
// explica em português, cita os arquivos e marca o erro para a interface oferecer stash.
function overwriteError(text: string) {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex(line => /would be (overwritten|removed) by/i.test(line))
  if (start < 0) return null
  const files: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (!/^\s/.test(line) || !line.trim()) break
    files.push(line.trim())
  }
  const untracked = /untracked working tree files/i.test(lines[start])
  const count = files.length || 1
  const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? ' e mais ' + (files.length - 3) : '')
  const error = new GitError((untracked
    ? count + (count === 1 ? ' arquivo não rastreado seria sobrescrito' : ' arquivos não rastreados seriam sobrescritos')
    : 'Suas alterações em ' + count + (count === 1 ? ' arquivo seriam perdidas' : ' arquivos seriam perdidas'))
    + (shown ? ' (' + shown + ')' : '') + '. Faça commit, guarde em stash ou descarte essas alterações antes.')
  error.dirty = true
  return error
}

// Pastas que o usuário liberou no GitTrama apesar de pertencerem a outro usuário do Windows.
// São passadas ao Git só nos comandos do app (-c safe.directory), sem mudar a configuração global.
let trusted: string[] = []
export function setTrustedDirectories(list: string[]) {
  trusted = [...new Set(list.filter(item => typeof item === 'string' && item.length > 0 && item.length < 1024 && !item.includes('\0')))].slice(0, 100)
}
function trustArgs() {
  return trusted.flatMap(item => ['-c', 'safe.directory=' + item])
}
function untrustedError(stderr: string) {
  const error = new GitError('O Git recusou acesso porque a pasta pertence a outro usuário do Windows.')
  error.untrusted = /repository at '([^']+)'/.exec(stderr)?.[1]
  return error
}

export async function locateGit(): Promise<string> {
  const name = process.platform === 'win32' ? 'git.exe' : 'git'
  const paths = (process.env.PATH ?? '').split(path.delimiter)
    .map(part => part.replace(/^"|"$/g, ''))
    .filter(part => path.isAbsolute(part))
  const candidates = [
    process.env.GITTRAMA_GIT ?? process.env.MARCO_GIT,
    ...(process.platform === 'win32' && process.env.ProgramFiles
      ? [path.join(process.env.ProgramFiles, 'Git', 'cmd', name)] : []),
    ...paths.map(part => path.join(part, name)),
  ]
  for (const candidate of candidates) {
    if (!candidate || !path.isAbsolute(candidate)) continue
    try {
      await access(candidate)
      return candidate
    } catch {
      // Continue through the configured executable search paths.
    }
  }
  throw new GitError('Git não foi encontrado. Instale o Git ou informe o caminho absoluto em GITTRAMA_GIT.')
}

export function runGit(git: string, cwd: string, args: string[], acceptMissing = false, input?: string, timeout = 15000, extraEnv: Record<string, string> = {}): Promise<string> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)),
  )
  const fileCommands = ['add', 'restore', 'rm', 'ls-files', 'diff', 'checkout']
  return new Promise((resolve, reject) => {
    const child = execFile(git, [
      '--no-optional-locks',
      ...(fileCommands.includes(args[0]) ? ['--literal-pathspecs'] : []),
      '-c', 'core.fsmonitor=false',
      ...trustArgs(),
      '-C', cwd,
      ...args,
    ], {
      cwd: path.dirname(git),
      env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', LC_ALL: 'C', ...extraEnv },
      encoding: 'utf8',
      windowsHide: true,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout)
      if (acceptMissing && error.code === 1 &&
        (!stderr.trim() || (args.includes('--no-index') && stdout.startsWith('diff --git ') &&
          stderr.trim().split(/\r?\n/).every(line => line.startsWith('warning:'))))) return resolve(stdout)
      if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        return reject(new GitError('O status excedeu o limite desta versão do app.'))
      }
      if (error.killed) return reject(new GitError('O Git não respondeu a tempo.'))
      if (/not a git repository/i.test(stderr)) {
        return reject(new GitError('A pasta selecionada não pertence a um repositório Git.'))
      }
      if (/dubious ownership/i.test(stderr)) return reject(untrustedError(stderr))
      // merge, rebase e cherry-pick descrevem conflitos no stdout.
      const conflicts = String(stdout).split(/\r?\n/).filter(line => line.startsWith('CONFLICT ')).length
      if (conflicts) {
        return reject(new GitError('Conflitos em ' + conflicts + (conflicts === 1 ? ' arquivo' : ' arquivos') + '. Resolva em Alterações e use Continuar, ou Abortar.'))
      }
      const overwrite = overwriteError(stderr + '\n' + String(stdout))
      if (overwrite) return reject(overwrite)
      const diagnostic = (stderr.trim() || String(stdout).trim()).split(/\r?\n/)
      reject(new GitError(diagnostic.find(line => /^(fatal|error):/.test(line))
        || diagnostic[0] || 'Não foi possível consultar o Git.'))
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

export type RemoteContext = { signal?: AbortSignal; progress?: (line: string) => void }

function killTree(pid: number | undefined) {
  if (!pid) return
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
    try { spawn(taskkill, ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}) }
    catch { /* O processo já terminou. */ }
  } else {
    try { process.kill(pid, 'SIGTERM') } catch { /* O processo já terminou. */ }
  }
}

// Executa comandos longos (fetch, pull, push) com progresso linha a linha e cancelamento.
export function runGitStreaming(git: string, cwd: string, args: string[], context: RemoteContext = {}, timeout = 30 * 60 * 1000): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)))
  return new Promise((resolve, reject) => {
    if (context.signal?.aborted) return reject(new GitError('Operação cancelada.'))
    const child = spawn(git, ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...trustArgs(), '-C', cwd, ...args], {
      cwd: path.dirname(git),
      env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', LC_ALL: 'C' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let partial = ''
    let finished = false
    let cancelled = false
    let timedOut = false
    const finish = (error: GitError | null) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      context.signal?.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve(stdout)
    }
    const abort = () => { cancelled = true; killTree(child.pid) }
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid) }, timeout)
    context.signal?.addEventListener('abort', abort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < 4 * 1024 * 1024) stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 1024 * 1024) stderr += chunk
      partial += chunk
      const pieces = partial.split(/\r\n|\r|\n/)
      partial = pieces.pop() ?? ''
      for (const piece of pieces) if (piece.trim()) context.progress?.(piece.trim())
    })
    child.on('error', () => finish(new GitError('Não foi possível iniciar o Git.')))
    child.on('close', code => {
      if (cancelled) return finish(new GitError('Operação cancelada.'))
      if (timedOut) return finish(new GitError('O Git não respondeu a tempo.'))
      if (code === 0) return finish(null)
      if (/dubious ownership/i.test(stderr)) return finish(untrustedError(stderr))
      const diagnostic = stderr.split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean)
      finish(new GitError(diagnostic.find(line => /^(fatal|error):/.test(line))
        || diagnostic.find(line => /rejected|denied|could not/i.test(line))
        || diagnostic.at(-1) || 'O Git terminou com erro.'))
    })
  })
}

type Status = Pick<Repository, 'branch' | 'head' | 'upstream' | 'ahead' | 'behind' | 'changes'>

export function parseStatus(output: string): Status {
  const status: Status = { branch: null, head: null, upstream: null, ahead: 0, behind: 0, changes: [] }
  const records = output.split('\0')
  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (record.startsWith('# branch.')) {
      const match = /^# branch\.(\S+) (.*)$/.exec(record)
      if (!match) continue
      const [, field, value] = match
      if (field === 'oid' && value !== '(initial)') status.head = value
      if (field === 'head' && value !== '(detached)' && value !== '(unknown)') status.branch = value
      if (field === 'upstream') status.upstream = value
      if (field === 'ab') {
        const counts = /^\+(\d+) -(\d+)$/.exec(value)
        if (counts) {
          status.ahead = Number(counts[1])
          status.behind = Number(counts[2])
        }
      }
      continue
    }
    if (record.startsWith('? ')) {
      status.changes.push({ path: record.slice(2), index: '.', worktree: '?', kind: 'untracked' })
      continue
    }
    const type = record[0]
    if (type !== '1' && type !== '2' && type !== 'u') continue
    const separators = type === '1' ? 8 : type === '2' ? 9 : 10
    let end = -1
    for (let field = 0; field < separators; field++) end = record.indexOf(' ', end + 1)
    const change: Change = {
      path: record.slice(end + 1),
      index: record[2],
      worktree: record[3],
      kind: type === 'u' ? 'conflict' : 'tracked',
    }
    if (type === '2') change.originalPath = records[++i]
    status.changes.push(change)
  }
  return status
}

export async function inspectRepository(git: string, directory: string): Promise<Repository> {
  const location = await realpath(directory).catch(() => {
    throw new GitError('A pasta do repositório não está disponível.')
  })
  const run = (args: string[], acceptMissing = false) => runGit(git, location, args, acceptMissing)
  const [gitDir, commonDir, bare] = (await run([
    'rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir', '--is-bare-repository',
  ])).trimEnd().split(/\r?\n/)
  if (bare === 'true') {
    const [branch, head] = await Promise.all([
      run(['symbolic-ref', '--quiet', '--short', 'HEAD'], true),
      run(['rev-parse', '--verify', '--quiet', 'HEAD'], true),
    ])
    return {
      path: gitDir, gitDir, commonDir, name: path.basename(gitDir),
      kind: 'bare', branch: branch.trim() || null, head: head.trim() || null,
      upstream: null, ahead: 0, behind: 0, changes: [],
    }
  }
  const root = (await run(['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '')
  const worktree = await realpath(root)
  return {
    path: worktree, gitDir, commonDir, name: path.basename(worktree) || worktree,
    kind: path.normalize(gitDir) === path.normalize(commonDir) ? 'worktree' : 'linked-worktree',
    ...parseStatus(await runGit(git, worktree, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'])),
  }
}
