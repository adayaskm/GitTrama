import { app, autoUpdater, BrowserWindow, dialog, ipcMain, protocol, session, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import type { Action, DiffQuery, Recent, RemoteProgress, Repository, Result, ReviewDraft } from './contracts.ts'
import { GitError, inspectRepository, locateGit, runGit, runGitStreaming, setTrustedDirectories } from './git.ts'
import { blame, cloneSource, commitRange, fileLog, folderName, listFiles, searchCommits } from './tools.ts'
import { captureUndoState, performUndo, recordUndo, undoState } from './undo.ts'
import { readdir } from 'node:fs/promises'
import { readDiff, readHistory, readOverview, refreshAfterAction } from './features.ts'
import { createReview, listReviews, providerProject, providerRequest, reviewAddress } from './providers.ts'
import { connected, getToken, saveToken } from './vault.ts'
import { startMsixUpdates } from './updates.ts'

const page = 'gittrama://app/index.html'
const assets = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/renderer.js', 'text/javascript; charset=utf-8'],
  ['/renderer.css', 'text/css; charset=utf-8'],
])
const dataOverride = process.env.GITTRAMA_USER_DATA ?? process.env.MARCO_USER_DATA
if (dataOverride && path.isAbsolute(dataOverride)) app.setPath('userData', dataOverride)
app.setName('GitTrama')
// Só para o smoke test automatizado: responde aos seletores de pasta sem abrir a janela nativa.
const testPicks = (process.env.GITTRAMA_TEST_PICKS ?? '').split(path.delimiter).filter(item => path.isAbsolute(item))
async function pickFolder(owner: BrowserWindow, title: string, create: boolean) {
  if (testPicks.length) return testPicks.shift()!
  const picked = await dialog.showOpenDialog(owner, { title, properties: create ? ['openDirectory', 'createDirectory'] : ['openDirectory'] })
  return picked.canceled ? null : picked.filePaths[0] ?? null
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'gittrama', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

let window: BrowserWindow | null = null
let recent: Recent[] = []
let active: Repository | null = null
let queue = Promise.resolve()
let remoteOperation: AbortController | null = null

function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const result = queue.then(job)
  queue = result.then(() => {}, () => {})
  return result
}

function storePath() {
  return path.join(app.getPath('userData'), 'recent.json')
}

async function readRecent(file = storePath()): Promise<Recent[]> {
  try {
    const entries: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (!Array.isArray(entries)) return []
    return entries.filter((entry): entry is Recent =>
      entry && typeof entry.path === 'string' && path.isAbsolute(entry.path)
      && typeof entry.name === 'string' && ['worktree', 'linked-worktree', 'bare'].includes(entry.kind),
    ).slice(0, 12)
  } catch {
    return []
  }
}

async function persistRecent() {
  const file = storePath()
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(temporary, JSON.stringify(recent, null, 2) + '\n')
    await rename(temporary, file)
  } catch (error) {
    console.error('Não foi possível salvar os repositórios recentes.', error)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

let watchers: FSWatcher[] = []
let watchedPath: string | null = null
let pendingKind: 'files' | 'refs' | null = null
let watchTimer: NodeJS.Timeout | null = null

function notify(kind: 'files' | 'refs') {
  if (pendingKind !== 'refs') pendingKind = kind
  if (watchTimer) clearTimeout(watchTimer)
  watchTimer = setTimeout(() => {
    const sent = pendingKind
    pendingKind = null
    watchTimer = null
    if (sent && window && !window.isDestroyed()) window.webContents.send('marco:changed', sent)
  }, 600)
}

function watchRepository(repository: Repository) {
  if (watchedPath === repository.path) return
  for (const watcher of watchers) watcher.close()
  watchers = []
  watchedPath = repository.path
  const add = (target: string, recursive: boolean, listener: (name: string) => void) => {
    try {
      const watcher = watch(target, { recursive, persistent: false }, (_event, name) => listener(String(name ?? '')))
      watcher.on('error', () => watcher.close())
      watchers.push(watcher)
    } catch { /* Watching is best effort; the focus refresh still applies. */ }
  }
  const internal = (name: string) => {
    const normalized = name.replace(/\\/g, '/')
    if (/(^|\/)(index\.lock|.*\.lock)$/.test(normalized) || normalized.startsWith('objects/') || normalized.startsWith('logs/')) return
    notify(normalized === 'index' ? 'files' : 'refs')
  }
  add(repository.gitDir, true, internal)
  if (path.normalize(repository.commonDir) !== path.normalize(repository.gitDir)) add(repository.commonDir, true, internal)
  if (repository.kind !== 'bare') {
    const gitInside = path.relative(repository.path, repository.gitDir).replace(/\\/g, '/')
    add(repository.path, true, name => {
      const normalized = name.replace(/\\/g, '/')
      if (!normalized || normalized === gitInside || normalized.startsWith(gitInside + '/') || /(^|\/)node_modules(\/|$)/.test(normalized)) return
      notify('files')
    })
  }
}

async function openRepository(directory: string, remember = true): Promise<Result<Repository>> {
  try {
    const repository = await inspectRepository(await locateGit(), directory)
    active = repository
    watchRepository(repository)
    if (remember) {
      const { path: root, name, kind } = repository
      const identity = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value
      recent = [{ path: root, name, kind }, ...recent.filter(item => identity(item.path) !== identity(root))].slice(0, 12)
      await persistRecent()
    }
    return { ok: true, value: repository }
  } catch (error) {
    if (error instanceof GitError && error.untrusted) {
      pendingTrust = { untrusted: error.untrusted, directory }
      return { ok: false, message: error.message, untrusted: error.untrusted }
    }
    return { ok: false, message: error instanceof GitError ? error.message : 'Não foi possível ler o repositório.' }
  }
}

function startProgress(action: RemoteProgress['action']) {
  const controller = new AbortController()
  let lastSent = 0
  let pending: string | null = null
  let flush: NodeJS.Timeout | null = null
  const send = (line: string | null) => {
    if (window && !window.isDestroyed()) window.webContents.send('marco:progress', line === null ? null : { action, line })
  }
  const progress = (line: string) => {
    pending = line.slice(0, 300)
    const wait = 120 - (Date.now() - lastSent)
    if (wait <= 0) { lastSent = Date.now(); send(pending); pending = null }
    else if (!flush) flush = setTimeout(() => { flush = null; if (pending) { lastSent = Date.now(); send(pending); pending = null } }, wait)
  }
  remoteOperation = controller
  send('Iniciando ' + action + '…')
  return {
    context: { signal: controller.signal, progress },
    done: () => {
      if (remoteOperation === controller) remoteOperation = null
      if (flush) clearTimeout(flush)
      send(null)
    },
  }
}

let pendingTrust:{ untrusted: string; directory: string } | null = null
let trustedList: string[] = []

function trustPath() {
  return path.join(app.getPath('userData'), 'trusted.json')
}

async function loadTrusted() {
  try {
    const value: unknown = JSON.parse(await readFile(trustPath(), 'utf8'))
    trustedList = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch { trustedList = [] }
  setTrustedDirectories(trustedList)
}

async function saveTrusted() {
  const file = trustPath()
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(temporary, JSON.stringify(trustedList, null, 2) + '\n')
    await rename(temporary, file)
  } finally { await rm(temporary, { force: true }).catch(() => {}) }
}

function createWindow() {
  window = new BrowserWindow({
    width: 1260, height: 820, minWidth: 720, minHeight: 560,
    title: 'GitTrama', autoHideMenuBar: true, backgroundColor: '#f4f2ec',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.on('closed', () => { window = null })
  void window.loadURL(page).catch(console.error)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    protocol.handle('gittrama', async request => {
      const url = new URL(request.url)
      const contentType = assets.get(url.pathname)
      if (url.host !== 'app' || request.method !== 'GET' || !contentType) return new Response(null, { status: 404 })
      const file = await readFile(path.join(__dirname, path.basename(url.pathname)))
      return new Response(new Uint8Array(file), {
        headers: {
          'Content-Type': contentType,
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff',
        },
      })
    })
    await loadTrusted()
    recent = await readRecent()
    if (!recent.length && !dataOverride) {
      recent = await readRecent(path.join(app.getPath('appData'), 'Marco', 'recent.json'))
      if (recent.length) await persistRecent()
    }
    const launchPath = process.argv.find(arg => arg.startsWith('--repo='))?.slice('--repo='.length)
    let initialRepository = launchPath && path.isAbsolute(launchPath) ? await openRepository(launchPath) : null
    const register = (name: string, handler: (...args: unknown[]) => unknown) => {
      ipcMain.handle(name, (event, ...args) => {
        if (!window || event.sender !== window.webContents || event.senderFrame?.url !== page || event.senderFrame.parent) {
          throw new Error('Origem IPC inválida.')
        }
        return handler(...args)
      })
    }
    register('marco:initial', () => exclusive(async () => {
      const opened = initialRepository
      initialRepository = null
      return { recent, active: opened ?? (active ? { ok: true, value: active } : null) }
    }))
    register('marco:browse', () => exclusive(async () => {
      if (!window) return null
      const picked = await pickFolder(window, 'Abrir repositório Git', false)
      return picked ? openRepository(picked) : null
    }))
    register('marco:recent', directory => exclusive(async () => {
      if (typeof directory !== 'string' || !recent.some(item => item.path === directory)) {
        return { ok: false, message: 'Esse caminho não está na lista de recentes.' }
      }
      return openRepository(directory)
    }))
    register('marco:refresh', () => exclusive(async () => active
      ? openRepository(active.path, false)
      : { ok: false, message: 'Abra um repositório primeiro.' }))
    async function forActive<T>(key: unknown, job: (git: string, repo: Repository) => Promise<T>): Promise<Result<T>> {
      try {
        if (!active || active.path !== key) throw new GitError('O repositório ativo mudou. Atualize a janela.')
        return { ok: true, value: await job(await locateGit(), active) }
      } catch (error) {
        return { ok: false, message: error instanceof GitError ? error.message : 'Não foi possível concluir a consulta Git.' }
      }
    }
    register('marco:overview', key => exclusive(() => forActive(key, readOverview)))
    register('marco:history', (key, offset, requestedTips) => exclusive(() => forActive(key, async (git, repo) => {
      if (typeof offset !== 'number') throw new GitError('Página de histórico inválida.')
      const current = offset === 0 ? await inspectRepository(git, repo.path) : repo
      let tips = requestedTips
      if (offset === 0) {
        const overview = await readOverview(git, current)
        tips = [...new Set([...(current.head ? [current.head] : []), ...overview.refs.map(ref => ref.oid)])]
      }
      if (!Array.isArray(tips) || tips.length > 50000) throw new GitError('Referências do histórico inválidas.')
      return { ...await readHistory(git, current, offset, tips), tips }
    })))
    register('marco:diff', (key, query) => exclusive(() => forActive(key, async (git, repo) => {
      if (!query || typeof query !== 'object') throw new GitError('Comparação inválida.')
      const current = await inspectRepository(git, repo.path)
      return readDiff(git, current, query as DiffQuery)
    })))
    register('marco:act', (key, request) => exclusive(async () => {
      if (!request || typeof request !== 'object' || !('type' in request)) return { ok: false, message: 'Operação inválida.' }
      const action = request as Action
      if (!active || key !== active.path) return { ok: false, message: 'O repositório ativo mudou.' }
      let destination: string | undefined
      if (action.type === 'worktreeAdd') {
        if (!window) return null
        const result = await dialog.showOpenDialog(window, {
          title: 'Selecione uma pasta vazia para a worktree', properties: ['openDirectory', 'createDirectory'],
        })
        if (result.canceled || !result.filePaths[0]) return null
        destination = result.filePaths[0]
      }
      return forActive(key, async (git, repo) => {
        if (action.type === 'worktreeOpen') {
          const overview = await readOverview(git, repo)
          if (!overview.worktrees.some(item => item.path === action.path && !item.bare)) throw new GitError('Worktree não encontrada.')
          const opened = await openRepository(action.path)
          if (!opened.ok) throw new GitError(opened.message)
          return { repository: opened.value }
        }
        const current = await inspectRepository(git, repo.path)
        const remoteAction = action.type === 'fetch' || action.type === 'pull' || action.type === 'push' || action.type === 'deleteRemoteBranch'
        const reporter = remoteAction ? startProgress(action.type === 'deleteRemoteBranch' ? 'push' : action.type as RemoteProgress['action']) : null
        const before = await captureUndoState(git, current, action)
        try {
          const result = await refreshAfterAction(git, current, action, destination, reporter?.context ?? {})
          if (reporter?.context.signal?.aborted) {
            const locked = await stat(path.join(result.repository.gitDir, 'index.lock')).then(() => true, () => false)
            result.message = 'Operação cancelada.' + (locked ? ' O Git deixou o arquivo index.lock; feche outros programas Git e remova-o se o problema persistir.' : '')
          }
          if (!result.message) await recordUndo(git, result.repository, action, before)
          active = result.repository
          return result
        } finally {
          reporter?.done()
        }
      })
    }))
    register('marco:clone', (source, name) => exclusive(async (): Promise<Result<Repository> | null> => {
      let url: string
      let folder: string
      try { url = cloneSource(source); folder = folderName(name) }
      catch (error) { return { ok: false, message: error instanceof GitError ? error.message : 'Dados inválidos.' } }
      if (!window) return null
      const parent = await pickFolder(window, 'Onde salvar o repositório clonado', true)
      if (!parent) return null
      const destination = path.join(parent, folder)
      const existing = await readdir(destination).catch(() => null)
      if (existing && existing.length) return { ok: false, message: 'A pasta ' + destination + ' já existe e não está vazia.' }
      const reporter = startProgress('clone')
      try {
        const git = await locateGit()
        await runGitStreaming(git, parent, ['clone', '--progress', '--', url, destination], reporter.context)
      } catch (error) {
        if (reporter.context.signal?.aborted) await rm(destination, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
        return { ok: false, message: error instanceof GitError ? error.message : 'Não foi possível clonar.' }
      } finally { reporter.done() }
      return openRepository(destination)
    }))
    register('marco:init', () => exclusive(async (): Promise<Result<Repository> | null> => {
      if (!window) return null
      const directory = await pickFolder(window, 'Pasta do novo repositório', true)
      if (!directory) return null
      try {
        const git = await locateGit()
        const top = await runGit(git, directory, ['rev-parse', '--show-toplevel']).then(value => value.trim(), () => '')
        if (!top || path.resolve(top).toLowerCase() !== path.resolve(directory).toLowerCase()) {
          await runGit(git, directory, ['init', '-b', 'main'])
        }
      } catch (error) {
        return { ok: false, message: error instanceof GitError ? error.message : 'Não foi possível criar o repositório.' }
      }
      return openRepository(directory)
    }))
    register('marco:trust', untrusted => exclusive(async (): Promise<Result<Repository>> => {
      // Só aceita a pasta que o próprio Git acabou de recusar, nunca um caminho arbitrário do renderer.
      if (!pendingTrust || typeof untrusted !== 'string' || untrusted !== pendingTrust.untrusted) {
        return { ok: false, message: 'Abra o repositório novamente antes de confiar na pasta.' }
      }
      const { directory } = pendingTrust
      pendingTrust = null
      trustedList = [...new Set([...trustedList, untrusted])]
      setTrustedDirectories(trustedList)
      await saveTrusted().catch(error => console.error('Não foi possível salvar as pastas confiáveis.', error))
      return openRepository(directory)
    }))
    register('marco:files', key => exclusive(() => forActive(key, listFiles)))
    register('marco:file-log', (key, file) => exclusive(() => forActive(key, (git, repo) => fileLog(git, repo, file))))
    register('marco:blame', (key, file, revision) => exclusive(() => forActive(key, (git, repo) => blame(git, repo, file, revision ?? null))))
    register('marco:search', (key, query, mode) => exclusive(() => forActive(key, (git, repo) => searchCommits(git, repo, query, mode))))
    register('marco:range', (key, base) => exclusive(() => forActive(key, async (git, repo) => commitRange(git, await inspectRepository(git, repo.path), base))))
    register('marco:undo-state', key => (active && active.path === key ? undoState(active) : { undo: null, redo: null }))
    register('marco:undo', (key, direction) => exclusive(() => forActive(key, async (git, repo) => {
      if (direction !== 'undo' && direction !== 'redo') throw new GitError('Direção inválida.')
      const message = await performUndo(git, await inspectRepository(git, repo.path), direction)
      active = await inspectRepository(git, repo.path)
      return { repository: active, message }
    })))
    register('marco:cancel', async () => {
      if (!remoteOperation) return false
      remoteOperation.abort()
      return true
    })
    async function reviewProjects(git: string, repo: Repository) {
      const remotes = (await runGit(git, repo.path, ['remote'])).trim().split(/\r?\n/).filter(remote => remote && !remote.startsWith('-'))
      const targets = await Promise.all(remotes.map(async remote => ({
        remote,
        project: providerProject((await runGit(git, repo.path, ['remote', 'get-url', '--', remote])).trim()),
      })))
      return targets.flatMap(item => item.project ? [{ remote: item.remote, project: item.project }] : [])
    }
    const forReview = <T,>(key: unknown, remote: unknown, job: (project: NonNullable<ReturnType<typeof providerProject>>) => Promise<T>) =>
      exclusive(() => forActive(key, async (git, repo) => {
        const item = (await reviewProjects(git, repo)).find(item => item.remote === remote)
        if (!item) throw new GitError('Escolha um remoto de github.com ou gitlab.com.')
        return job(item.project)
      }))
    register('marco:review-remotes', key => exclusive(() => forActive(key, async (git, repo) => {
      const projects = await reviewProjects(git, repo)
      return Promise.all(projects.map(async ({ remote, project }) => ({
        remote, provider: project.provider, project: project.path.join('/'), connected: await connected(project.provider),
      })))
    })))
    register('marco:review-connect', (key, remote, input) => forReview(key, remote, async project => {
      if (typeof input !== 'string' || !/^[\x21-\x7e]{8,1024}$/.test(input)) throw new GitError('Informe um token válido.')
      const userApi = project.provider === 'github' ? 'https://api.github.com/user' : 'https://gitlab.com/api/v4/user'
      await providerRequest(project.provider, userApi, input)
      await saveToken(project.provider, input)
      return true
    }))
    register('marco:review-disconnect', (key, remote) => forReview(key, remote, async project => {
      await saveToken(project.provider, null)
      return true
    }))
    register('marco:review-list', (key, remote, page) => forReview(key, remote, async project => {
      if (typeof page !== 'number') throw new GitError('Página de revisões inválida.')
      return listReviews(project, await getToken(project.provider), page)
    }))
    register('marco:review-create', (key, remote, draft) => forReview(key, remote, async project => {
      const token = await getToken(project.provider)
      if (!token) throw new GitError('Conecte o provedor com um token que permita criar revisões.')
      return createReview(project, token, draft as ReviewDraft)
    }))
    register('marco:review-open', (key, remote, number) => forReview(key, remote, async project => {
      await shell.openExternal(reviewAddress(project, number))
      return true
    }))
    createWindow()
    void startMsixUpdates(() => window, () => { void exclusive(async () => autoUpdater.quitAndInstall()) })
    app.on('activate', () => { if (!window) createWindow() })
  }).catch(error => {
    console.error(error)
    app.quit()
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
