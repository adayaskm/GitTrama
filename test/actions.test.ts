import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inspectRepository, locateGit, runGit } from '../src/git.ts'
import { executeAction, readDiff, readOverview } from '../src/features.ts'
import type { Action } from '../src/contracts.ts'

test('descartar, incluir tudo, amend, tags, branches remotas, revert e reset', async () => {
  const git = await locateGit()
  const base = await mkdtemp(path.join(os.tmpdir(), 'gittrama-acoes-'))
  const repo = path.join(base, 'repo ações')
  const server = path.join(base, 'servidor.git')
  const snapshot = () => inspectRepository(git, repo)
  const run = (directory: string, ...args: string[]) => runGit(git, directory, args)
  const act = async (action: Action) => executeAction(git, await snapshot(), action)
  const write = (file: string, body: string) => writeFile(path.join(repo, file), body)
  const read = (file: string) => readFile(path.join(repo, file), 'utf8')
  try {
    await mkdir(repo)
    await run(repo, 'init', '--template=', '-qb', 'main')
    await run(repo, 'config', '--local', 'user.name', 'GitTrama Fixture')
    await run(repo, 'config', '--local', 'user.email', 'fixture@example.invalid')
    await run(repo, 'config', '--local', 'commit.gpgsign', 'false')
    await run(repo, 'config', '--local', 'core.hooksPath', 'missing-hooks')
    await run(repo, 'config', '--local', 'core.autocrlf', 'false')

    await write('a.txt', 'um\n')
    await write('-b.txt', 'dois\n')
    await act({ type: 'stageAll' })
    assert.ok((await snapshot()).changes.every(change => change.index === 'A'))
    await act({ type: 'unstageAll' })
    assert.ok((await snapshot()).changes.every(change => change.kind === 'untracked'))
    await act({ type: 'stageAll' })
    await act({ type: 'commit', message: 'Primeiro' })
    await act({ type: 'commit', message: 'Primeiro corrigido\n\nCorpo da mensagem', amend: true })
    const first = (await snapshot()).head!
    assert.equal((await run(repo, 'rev-list', '--count', 'HEAD')).trim(), '1')
    const shown = await readDiff(git, await snapshot(), { source: 'commit', oid: first })
    assert.match(shown, /Primeiro corrigido/)
    assert.match(shown, /Corpo da mensagem/)

    await write('a.txt', 'alterado\n')
    await write('novo.txt', 'temporário\n')
    await act({ type: 'discard', path: 'a.txt' })
    assert.equal(await read('a.txt'), 'um\n')
    await act({ type: 'discard', path: 'novo.txt' })
    await assert.rejects(access(path.join(repo, 'novo.txt')))
    assert.equal((await snapshot()).changes.length, 0)

    await write('a.txt', 'stage\n')
    await act({ type: 'stage', path: 'a.txt' })
    await write('a.txt', 'pasta\n')
    await act({ type: 'discard', path: 'a.txt' })
    assert.equal(await read('a.txt'), 'stage\n')
    await act({ type: 'commit', message: 'Segundo' })
    const second = (await snapshot()).head!

    await act({ type: 'tag', name: 'v1.0', oid: first })
    await assert.rejects(act({ type: 'tag', name: 'nome inválido', oid: first }), /tag/i)
    assert.ok((await readOverview(git, await snapshot())).refs.some(ref => ref.type === 'tag' && ref.short === 'v1.0' && ref.oid === first))
    await act({ type: 'deleteTag', name: 'v1.0' })
    assert.ok(!(await readOverview(git, await snapshot())).refs.some(ref => ref.type === 'tag'))

    await act({ type: 'revert', oid: second })
    assert.equal(await read('a.txt'), 'um\n')
    assert.equal((await run(repo, 'rev-list', '--count', 'HEAD')).trim(), '3')

    await act({ type: 'reset', oid: second, mode: 'mixed' })
    assert.equal((await snapshot()).head, second)
    assert.equal(await read('a.txt'), 'um\n')
    await act({ type: 'reset', oid: second, mode: 'hard' })
    assert.equal(await read('a.txt'), 'stage\n')
    assert.equal((await snapshot()).changes.length, 0)
    await act({ type: 'reset', oid: first, mode: 'soft' })
    assert.equal((await snapshot()).changes.find(change => change.path === 'a.txt')?.index, 'M')
    await act({ type: 'reset', oid: second, mode: 'hard' })

    await act({ type: 'create', branch: 'tema' })
    await act({ type: 'switch', branch: 'main' })
    await assert.rejects(act({ type: 'deleteBranch', branch: 'main' }), /atual/)
    await act({ type: 'deleteBranch', branch: 'tema' })
    await act({ type: 'create', branch: 'solta' })
    await write('a.txt', 'solta\n')
    await act({ type: 'stage', path: 'a.txt' })
    await act({ type: 'commit', message: 'Só na branch solta' })
    await act({ type: 'switch', branch: 'main' })
    await assert.rejects(act({ type: 'deleteBranch', branch: 'solta' }))
    await act({ type: 'deleteBranch', branch: 'solta', force: true })

    // Troca bloqueada por alterações locais: erro marcado como dirty; com stash, troca e guarda.
    const original = await read('a.txt')
    await act({ type: 'create', branch: 'outra' })
    await write('a.txt', 'da outra\n')
    await act({ type: 'stage', path: 'a.txt' })
    await act({ type: 'commit', message: 'Muda a.txt na outra' })
    await act({ type: 'switch', branch: 'main' })
    await write('a.txt', 'local sem commit\n')
    await assert.rejects(act({ type: 'switch', branch: 'outra' }), (error: Error & { dirty?: boolean }) =>
      error.dirty === true && /a\.txt/.test(error.message) && /stash/.test(error.message))
    await act({ type: 'switch', branch: 'outra', stash: true })
    assert.equal((await snapshot()).branch, 'outra')
    assert.equal(await read('a.txt'), 'da outra\n')
    const stashed = (await readOverview(git, await snapshot())).stashes
    assert.equal(stashed.length, 1)
    assert.match(stashed[0].subject, /antes de trocar para outra/)
    await act({ type: 'switch', branch: 'main' })
    await act({ type: 'stashPop', oid: stashed[0].oid })
    assert.equal(await read('a.txt'), 'local sem commit\n')
    await write('a.txt', original)
    await act({ type: 'deleteBranch', branch: 'outra', force: true })

    await run(base, 'init', '--bare', '-q', server)
    await run(repo, 'remote', 'add', 'origin', server)
    await act({ type: 'create', branch: 'remota' })
    await act({ type: 'push', remote: 'origin' })
    await act({ type: 'switch', branch: 'main' })
    await act({ type: 'deleteBranch', branch: 'remota', force: true })
    await act({ type: 'track', remoteBranch: 'origin/remota' })
    const tracked = await snapshot()
    assert.equal(tracked.branch, 'remota')
    assert.equal(tracked.upstream, 'origin/remota')
    await assert.rejects(act({ type: 'track', remoteBranch: 'origin/remota' }), /Já existe/)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 5 })
  }
})
