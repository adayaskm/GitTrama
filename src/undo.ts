import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { Action, Repository, UndoState } from './contracts.ts'
import { executeAction } from './features.ts'
import { GitError, inspectRepository, runGit } from './git.ts'

// Estado anterior a uma ação, capturado antes de executá-la.
export type Before = {
  head: string | null
  branch: string | null
  tree: string | null
  clean: boolean
  refOid?: string | null
  backup?: { file: string; copy: string | null }
}

type Check = (git: string, repo: Repository) => Promise<boolean>
type Entry = {
  label: string
  undo: (git: string, repo: Repository) => Promise<void>
  redo: (git: string, repo: Repository) => Promise<void>
  canUndo: Check
  canRedo: Check
}

const stacks = new Map<string, { undo: Entry[]; redo: Entry[] }>()
const limit = 30

function stackFor(repo: Repository) {
  let stack = stacks.get(repo.path)
  if (!stack) { stack = { undo: [], redo: [] }; stacks.set(repo.path, stack) }
  return stack
}

const indexActions = new Set(['stage', 'unstage', 'stageAll', 'unstageAll'])
const historyActions = new Set(['merge', 'rebase', 'cherryPick', 'revert', 'pull', 'interactiveRebase'])

async function writeTree(git: string, repo: Repository) {
  if (repo.kind === 'bare') return null
  return runGit(git, repo.path, ['write-tree']).then(value => value.trim() || null, () => null)
}

async function fileHash(git: string, repo: Repository, file: string) {
  const absolute = path.join(repo.path, file)
  const exists = await stat(absolute).then(item => item.isFile(), () => false)
  if (!exists) return null
  return (await runGit(git, repo.path, ['hash-object', '--no-filters', '--', file])).trim()
}

export async function captureUndoState(git: string, repo: Repository, action: Action): Promise<Before> {
  const before: Before = { head: repo.head, branch: repo.branch, tree: null, clean: repo.changes.length === 0 }
  try {
    if (indexActions.has(action.type) || action.type === 'reset' || (action.type === 'hunk' && action.mode !== 'discard')) {
      before.tree = await writeTree(git, repo)
    }
    if (action.type === 'deleteBranch') before.refOid = (await runGit(git, repo.path, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + action.branch], true)).trim() || null
    if (action.type === 'deleteTag') before.refOid = (await runGit(git, repo.path, ['rev-parse', '--verify', '--quiet', 'refs/tags/' + action.name], true)).trim() || null
    if ((action.type === 'discard' || (action.type === 'hunk' && action.mode === 'discard')) && repo.kind !== 'bare') {
      const file = action.path
      const source = path.join(repo.path, file)
      if (await stat(source).then(item => item.isFile(), () => false)) {
        const folder = path.join(repo.gitDir, 'gittrama-undo')
        await mkdir(folder, { recursive: true })
        const copy = path.join(folder, randomUUID())
        await copyFile(source, copy)
        before.backup = { file, copy }
      }
    }
  } catch { /* Sem captura, a ação apenas não poderá ser desfeita. */ }
  return before
}

async function moveHead(git: string, repo: Repository, branch: string | null, oid: string | null) {
  const run = (args: string[]) => runGit(git, repo.path, args)
  if (branch) await run(oid ? ['update-ref', 'refs/heads/' + branch, oid] : ['update-ref', '-d', 'refs/heads/' + branch])
  else if (oid) await run(['update-ref', '--no-deref', 'HEAD', oid])
}

const at = (head: string | null, branch: string | null): Check => async (git, repo) => {
  const current = await inspectRepository(git, repo.path)
  return current.head === head && current.branch === branch
}
const both = (...checks: Check[]): Check => async (git, repo) => {
  for (const check of checks) if (!await check(git, repo)) return false
  return true
}
const indexIs = (tree: string): Check => async (git, repo) => (await writeTree(git, repo)) === tree

function labelFor(action: Action): string {
  switch (action.type) {
    case 'commit': return action.amend ? 'correção do commit' : 'commit'
    case 'stage': return 'incluir ' + action.path
    case 'unstage': return 'retirar ' + action.path
    case 'stageAll': return 'incluir tudo'
    case 'unstageAll': return 'retirar tudo'
    case 'hunk': return { stage: 'incluir trecho', unstage: 'retirar trecho', discard: 'descartar trecho' }[action.mode]
    case 'discard': return 'descartar ' + action.path
    case 'switch': return 'trocar para ' + action.branch
    case 'create': return 'criar branch ' + action.branch
    case 'track': return 'criar branch de ' + action.remoteBranch
    case 'rename': return 'renomear ' + action.from
    case 'deleteBranch': return 'excluir branch ' + action.branch
    case 'tag': return 'criar tag ' + action.name
    case 'deleteTag': return 'excluir tag ' + action.name
    case 'reset': return 'reset ' + action.mode
    case 'merge': return 'merge de ' + action.branch
    case 'rebase': return 'rebase sobre ' + action.branch
    case 'cherryPick': return 'cherry-pick'
    case 'revert': return 'reverter commit'
    case 'pull': return 'pull'
    case 'interactiveRebase': return 'rebase interativo'
    case 'optimize': return 'otimizar'
    case 'branchAt': return 'criar branch ' + action.branch
    default: return action.type
  }
}

async function buildEntry(git: string, after: Repository, action: Action, before: Before): Promise<Entry | null> {
  const run = (args: string[]) => runGit(git, after.path, args)
  const label = labelFor(action)
  const redoAction: Entry['redo'] = async (g, repo) => { await executeAction(g, await inspectRepository(g, repo.path), action) }
  const sameBranch = before.branch === after.branch
  const conflicted = after.changes.some(change => change.kind === 'conflict')

  if (action.type === 'commit' && sameBranch && after.head && after.head !== before.head) {
    return {
      label, canUndo: at(after.head, after.branch), canRedo: at(before.head, before.branch),
      undo: (g, repo) => moveHead(g, repo, after.branch, before.head),
      redo: (g, repo) => moveHead(g, repo, after.branch, after.head),
    }
  }
  if (historyActions.has(action.type) && sameBranch && !conflicted && after.head && before.head && after.head !== before.head) {
    const operation = await Promise.all(['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']
      .map(name => stat(path.join(after.gitDir, name)).then(() => true, () => false)))
    if (operation.some(Boolean)) return null
    return {
      label, canUndo: at(after.head, after.branch), canRedo: at(before.head, before.branch),
      undo: async () => { await run(['reset', '--keep', before.head!]) },
      redo: async () => { await run(['reset', '--keep', after.head!]) },
    }
  }
  if (action.type === 'reset' && sameBranch && before.head && after.head) {
    if (action.mode === 'hard') {
      if (!before.clean) return null
      return {
        label, canUndo: at(after.head, after.branch), canRedo: at(before.head, before.branch),
        undo: async () => { await run(['reset', '--hard', before.head!]) },
        redo: async () => { await run(['reset', '--hard', after.head!]) },
      }
    }
    const afterTree = await writeTree(git, after)
    if (!before.tree || !afterTree) return null
    return {
      label, canUndo: both(at(after.head, after.branch), indexIs(afterTree)), canRedo: both(at(before.head, before.branch), indexIs(before.tree)),
      undo: async (g, repo) => { await moveHead(g, repo, after.branch, before.head); await run(['read-tree', before.tree!]) },
      redo: async (g, repo) => { await moveHead(g, repo, after.branch, after.head); await run(['read-tree', afterTree]) },
    }
  }
  if (indexActions.has(action.type) || (action.type === 'hunk' && action.mode !== 'discard')) {
    const afterTree = await writeTree(git, after)
    if (!before.tree || !afterTree || before.tree === afterTree) return null
    return {
      label, canUndo: both(at(after.head, after.branch), indexIs(afterTree)), canRedo: both(at(before.head, before.branch), indexIs(before.tree)),
      undo: async () => { await run(['read-tree', before.tree!]) },
      redo: async () => { await run(['read-tree', afterTree]) },
    }
  }
  if ((action.type === 'discard' || (action.type === 'hunk' && action.mode === 'discard')) && before.backup?.copy) {
    const { file, copy } = before.backup
    const afterHash = await fileHash(git, after, file)
    const target = path.join(after.path, file)
    const unchanged: Check = async (g, repo) => (await fileHash(g, repo, file)) === afterHash
    return {
      label, canUndo: unchanged, canRedo: async () => false,
      undo: async () => {
        await mkdir(path.dirname(target), { recursive: true })
        await copyFile(copy!, target)
      },
      redo: async () => { throw new GitError('Refazer descarte não é suportado.') },
    }
  }
  if ((action.type === 'switch' || action.type === 'create' || action.type === 'track') && after.branch !== before.branch) {
    const created = action.type === 'create' ? action.branch : action.type === 'track' ? after.branch : null
    return {
      label, canUndo: at(after.head, after.branch), canRedo: at(before.head, before.branch),
      undo: async () => {
        await run(before.branch ? ['switch', '--no-guess', before.branch] : ['switch', '--detach', before.head ?? 'HEAD'])
        if (created) await run(['branch', '-D', created])
      },
      redo: redoAction,
    }
  }
  if (action.type === 'rename') {
    return {
      label, canUndo: async () => true, canRedo: async () => true,
      undo: async () => { await run(['branch', '-m', action.to, action.from]) },
      redo: redoAction,
    }
  }
  if (action.type === 'deleteBranch' && before.refOid) {
    return {
      label, canUndo: async () => true, canRedo: async () => true,
      undo: async () => { await run(['branch', action.branch, before.refOid!]) },
      redo: async (g, repo) => { await executeAction(g, await inspectRepository(g, repo.path), { ...action, force: true }) },
    }
  }
  if (action.type === 'branchAt') {
    return {
      label, canUndo: async () => true, canRedo: async () => true,
      undo: async () => { await run(['branch', '-D', action.branch]) },
      redo: redoAction,
    }
  }
  if (action.type === 'tag') {
    return {
      label, canUndo: async () => true, canRedo: async () => true,
      undo: async () => { await run(['tag', '-d', action.name]) },
      redo: redoAction,
    }
  }
  if (action.type === 'deleteTag' && before.refOid) {
    return {
      label, canUndo: async () => true, canRedo: async () => true,
      undo: async () => { await run(['update-ref', 'refs/tags/' + action.name, before.refOid!]) },
      redo: redoAction,
    }
  }
  return null
}

const neutral = new Set(['fetch', 'push'])

export async function recordUndo(git: string, after: Repository, action: Action, before: Before) {
  const stack = stackFor(after)
  let entry: Entry | null = null
  try { entry = await buildEntry(git, after, action, before) } catch { entry = null }
  if (entry) {
    stack.undo.push(entry)
    if (stack.undo.length > limit) stack.undo.shift()
    stack.redo = []
  } else if (!neutral.has(action.type)) {
    // Uma ação sem desfazer muda o estado; o histórico de refazer deixa de valer.
    stack.redo = []
  }
  if (before.backup?.copy && !entry) await rm(before.backup.copy, { force: true }).catch(() => {})
}

export function undoState(repo: Repository | null): UndoState {
  const stack = repo ? stacks.get(repo.path) : undefined
  return { undo: stack?.undo.at(-1)?.label ?? null, redo: stack?.redo.at(-1)?.label ?? null }
}

export async function performUndo(git: string, repo: Repository, direction: 'undo' | 'redo'): Promise<string> {
  const stack = stackFor(repo)
  const source = direction === 'undo' ? stack.undo : stack.redo
  const entry = source.at(-1)
  if (!entry) throw new GitError(direction === 'undo' ? 'Nada para desfazer.' : 'Nada para refazer.')
  const allowed = await (direction === 'undo' ? entry.canUndo : entry.canRedo)(git, repo).catch(() => false)
  if (!allowed) {
    source.pop()
    throw new GitError('O repositório mudou desde "' + entry.label + '". Essa ação não pode mais ser ' + (direction === 'undo' ? 'desfeita.' : 'refeita.'))
  }
  await (direction === 'undo' ? entry.undo : entry.redo)(git, repo)
  source.pop()
  ;(direction === 'undo' ? stack.redo : stack.undo).push(entry)
  return (direction === 'undo' ? 'Desfeito: ' : 'Refeito: ') + entry.label + '.'
}
