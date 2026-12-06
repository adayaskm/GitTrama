import { lstat, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Action, Commit, DiffQuery, HistoryPage, Overview, Ref, Repository, Stash, Worktree } from './contracts.ts'
import { GitError, inspectRepository, runGit, runGitStreaming, type RemoteContext } from './git.ts'
import { selectLines, splitPatch } from './patch.ts'
import { commitRange, parseLog, pathAtCommit } from './tools.ts'
import { mkdir } from 'node:fs/promises'

const fullOid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const pageSize = 400
export const diffLimit = 240000

function oid(value: unknown): string {
  if (typeof value !== 'string' || !fullOid.test(value)) throw new GitError('Identificador de commit inválido.')
  return value
}

function lines(input: string) {
  return input.replace(/\r?\n$/, '').split(/\r?\n/).filter(Boolean)
}

function parseRefs(value: string): Ref[] {
  return lines(value).flatMap(line => {
    const [name, object, peeled, upstream, symbolic, kind, peeledKind] = line.split('\0')
    if (symbolic || !name || (peeledKind || kind) !== 'commit') return []
    const type = name.startsWith('refs/heads/') ? 'local' : name.startsWith('refs/remotes/') ? 'remote' : 'tag'
    return [{ name, short: name.replace(/^refs\/(?:heads|remotes|tags)\//, ''), oid: peeled || object, upstream: upstream || null, type }]
  })
}

function parseWorktrees(value: string): Worktree[] {
  return value.split('\0\0').filter(Boolean).flatMap(record => {
    const fields = record.split('\0')
    const root = fields.find(field => field.startsWith('worktree '))?.slice(9)
    return root ? [{
      path: root,
      branch: fields.find(field => field.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//, '') ?? null,
      head: fields.find(field => field.startsWith('HEAD '))?.slice(5) ?? null,
      locked: fields.some(field => field === 'locked' || field.startsWith('locked ')),
      bare: fields.includes('bare'),
    }] : []
  })
}

function parseStashes(value: string): Stash[] {
  return lines(value).map(line => {
    const [key, oid, subject] = line.split('\0')
    return { key, oid, subject }
  })
}

export async function readOverview(git: string, repo: Repository): Promise<Overview> {
  const run = (args: string[]) => runGit(git, repo.path, args)
  const exists = async (relative: string) => stat(path.join(repo.gitDir, relative)).then(() => true, () => false)
  const [refs, remotes, stashes, worktrees, rebase, merge, cherry, revert] = await Promise.all([
    run(['for-each-ref', '--sort=refname', '--format=%(refname)%00%(objectname)%00%(*objectname)%00%(upstream:short)%00%(symref)%00%(objecttype)%00%(*objecttype)', 'refs/heads', 'refs/remotes', 'refs/tags']),
    run(['remote']),
    run(['stash', 'list', '--format=%gd%x00%H%x00%s']),
    run(['worktree', 'list', '--porcelain', '-z']),
    Promise.all([exists('rebase-merge'), exists('rebase-apply')]).then(items => items.some(Boolean)),
    exists('MERGE_HEAD'),
    exists('CHERRY_PICK_HEAD'),
    exists('REVERT_HEAD'),
  ])
  return {
    refs: parseRefs(refs), remotes: lines(remotes), stashes: parseStashes(stashes),
    worktrees: parseWorktrees(worktrees),
    operation: rebase ? 'rebase' : merge ? 'merge' : cherry ? 'cherry-pick' : revert ? 'revert' : null,
  }
}

export async function readHistory(git: string, repo: Repository, offset: number, tips: string[]): Promise<HistoryPage> {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new GitError('Página de histórico inválida.')
  const hashes = [...new Set(tips.map(oid))]
  if (!hashes.length) return { commits: [], more: false }
  const value = await runGit(git, repo.path, [
    'log', '--topo-order', '--no-show-signature', '-z', '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%s',
    '--skip=' + offset, '--max-count=' + (pageSize + 1), '--stdin', '--',
  ], false, hashes.join('\n') + '\n', 45000)
  const commits: Commit[] = parseLog(value)
  return { commits: commits.slice(0, pageSize), more: commits.length > pageSize }
}

function liveChange(repo: Repository, file: unknown) {
  const item = repo.changes.find(change => change.path === file)
  if (!item) throw new GitError('O arquivo já não está na lista de alterações. Atualize o repositório.')
  return item
}

function paths(change: Repository['changes'][number]) {
  return change.originalPath && change.index !== 'C' && change.worktree !== 'C'
    ? [change.path, change.originalPath] : [change.path]
}

async function ordinaryFile(root: string, relative: string) {
  const file = path.resolve(root, relative)
  const metadata = await lstat(file)
  if (!metadata.isFile()) throw new GitError('Prévia disponível para arquivos regulares.')
  const resolved = await realpath(file)
  const relation = path.relative(root, resolved)
  if (!relation || relation === '..' || relation.startsWith('..' + path.sep) || path.isAbsolute(relation)) {
    throw new GitError('Arquivo fora do repositório.')
  }
  return { file: resolved, metadata }
}

async function workingConflict(root: string, name: string) {
  const { file, metadata } = await ordinaryFile(root, name)
  if (metadata.size > diffLimit) throw new GitError('Arquivo acima do limite do editor.')
  const bytes = await readFile(file)
  if (bytes.includes(0) || bytes.length > diffLimit) throw new GitError('O editor aceita arquivos de texto UTF-8 dentro do limite de tamanho.')
  try {
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return { file, mode: metadata.mode & 0o777, content }
  } catch { throw new GitError('O arquivo não está em UTF-8.') }
}

const diffArgs = ['--no-ext-diff', '--no-textconv', '--no-color', '--find-renames']

export async function readDiff(git: string, repo: Repository, query: DiffQuery): Promise<string> {
  let output: string
  if (query.source === 'fileCommit') {
    const commit = oid(query.oid)
    if (typeof query.path !== 'string' || !query.path || query.path.includes('\0') || path.isAbsolute(query.path)) throw new GitError('Arquivo inválido.')
    const name = await pathAtCommit(git, repo, query.path, commit)
    output = await runGit(git, repo.path, ['show', '--format=Autor: %an <%ae>%nData:  %aI%n%n%B%n', '--first-parent', '--diff-merges=first-parent',
      ...diffArgs, commit, '--', name], false, undefined, 30000)
  } else if (query.source === 'commit') {
    const commit = oid(query.oid)
    output = await runGit(git, repo.path, ['show', '--format=Autor: %an <%ae>%nData:  %aI%n%n%B%n', '--stat', '--patch', '--first-parent', '--diff-merges=first-parent', ...diffArgs, commit, '--'])
  } else if (query.source === 'review') {
    const head = oid(query.oid)
    const base = query.baseOid
      ? oid(query.baseOid)
      : (await readOverview(git, repo)).refs.find(ref => ref.type === 'remote' && ref.short === query.remote + '/' + query.base)?.oid
    if (!base) throw new GitError('Faça fetch do remoto para comparar as duas branches.')
    try { output = await runGit(git, repo.path, ['diff', ...diffArgs, base + '...' + head, '--']) }
    catch { throw new GitError('Faça fetch do remoto para obter os commits da revisão.') }
  } else {
    const change = liveChange(repo, query.path)
    if (query.source === 'conflict') {
      if (change.kind !== 'conflict') throw new GitError('O arquivo já não está em conflito.')
      if (query.side === 'working') return (await workingConflict(repo.path, change.path)).content
      const stage = { base: 1, ours: 2, theirs: 3 }[query.side]
      if (!stage) throw new GitError('Versão do conflito inválida.')
      const entries = await runGit(git, repo.path, ['ls-files', '--unmerged', '--', change.path])
      if (!lines(entries).some(line => line.split('\t')[0].endsWith(' ' + stage))) return 'Arquivo ausente nesta versão.'
      output = await runGit(git, repo.path, ['show', ':' + stage + ':' + change.path])
      if (output.includes('\0')) return 'Esta versão é binária.'
    } else if (query.source === 'worktree' && change.kind === 'untracked') {
      const { metadata } = await ordinaryFile(repo.path, change.path)
      if (metadata.size > 2 * 1024 * 1024) return 'Arquivo acima do limite de prévia de 2 MB.'
      output = await runGit(git, repo.path, ['diff', '--no-index', ...diffArgs, '--', '/dev/null', change.path], true)
    } else if (query.source === 'index' || query.source === 'worktree') {
      output = await runGit(git, repo.path, ['diff', ...diffArgs, ...(query.source === 'index' ? ['--cached'] : []), '--', ...paths(change)])
    } else {
      throw new GitError('Tipo de comparação inválido.')
    }
  }
  return output.length > diffLimit ? output.slice(0, diffLimit) + '\n\n[Prévia truncada]\n' : output
}

export async function executeAction(git: string, repo: Repository, action: Action, destination?: string, context: RemoteContext = {}): Promise<void> {
  const run = (args: string[], timeout = 15000) => runGit(git, repo.path, args, false, undefined, timeout)
  const overview = await readOverview(git, repo)
  const local = (name: string) => {
    const ref = overview.refs.find(ref => ref.type === 'local' && ref.short === name)
    if (!ref || name.startsWith('-')) throw new GitError('Branch local não encontrada.')
    return ref
  }
  // merge e rebase aceitam branch local ou remota.
  const integrable = (name: string) => {
    const ref = overview.refs.find(ref => (ref.type === 'local' || ref.type === 'remote') && ref.short === name && !ref.short.endsWith('/HEAD'))
    if (!ref || name.startsWith('-')) throw new GitError('Branch não encontrada.')
    return ref
  }
  const validateName = async (name: unknown) => {
    if (typeof name !== 'string' || !name || name.startsWith('-') || name.length > 240) throw new GitError('Nome de branch inválido.')
    try { await run(['check-ref-format', 'refs/heads/' + name]) }
    catch { throw new GitError('Nome de branch inválido.') }
    return name
  }
  const stash = (hash: unknown) => {
    const item = overview.stashes.find(stash => stash.oid === hash)
    if (!item) throw new GitError('Stash não encontrado.')
    return item.key
  }
  const message = (value: unknown) => {
    if (typeof value !== 'string' || value.includes('\0') || !value.trim() || value.length > 10000) throw new GitError('Informe uma mensagem válida.')
    return value.trim()
  }
  if (repo.kind === 'bare' && action.type !== 'fetch' && action.type !== 'worktreeAdd' && action.type !== 'worktreeRemove') {
    throw new GitError('Esta operação precisa de uma pasta de trabalho.')
  }
  // Trocar de branch pode levar bastante tempo em repositórios grandes (ex.: assets binários).
  // Com stash, guarda as alterações antes; se a troca falhar, devolve-as à pasta.
  const switching = async (args: string[], target: string, stashFirst: unknown) => {
    if (stashFirst !== true) { await run(args, 300000); return }
    const label = 'GitTrama: alterações de ' + (repo.branch ?? 'HEAD') + ' antes de trocar para ' + target
    const top = async () => (await runGit(git, repo.path, ['rev-parse', '-q', '--verify', 'refs/stash'], true)).trim()
    let saved = 0
    const save = async (extra: string[]) => {
      const before = await top()
      await run(['stash', 'push', ...extra, '-m', label], 300000)
      if (await top() !== before) saved++
    }
    try {
      await save([])
      try { await run(args, 300000) }
      catch (error) {
        if (!(error instanceof GitError && error.dirty)) throw error
        await save(['--include-untracked'])
        await run(args, 300000)
      }
    } catch (error) {
      for (; saved > 0; saved--) await run(['stash', 'pop', '--index'], 300000).catch(() => {})
      throw error
    }
  }
  switch (action.type) {
    case 'switch': {
      const target = local(action.branch).short
      await switching(['switch', '--no-guess', target], target, action.stash); return
    }
    case 'create': await run(['switch', '-c', await validateName(action.branch)]); return
    case 'rename': await run(['branch', '-m', local(action.from).short, await validateName(action.to)]); return
    case 'stage': {
      const change = liveChange(repo, action.path)
      await run(['add', '--', ...(change.worktree === 'R' ? paths(change) : [change.path])])
      return
    }
    case 'unstage': {
      const change = liveChange(repo, action.path)
      if (change.kind === 'conflict') throw new GitError('Resolva o conflito antes de retirar o arquivo do stage.')
      await run(repo.head ? ['restore', '--staged', '--', ...paths(change)] : ['rm', '--cached', '-f', '--', ...paths(change)])
      return
    }
    case 'commit':
      if (action.amend && !repo.head) throw new GitError('Ainda não há commit para corrigir.')
      await run(['commit', ...(action.amend ? ['--amend'] : []), '-m', message(action.message)], 120000); return
    case 'discard': {
      const change = liveChange(repo, action.path)
      if (change.kind === 'conflict') throw new GitError('Resolva o conflito antes de descartar o arquivo.')
      if (change.kind === 'untracked') {
        const { file } = await ordinaryFile(repo.path, change.path)
        await rm(file)
      } else if (change.index === 'A' && change.worktree !== '.') {
        throw new GitError('O arquivo é novo no stage. Retire-o do stage antes de descartar.')
      } else if (change.worktree !== '.') {
        await run(['restore', '--worktree', '--', change.path])
      } else throw new GitError('Não há alterações na pasta de trabalho para descartar.')
      return
    }
    case 'hunk': {
      const change = liveChange(repo, action.path)
      if (change.kind !== 'tracked') throw new GitError('Trechos estão disponíveis para arquivos rastreados fora de conflito.')
      if (!['stage', 'unstage', 'discard'].includes(action.mode) || !Number.isSafeInteger(action.index) || action.index < 0
        || typeof action.hunk !== 'string') throw new GitError('Trecho inválido.')
      const cached = action.mode === 'unstage'
      if (cached ? change.index === '.' : change.worktree === '.') throw new GitError('O arquivo não tem alterações nesse contexto.')
      const diff = await runGit(git, repo.path, ['diff', ...diffArgs, ...(cached ? ['--cached'] : []), '--', ...paths(change)], false, undefined, 30000)
      const patch = splitPatch(diff)
      if (!patch) throw new GitError('Este diff não pode ser dividido em trechos (binário, vazio ou com vários arquivos).')
      if (patch.hunks[action.index] !== action.hunk) throw new GitError('O arquivo mudou desde a prévia. Reabra o diff e tente de novo.')
      let body = action.hunk
      if (action.lines !== undefined) {
        if (!Array.isArray(action.lines) || !action.lines.length || action.lines.length > 100000
          || !action.lines.every(line => Number.isSafeInteger(line) && line > 0)) throw new GitError('Seleção de linhas inválida.')
        const partial = selectLines(action.hunk, action.lines, action.mode !== 'stage')
        if (!partial) throw new GitError('Selecione ao menos uma linha adicionada ou removida.')
        body = partial
      }
      const args = ['apply', '--whitespace=nowarn', '--recount', ...(action.mode === 'discard' ? [] : ['--cached']), ...(action.mode === 'stage' ? [] : ['--reverse']), '-']
      try { await runGit(git, repo.path, args, false, patch.header + body, 30000) }
      catch (error) {
        throw new GitError('O Git não conseguiu aplicar o trecho: ' + (error instanceof Error ? error.message : 'erro desconhecido'))
      }
      return
    }
    case 'stageAll':
      if (repo.changes.some(change => change.kind === 'conflict')) throw new GitError('Resolva os conflitos antes de incluir tudo.')
      await run(['add', '--all']); return
    case 'unstageAll':
      if (repo.changes.some(change => change.kind === 'conflict')) throw new GitError('Resolva os conflitos antes de retirar tudo.')
      await run(repo.head ? ['reset', '--quiet'] : ['rm', '--cached', '-r', '-f', '-q', '.']); return
    case 'deleteBranch': {
      const ref = local(action.branch)
      if (ref.short === repo.branch) throw new GitError('Troque de branch antes de excluir a branch atual.')
      await run(['branch', action.force ? '-D' : '-d', ref.short]); return
    }
    case 'track': {
      const ref = overview.refs.find(ref => ref.type === 'remote' && ref.short === action.remoteBranch)
      if (!ref || ref.short.endsWith('/HEAD')) throw new GitError('Branch remota não encontrada.')
      const name = ref.short.slice(ref.short.indexOf('/') + 1)
      if (overview.refs.some(item => item.type === 'local' && item.short === name)) throw new GitError('Já existe uma branch local chamada ' + name + '.')
      await switching(['switch', '-c', await validateName(name), '--track', ref.name], name, action.stash); return
    }
    case 'tag': {
      const name = action.name
      if (typeof name !== 'string' || !name || name.startsWith('-') || name.length > 240) throw new GitError('Nome de tag inválido.')
      try { await run(['check-ref-format', 'refs/tags/' + name]) } catch { throw new GitError('Nome de tag inválido.') }
      await run(['tag', '--', name, oid(action.oid)]); return
    }
    case 'deleteTag': {
      const ref = overview.refs.find(ref => ref.type === 'tag' && ref.short === action.name)
      if (!ref) throw new GitError('Tag não encontrada.')
      await run(['tag', '-d', ref.short]); return
    }
    case 'reset':
      if (!['soft', 'mixed', 'hard'].includes(action.mode)) throw new GitError('Modo de reset inválido.')
      if (overview.operation) throw new GitError('Conclua ou aborte a operação em andamento antes do reset.')
      await run(['reset', '--' + action.mode, oid(action.oid), '--'], 120000); return
    case 'revert': await run(['revert', '--no-edit', oid(action.oid)], 120000); return
    case 'interactiveRebase': {
      const base = oid(action.base)
      if (overview.operation) throw new GitError('Conclua ou aborte a operação em andamento primeiro.')
      if (!repo.branch) throw new GitError('Selecione uma branch antes do rebase interativo.')
      const range = await commitRange(git, repo, base)
      if (!range.length) throw new GitError('Não há commits depois do commit escolhido.')
      if (range.some(item => item.merge)) throw new GitError('O intervalo contém commits de merge; o rebase interativo do GitTrama aceita só histórico linear.')
      const steps = action.steps
      const kinds = ['pick', 'reword', 'squash', 'fixup', 'drop']
      if (!Array.isArray(steps) || steps.length !== range.length
        || new Set(steps.map(step => step?.oid)).size !== range.length
        || !steps.every(step => step && range.some(item => item.oid === step.oid) && kinds.includes(step.action))) {
        throw new GitError('A lista do rebase não corresponde aos commits atuais. Reabra o rebase interativo.')
      }
      const kept = steps.filter(step => step.action !== 'drop')
      if (!kept.length) throw new GitError('Mantenha ao menos um commit; para remover tudo use reset.')
      if (kept[0].action === 'squash' || kept[0].action === 'fixup') throw new GitError('O primeiro commit mantido não pode ser squash nem fixup.')
      const folder = path.join(repo.gitDir, 'gittrama-rebase', randomUUID())
      await mkdir(folder, { recursive: true })
      const shell = (file: string) => "'" + file.replace(/\\/g, '/').replace(/'/g, "'\\''") + "'"
      const todo: string[] = []
      let count = 0
      for (const step of steps) {
        if (step.action === 'drop') { todo.push('drop ' + step.oid); continue }
        todo.push((step.action === 'pick' || step.action === 'reword' ? 'pick ' : 'fixup ') + step.oid)
        if (step.action === 'reword' || step.action === 'squash') {
          const text = message(step.message)
          const file = path.join(folder, 'mensagem-' + (++count) + '.txt')
          await writeFile(file, text + '\n')
          todo.push('exec git commit --amend --only --allow-empty --cleanup=whitespace -F ' + shell(file))
        }
      }
      const todoFile = path.join(folder, 'todo.txt')
      await writeFile(todoFile, todo.join('\n') + '\n')
      await runGit(git, repo.path, ['rebase', '-i', '--no-autosquash', '--no-update-refs', base], false, undefined, 300000,
        { GIT_SEQUENCE_EDITOR: 'cp ' + shell(todoFile) })
      return
    }
    case 'fetch':
    case 'pull':
    case 'push': {
      if (!overview.remotes.includes(action.remote) || action.remote.startsWith('-')) throw new GitError('Remoto não encontrado.')
      const remote = (args: string[]) => runGitStreaming(git, repo.path, args, context)
      if (action.type === 'fetch') await remote(['fetch', '--progress', '--', action.remote])
      else {
        if (!repo.branch) throw new GitError('Selecione uma branch primeiro.')
        if (action.type === 'push') await remote(['push', '--progress', '--set-upstream', '--', action.remote, 'refs/heads/' + repo.branch])
        else {
          const ref = local(repo.branch)
          const remoteHead = ref.upstream?.startsWith(action.remote + '/') ? ref.upstream.slice(action.remote.length + 1) : repo.branch
          await remote(['pull', '--progress', '--ff-only', '--', action.remote, 'refs/heads/' + remoteHead])
        }
      }
      return
    }
    case 'merge': await run(['merge', '--no-edit', integrable(action.branch).name], 120000); return
    case 'rebase': await run(['rebase', integrable(action.branch).name], 120000); return
    case 'branchAt': await run(['branch', '--', await validateName(action.branch), oid(action.oid)]); return
    case 'deleteRemoteBranch': {
      const ref = overview.refs.find(ref => ref.type === 'remote' && ref.short === action.remoteBranch)
      if (!ref || ref.short.endsWith('/HEAD')) throw new GitError('Branch remota não encontrada.')
      const remote = overview.remotes.filter(name => ref.short.startsWith(name + '/')).sort((a, b) => b.length - a.length)[0]
      if (!remote || remote.startsWith('-')) throw new GitError('Remoto não encontrado.')
      await runGitStreaming(git, repo.path, ['push', '--progress', '--', remote, ':refs/heads/' + ref.short.slice(remote.length + 1)], context)
      return
    }
    case 'cherryPick': await run(['cherry-pick', oid(action.oid)], 120000); return
    // Grava o commit-graph do Git: acelera o histórico em repositórios grandes (8x em 100 mil commits).
    case 'optimize': await run(['commit-graph', 'write', '--reachable', '--changed-paths'], 600000); return
    case 'operation': {
      if (overview.operation !== action.operation || !['continue', 'skip', 'abort'].includes(action.step)
        || (action.operation === 'merge' && action.step === 'skip')) throw new GitError('A operação solicitada não está em andamento.')
      await run([action.operation, '--' + action.step], 120000)
      return
    }
    case 'resolve': {
      const change = liveChange(repo, action.path)
      if (change.kind !== 'conflict') throw new GitError('O arquivo já não está em conflito.')
      if (action.side === 'edited') { await run(['add', '--', change.path]); return }
      if (action.side !== 'ours' && action.side !== 'theirs') throw new GitError('Versão do conflito inválida.')
      const entries = await run(['ls-files', '--unmerged', '--', change.path])
      const stage = action.side === 'ours' ? ' 2' : ' 3'
      if (!lines(entries).some(line => line.split('\t')[0].endsWith(stage))) await run(['rm', '--', change.path])
      else {
        await run(['checkout', '--' + action.side, '--', change.path])
        await run(['add', '--', change.path])
      }
      return
    }
    case 'editConflict': {
      const change = liveChange(repo, action.path)
      if (change.kind !== 'conflict' || typeof action.expected !== 'string' || typeof action.content !== 'string'
        || Buffer.byteLength(action.content) > diffLimit || action.content.includes('\0')) throw new GitError('Edição de conflito inválida.')
      const live = await workingConflict(repo.path, change.path)
      if (live.content !== action.expected) throw new GitError('O arquivo mudou fora do app. Reabra o editor para evitar sobrescrever alterações.')
      let proposed = /\r\n/.test(live.content) ? action.content.replace(/\r?\n/g, '\r\n') : action.content
      if (live.content.startsWith('\uFEFF') && !proposed.startsWith('\uFEFF')) proposed = '\uFEFF' + proposed
      const temporary = path.join(path.dirname(live.file), '.gittrama-' + randomUUID() + '.tmp')
      try {
        await writeFile(temporary, proposed, { flag: 'wx', mode: live.mode })
        if ((await workingConflict(repo.path, change.path)).content !== action.expected) throw new GitError('O arquivo foi alterado durante a edição. Reabra o editor.')
        await rename(temporary, live.file)
      } finally { await rm(temporary, { force: true }).catch(() => {}) }
      await run(['add', '--', change.path])
      return
    }
    case 'stashSave': await run(['stash', 'push', '--include-untracked', '-m', message(action.message)], 120000); return
    case 'stashApply': await run(['stash', 'apply', stash(action.oid)], 120000); return
    case 'stashPop': await run(['stash', 'pop', stash(action.oid)], 120000); return
    case 'stashDrop': await run(['stash', 'drop', stash(action.oid)]); return
    case 'worktreeAdd':
      if (!destination || !path.isAbsolute(destination)) throw new GitError('Selecione a pasta da worktree.')
      await run(['worktree', 'add', '--', destination, local(action.branch).short], 120000); return
    case 'worktreeRemove': {
      const item = overview.worktrees.find(worktree => worktree.path === action.path)
      if (!item || item.bare || item.locked || path.normalize(item.path) === path.normalize(repo.path)) {
        throw new GitError('A worktree está ativa, bloqueada ou não está disponível.')
      }
      await run(['worktree', 'remove', '--', item.path], 120000); return
    }
    default: throw new GitError('Operação indisponível.')
  }
}

export async function refreshAfterAction(git: string, repo: Repository, action: Action, destination?: string, context: RemoteContext = {}) {
  let message: string | undefined
  let dirty: boolean | undefined
  try { await executeAction(git, repo, action, destination, context) }
  catch (error) {
    if (!(error instanceof GitError)) throw error
    message = error.message
    dirty = error.dirty
  }
  const repository = await inspectRepository(git, repo.path)
  return dirty ? { repository, message, dirty } : { repository, message }
}
