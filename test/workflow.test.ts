import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inspectRepository, locateGit, runGit } from '../src/git.ts'
import { executeAction, readDiff, readHistory, readOverview, refreshAfterAction } from '../src/features.ts'
import type { Action } from '../src/contracts.ts'

test('fluxo Git real com branches, diff, commits, remotos, stash, conflitos e worktrees', async () => {
  const git = await locateGit()
  const base = await mkdtemp(path.join(os.tmpdir(), 'gittrama-'))
  const repo = path.join(base, 'projeto com espaços')
  const bare = path.join(base, 'servidor.git')
  const worktree = path.join(base, 'pasta vinculada')
  const snapshot = () => inspectRepository(git, repo)
  const run = (directory: string, ...args: string[]) => runGit(git, directory, args)
  const act = async (action: Action, destination?: string) => executeAction(git, await snapshot(), action, destination)
  const write = (file: string, body: string) => writeFile(path.join(repo, file), body)
  try {
    await mkdir(repo)
    await run(repo, 'init', '--template=', '-qb', 'main')
    await run(repo, 'config', '--local', 'user.name', 'GitTrama Fixture')
    await run(repo, 'config', '--local', 'user.email', 'fixture@example.invalid')
    await run(repo, 'config', '--local', 'commit.gpgsign', 'false')
    await run(repo, 'config', '--local', 'core.hooksPath', 'missing-hooks')
    await write('base.txt', 'original\n')
    const untracked = await readDiff(git, await snapshot(), { source: 'worktree', path: 'base.txt' })
    assert.match(untracked, /\+original/)
    await act({ type: 'stage', path: 'base.txt' })
    await act({ type: 'unstage', path: 'base.txt' })
    assert.equal((await snapshot()).changes[0]?.kind, 'untracked')
    await act({ type: 'stage', path: 'base.txt' })
    assert.match(await readDiff(git, await snapshot(), { source: 'index', path: 'base.txt' }), /\+original/)
    await act({ type: 'commit', message: 'Commit inicial' })
    const initial = (await snapshot()).head!
    assert.match(await readDiff(git, await snapshot(), { source: 'commit', oid: initial }), /\+original/)

    await act({ type: 'create', branch: 'lateral' })
    await act({ type: 'rename', from: 'lateral', to: 'tema' })
    await write('base.txt', 'tema\n')
    await act({ type: 'stage', path: 'base.txt' })
    await act({ type: 'commit', message: 'Alteração do tema' })
    const topic = (await snapshot()).head!
    await act({ type: 'switch', branch: 'main' })
    await write('base.txt', 'principal\n')
    await act({ type: 'stage', path: 'base.txt' })
    await act({ type: 'commit', message: 'Mudança principal' })
    const conflict = await refreshAfterAction(git, await snapshot(), { type: 'merge', branch: 'tema' })
    assert.ok(conflict.message)
    assert.equal(conflict.repository.changes[0]?.kind, 'conflict')
    assert.equal((await readOverview(git, await snapshot())).operation, 'merge')
    assert.match(await readDiff(git, await snapshot(), { source: 'conflict', path: 'base.txt', side: 'theirs' }), /tema/)
    const working = await readDiff(git, await snapshot(), { source: 'conflict', path: 'base.txt', side: 'working' })
    await assert.rejects(act({ type: 'editConflict', path: 'base.txt', expected: 'versão antiga', content: 'tema\n' }), /mudou/)
    await act({ type: 'editConflict', path: 'base.txt', expected: working, content: 'tema\n' })
    await act({ type: 'operation', operation: 'merge', step: 'continue' })
    const merged = await snapshot()
    const graph = await readHistory(git, merged, 0, [merged.head!])
    assert.equal(graph.commits[0].oid, merged.head)
    assert.equal(graph.commits[0].parents.length, 2)
    assert.equal(graph.commits.at(-1)?.oid, initial)
    assert.equal(graph.commits.some(commit => commit.oid === topic), true)

    await act({ type: 'create', branch: 'reaplicar' })
    await write('rebase.txt', 'commit a reaplicar\n')
    await act({ type: 'stage', path: 'rebase.txt' })
    await act({ type: 'commit', message: 'Mudança para rebase' })
    await act({ type: 'switch', branch: 'main' })
    await write('base-nova.txt', 'nova base\n')
    await act({ type: 'stage', path: 'base-nova.txt' })
    await act({ type: 'commit', message: 'Nova base' })
    const newBase = (await snapshot()).head!
    await act({ type: 'switch', branch: 'reaplicar' })
    await act({ type: 'rebase', branch: 'main' })
    assert.equal((await run(repo, 'rev-parse', 'HEAD^')).trim(), newBase)
    await act({ type: 'switch', branch: 'main' })

    await write('pendência.txt', 'local\n')
    await act({ type: 'stashSave', message: 'Guardar arquivo' })
    const [stash] = (await readOverview(git, await snapshot())).stashes
    assert.ok(stash?.oid)
    await act({ type: 'stashPop', oid: stash.oid })
    assert.equal((await snapshot()).changes[0]?.path, 'pendência.txt')
    await act({ type: 'stage', path: 'pendência.txt' })
    await act({ type: 'commit', message: 'Arquivo recuperado' })
    const restoredCommit = (await snapshot()).head!
    await act({ type: 'worktreeAdd', branch: 'tema' }, worktree)
    const linked = await inspectRepository(git, worktree)
    assert.equal(linked.kind, 'linked-worktree')
    await executeAction(git, linked, { type: 'cherryPick', oid: restoredCommit })
    assert.match(await run(worktree, 'log', '-1', '--format=%s'), /Arquivo recuperado/)
    await act({ type: 'worktreeRemove', path: (await readOverview(git, await snapshot())).worktrees.find(w => w.branch === 'tema')!.path })

    await run(base, 'init', '--bare', '--template=', '-qb', 'main', bare)
    await run(repo, 'remote', 'add', 'origin', bare)
    await act({ type: 'push', remote: 'origin' })
    await act({ type: 'fetch', remote: 'origin' })
    await act({ type: 'pull', remote: 'origin' })
    assert.equal((await snapshot()).upstream, 'origin/main')
    assert.equal((await inspectRepository(git, bare)).head, restoredCommit)

    const batch = Array.from({ length: 125 }, (_, i) => {
      const subject = 'Paginação ' + i
      return 'commit refs/heads/longo\ncommitter Fixture <fixture@example.invalid> 1700000000 +0000\ndata '
        + Buffer.byteLength(subject) + '\n' + subject + '\n' + (i === 0 ? 'from ' + initial + '\n' : '') + '\n'
    }).join('') + 'done\n'
    execFileSync(git, ['-C', repo, 'fast-import', '--quiet'], { input: batch, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    const tip = (await run(repo, 'rev-parse', 'refs/heads/longo')).trim()
    const first = await readHistory(git, await snapshot(), 0, [tip])
    const second = await readHistory(git, await snapshot(), first.commits.length, [tip])
    assert.equal(first.commits.length, 120)
    assert.equal(first.more, true)
    assert.equal(second.commits.length, 6)
    assert.equal(second.more, false)
    assert.equal(new Set([...first.commits, ...second.commits].map(commit => commit.oid)).size, 126)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
