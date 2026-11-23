import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inspectRepository, locateGit, runGit } from '../src/git.ts'
import { executeAction, readDiff } from '../src/features.ts'
import { blame, cloneSource, commitRange, fileLog, folderName, listFiles, searchCommits, suggestFolder } from '../src/tools.ts'
import { captureUndoState, performUndo, recordUndo, undoState } from '../src/undo.ts'
import type { Action } from '../src/contracts.ts'

async function setup(prefix: string) {
  const git = await locateGit()
  const base = await mkdtemp(path.join(os.tmpdir(), prefix))
  const repo = path.join(base, 'repo')
  await mkdir(repo)
  const run = (...args: string[]) => runGit(git, repo, args)
  await run('init', '--template=', '-qb', 'main')
  await run('config', '--local', 'user.name', 'Ana Teste')
  await run('config', '--local', 'user.email', 'ana@example.invalid')
  await run('config', '--local', 'commit.gpgsign', 'false')
  await run('config', '--local', 'core.autocrlf', 'false')
  const snapshot = () => inspectRepository(git, repo)
  const write = (file: string, body: string) => writeFile(path.join(repo, file), body)
  const commit = async (file: string, body: string, message: string) => {
    await write(file, body)
    await run('add', '--', file)
    await run('commit', '-qm', message)
    return (await snapshot()).head!
  }
  return { git, base, repo, run, snapshot, write, commit }
}

test('endereços e nomes de pasta para clonar', () => {
  assert.equal(cloneSource(' https://github.com/a/b.git '), 'https://github.com/a/b.git')
  assert.equal(cloneSource('git@github.com:a/b.git'), 'git@github.com:a/b.git')
  assert.throws(() => cloneSource('ext::sh -c touch% /tmp/x'), /Use um endereço/)
  assert.throws(() => cloneSource('--upload-pack=x'), /inválido/)
  assert.equal(suggestFolder('https://github.com/a/Meu-Projeto.git'), 'Meu-Projeto')
  assert.equal(suggestFolder('git@host:grupo/x'), 'x')
  assert.equal(folderName(' projeto '), 'projeto')
  assert.throws(() => folderName('..'), /inválido/)
  assert.throws(() => folderName('a/b'), /inválido/)
})

test('histórico de arquivo, blame, busca e lista de arquivos', async () => {
  const t = await setup('gittrama-hist-')
  try {
    const first = await t.commit('notas.txt', 'um\ndois\n', 'Primeira versão das notas')
    await t.run('mv', 'notas.txt', 'leia.txt')
    await t.run('commit', '-qm', 'Renomeia notas')
    await t.run('config', '--local', 'user.name', 'Bruno Teste')
    const third = await t.commit('leia.txt', 'um\ndois alterado\ntrês\n', 'Ajusta a segunda linha com palavra-chave ZEBRA')
    await t.commit('outro.txt', 'conteúdo secreto XYZ\n', 'Outro arquivo')
    const repo = await t.snapshot()

    assert.deepEqual((await listFiles(t.git, repo)).sort(), ['leia.txt', 'outro.txt'])
    const log = await fileLog(t.git, repo, 'leia.txt')
    assert.equal(log.length, 3)
    assert.equal(log[0].oid, third)
    assert.equal(log.at(-1)!.oid, first)
    assert.equal(log[0].email, 'ana@example.invalid')
    await assert.rejects(fileLog(t.git, repo, '../fora.txt'), /fora/)

    const lines = await blame(t.git, repo, 'leia.txt', null)
    assert.deepEqual(lines.map(line => line.content), ['um', 'dois alterado', 'três'])
    assert.equal(lines[0].oid, first)
    assert.equal(lines[1].oid, third)
    assert.equal(lines[1].author, 'Bruno Teste')
    const old = await blame(t.git, repo, 'leia.txt', log[1].oid)
    assert.deepEqual(old.map(line => line.content), ['um', 'dois'])

    assert.deepEqual((await searchCommits(t.git, repo, 'zebra', 'message')).map(c => c.oid), [third])
    assert.equal((await searchCommits(t.git, repo, 'bruno', 'author')).length, 2)
    assert.equal((await searchCommits(t.git, repo, 'XYZ', 'content')).length, 1)
    assert.deepEqual((await searchCommits(t.git, repo, third.slice(0, 8), 'hash')).map(c => c.oid), [third])
    assert.deepEqual(await searchCommits(t.git, repo, 'ffffffff', 'hash'), [])

    const shown = await readDiff(t.git, repo, { source: 'fileCommit', oid: first, path: 'leia.txt' })
    assert.match(shown, /Primeira versão/)
    assert.match(shown, /\+dois/)
  } finally { await rm(t.base, { recursive: true, force: true, maxRetries: 5 }) }
})

test('rebase interativo: reordenar, renomear, squash e descartar', async () => {
  const t = await setup('gittrama-rebase-')
  const act = async (action: Action) => executeAction(t.git, await t.snapshot(), action)
  try {
    const base = await t.commit('base.txt', 'base\n', 'Base')
    const a = await t.commit('a.txt', 'a\n', 'Commit A')
    const b = await t.commit('b.txt', 'b\n', 'Commit B')
    const c = await t.commit('c.txt', 'c\n', 'Commit C')
    const d = await t.commit('d.txt', 'd\n', 'Commit D')
    const range = await commitRange(t.git, await t.snapshot(), base)
    assert.deepEqual(range.map(item => item.oid), [a, b, c, d])

    await assert.rejects(act({ type: 'interactiveRebase', base, steps: [{ oid: a, action: 'squash', message: 'x' }, { oid: b, action: 'pick' }, { oid: c, action: 'pick' }, { oid: d, action: 'pick' }] }), /primeiro/)
    await assert.rejects(act({ type: 'interactiveRebase', base, steps: [{ oid: a, action: 'pick' }] }), /não corresponde/)

    await act({
      type: 'interactiveRebase', base, steps: [
        { oid: c, action: 'reword', message: 'C renomeado\n\nCom corpo' },
        { oid: a, action: 'pick' },
        { oid: b, action: 'squash', message: 'A e B juntos' },
        { oid: d, action: 'drop' },
      ],
    })
    const subjects = (await t.run('log', '--format=%s', '--reverse', base + '..HEAD')).trim().split('\n')
    assert.deepEqual(subjects, ['C renomeado', 'A e B juntos'])
    assert.match(await t.run('log', '-1', '--format=%B', 'HEAD~1'), /Com corpo/)
    const files = (await t.run('ls-files')).trim().split('\n').sort()
    assert.deepEqual(files, ['a.txt', 'b.txt', 'base.txt', 'c.txt'])
    assert.equal((await t.snapshot()).branch, 'main')
    assert.equal((await t.snapshot()).changes.length, 0)
  } finally { await rm(t.base, { recursive: true, force: true, maxRetries: 5 }) }
})

test('desfazer e refazer commits, stage, descarte, branches, tags e merge', async () => {
  const t = await setup('gittrama-undo-')
  const step = async (action: Action) => {
    const repo = await t.snapshot()
    const before = await captureUndoState(t.git, repo, action)
    await executeAction(t.git, repo, action)
    await recordUndo(t.git, await t.snapshot(), action, before)
  }
  const undo = async () => performUndo(t.git, await t.snapshot(), 'undo')
  const redo = async () => performUndo(t.git, await t.snapshot(), 'redo')
  try {
    const base = await t.commit('a.txt', 'a\n', 'Base')

    await t.write('a.txt', 'a2\n')
    await step({ type: 'stage', path: 'a.txt' })
    assert.equal(undoState(await t.snapshot()).undo, 'incluir a.txt')
    await undo()
    assert.equal((await t.snapshot()).changes[0].index, '.')
    await redo()
    assert.equal((await t.snapshot()).changes[0].index, 'M')

    await step({ type: 'commit', message: 'Segundo' })
    const second = (await t.snapshot()).head
    await undo()
    let repo = await t.snapshot()
    assert.equal(repo.head, base)
    assert.equal(repo.changes[0].index, 'M', 'o conteúdo volta para o stage')
    await redo()
    assert.equal((await t.snapshot()).head, second)

    await t.write('a.txt', 'perdido?\n')
    await step({ type: 'discard', path: 'a.txt' })
    assert.equal(await readFile(path.join(t.repo, 'a.txt'), 'utf8'), 'a2\n')
    await undo()
    assert.equal(await readFile(path.join(t.repo, 'a.txt'), 'utf8'), 'perdido?\n')
    await t.run('checkout', '--', 'a.txt')

    await step({ type: 'create', branch: 'tema' })
    assert.equal((await t.snapshot()).branch, 'tema')
    await undo()
    repo = await t.snapshot()
    assert.equal(repo.branch, 'main')
    assert.ok(!(await t.run('branch', '--list', 'tema')).trim())
    await redo()
    assert.equal((await t.snapshot()).branch, 'tema')
    await t.commit('t.txt', 't\n', 'No tema')
    await step({ type: 'switch', branch: 'main' })

    await step({ type: 'deleteBranch', branch: 'tema', force: true })
    await undo()
    assert.ok((await t.run('branch', '--list', 'tema')).trim())

    await step({ type: 'tag', name: 'v1', oid: base })
    await undo()
    assert.ok(!(await t.run('tag', '--list')).trim())
    await redo()
    await step({ type: 'deleteTag', name: 'v1' })
    await undo()
    assert.equal((await t.run('rev-parse', 'v1')).trim(), base)

    const beforeMerge = (await t.snapshot()).head
    await step({ type: 'merge', branch: 'tema' })
    assert.notEqual((await t.snapshot()).head, beforeMerge)
    await undo()
    assert.equal((await t.snapshot()).head, beforeMerge)

    // Mudança externa invalida o desfazer.
    await redo()
    await t.commit('x.txt', 'x\n', 'Commit externo')
    await assert.rejects(undo(), /mudou/)
  } finally { await rm(t.base, { recursive: true, force: true, maxRetries: 5 }) }
})
