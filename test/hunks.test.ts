import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inspectRepository, locateGit, runGit } from '../src/git.ts'
import { executeAction, readDiff } from '../src/features.ts'
import { selectLines, splitPatch } from '../src/patch.ts'
import type { Action } from '../src/contracts.ts'

test('splitPatch separa cabeçalho e trechos e recusa binários e vários arquivos', () => {
  const diff = 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d\n\\ No newline at end of file\n'
  const patch = splitPatch(diff)!
  assert.equal(patch.header, 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n')
  assert.deepEqual(patch.hunks, ['@@ -1 +1 @@\n-a\n+b\n', '@@ -9 +9 @@\n-c\n+d\n\\ No newline at end of file\n'])
  assert.equal(patch.header + patch.hunks.join(''), diff)
  assert.equal(splitPatch('diff --git a/x b/x\nBinary files a/x and b/x differ\n'), null)
  assert.equal(splitPatch(diff + 'diff --git a/y b/y\n@@ -1 +1 @@\n-a\n+b\n'), null)
  assert.equal(splitPatch(''), null)
})

test('selectLines monta trechos parciais nos dois sentidos', () => {
  const hunk = '@@ -1,3 +1,3 @@\n a\n-b\n-c\n+B\n+C\n'
  assert.equal(selectLines(hunk, [2, 4], false), '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n')
  assert.equal(selectLines(hunk, [2, 4], true), '@@ -1,3 +1,3 @@\n a\n+B\n-b\n C\n')
  assert.equal(selectLines(hunk, [1], false), null)
  assert.equal(selectLines(hunk, [3, 5], false), '@@ -1,3 +1,3 @@\n a\n b\n-c\n+C\n')
  assert.equal(selectLines('@@ -1 +1 @@\n-x\n+y\n\\ No newline at end of file\n', [1], false), '@@ -1 +1 @@\n-x\n')
})

test('stage, retirada e descarte de linhas escolhidas com Git real', async () => {
  const git = await locateGit()
  const base = await mkdtemp(path.join(os.tmpdir(), 'gittrama-linhas-'))
  const repo = path.join(base, 'repo')
  const snapshot = () => inspectRepository(git, repo)
  const run = (...args: string[]) => runGit(git, repo, args)
  const act = async (action: Action) => executeAction(git, await snapshot(), action)
  const file = path.join(repo, 'lista.txt')
  try {
    await mkdir(repo)
    await run('init', '--template=', '-qb', 'main')
    await run('config', '--local', 'user.name', 'GitTrama Fixture')
    await run('config', '--local', 'user.email', 'fixture@example.invalid')
    await run('config', '--local', 'commit.gpgsign', 'false')
    await run('config', '--local', 'core.autocrlf', 'false')
    await writeFile(file, 'a\nb\nc\nd\n')
    await run('add', '--', 'lista.txt')
    await run('commit', '-qm', 'Base')

    // b -> B, c -> C e uma linha nova no fim; tudo no mesmo trecho.
    await writeFile(file, 'a\nB\nC\nd\nnova\n')
    const work = splitPatch(await readDiff(git, await snapshot(), { source: 'worktree', path: 'lista.txt' }))!
    assert.equal(work.hunks.length, 1)
    const lines = work.hunks[0].replace(/\n$/, '').split('\n')
    const pick = (...texts: string[]) => texts.map(text => lines.indexOf(text))
    await act({ type: 'hunk', path: 'lista.txt', mode: 'stage', index: 0, hunk: work.hunks[0], lines: pick('-b', '+B') })
    assert.equal(await run('show', ':lista.txt'), 'a\nB\nc\nd\n')
    assert.equal(await readFile(file, 'utf8'), 'a\nB\nC\nd\nnova\n')

    const work2 = splitPatch(await readDiff(git, await snapshot(), { source: 'worktree', path: 'lista.txt' }))!
    const lines2 = work2.hunks[0].replace(/\n$/, '').split('\n')
    await act({ type: 'hunk', path: 'lista.txt', mode: 'stage', index: 0, hunk: work2.hunks[0], lines: [lines2.indexOf('+nova')] })
    assert.equal(await run('show', ':lista.txt'), 'a\nB\nc\nd\nnova\n')

    const staged = splitPatch(await readDiff(git, await snapshot(), { source: 'index', path: 'lista.txt' }))!
    const stagedLines = staged.hunks.flatMap((hunk, index) => hunk.replace(/\n$/, '').split('\n').map((line, at) => ({ index, at, line })))
    const nova = stagedLines.find(item => item.line === '+nova')!
    await act({ type: 'hunk', path: 'lista.txt', mode: 'unstage', index: nova.index, hunk: staged.hunks[nova.index], lines: [nova.at] })
    assert.equal(await run('show', ':lista.txt'), 'a\nB\nc\nd\n')

    const work3 = splitPatch(await readDiff(git, await snapshot(), { source: 'worktree', path: 'lista.txt' }))!
    const workLines = work3.hunks.flatMap((hunk, index) => hunk.replace(/\n$/, '').split('\n').map((line, at) => ({ index, at, line })))
    const novaWork = workLines.find(item => item.line === '+nova')!
    await act({ type: 'hunk', path: 'lista.txt', mode: 'discard', index: novaWork.index, hunk: work3.hunks[novaWork.index], lines: [novaWork.at] })
    assert.equal(await readFile(file, 'utf8'), 'a\nB\nC\nd\n')
    assert.equal(await run('show', ':lista.txt'), 'a\nB\nc\nd\n')

    await assert.rejects(act({ type: 'hunk', path: 'lista.txt', mode: 'stage', index: 0,
      hunk: splitPatch(await readDiff(git, await snapshot(), { source: 'worktree', path: 'lista.txt' }))!.hunks[0], lines: [0] }), /inválida/)
    await assert.rejects(act({ type: 'hunk', path: 'lista.txt', mode: 'stage', index: 0,
      hunk: splitPatch(await readDiff(git, await snapshot(), { source: 'worktree', path: 'lista.txt' }))!.hunks[0], lines: [1] }), /ao menos uma linha/)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('stage, unstage e descarte por trecho com Git real', async () => {
  const git = await locateGit()
  const base = await mkdtemp(path.join(os.tmpdir(), 'gittrama-trechos-'))
  const repo = path.join(base, 'repo trechos')
  const snapshot = () => inspectRepository(git, repo)
  const run = (...args: string[]) => runGit(git, repo, args)
  const act = async (action: Action) => executeAction(git, await snapshot(), action)
  const diff = async (source: 'index' | 'worktree', file = 'texto.txt') => readDiff(git, await snapshot(), { source, path: file })
  const numbered = (edit: (line: number) => string) => Array.from({ length: 30 }, (_, i) => edit(i + 1)).join('\n') + '\n'
  const original = numbered(i => 'linha ' + i)
  try {
    await mkdir(repo)
    await run('init', '--template=', '-qb', 'main')
    await run('config', '--local', 'user.name', 'GitTrama Fixture')
    await run('config', '--local', 'user.email', 'fixture@example.invalid')
    await run('config', '--local', 'commit.gpgsign', 'false')
    await run('config', '--local', 'core.autocrlf', 'false')
    await writeFile(path.join(repo, 'texto.txt'), original)
    await writeFile(path.join(repo, 'crlf.txt'), 'um\r\ndois\r\n')
    await run('add', '--', 'texto.txt', 'crlf.txt')
    await run('commit', '-qm', 'Base')

    const edited = numbered(i => i === 2 ? 'linha 2 ALTERADA' : i === 25 ? 'linha 25 ALTERADA' : 'linha ' + i)
    await writeFile(path.join(repo, 'texto.txt'), edited)
    const work = splitPatch(await diff('worktree'))!
    assert.equal(work.hunks.length, 2)

    await act({ type: 'hunk', path: 'texto.txt', mode: 'stage', index: 0, hunk: work.hunks[0] })
    const staged = await diff('index')
    assert.match(staged, /\+linha 2 ALTERADA/)
    assert.doesNotMatch(staged, /linha 25 ALTERADA/)
    const remaining = await diff('worktree')
    assert.match(remaining, /\+linha 25 ALTERADA/)
    assert.doesNotMatch(remaining, /linha 2 ALTERADA/)
    assert.equal(await readFile(path.join(repo, 'texto.txt'), 'utf8'), edited)

    await assert.rejects(act({ type: 'hunk', path: 'texto.txt', mode: 'stage', index: 0, hunk: work.hunks[0] }), /mudou/)
    await assert.rejects(act({ type: 'hunk', path: 'texto.txt', mode: 'stage', index: 7, hunk: work.hunks[0] }), /mudou/)

    const index = splitPatch(staged)!
    await act({ type: 'hunk', path: 'texto.txt', mode: 'unstage', index: 0, hunk: index.hunks[0] })
    assert.equal(await diff('index'), '')
    assert.equal((await snapshot()).changes.find(change => change.path === 'texto.txt')?.index, '.')

    const again = splitPatch(await diff('worktree'))!
    await act({ type: 'hunk', path: 'texto.txt', mode: 'discard', index: 1, hunk: again.hunks[1] })
    assert.equal(await readFile(path.join(repo, 'texto.txt'), 'utf8'), numbered(i => i === 2 ? 'linha 2 ALTERADA' : 'linha ' + i))

    await writeFile(path.join(repo, 'crlf.txt'), 'um\r\ndois mudou\r\n')
    const crlf = splitPatch(await diff('worktree', 'crlf.txt'))!
    await act({ type: 'hunk', path: 'crlf.txt', mode: 'stage', index: 0, hunk: crlf.hunks[0] })
    assert.equal(await run('show', ':crlf.txt'), 'um\r\ndois mudou\r\n')

    await writeFile(path.join(repo, 'novo.txt'), 'novo\n')
    await assert.rejects(act({ type: 'hunk', path: 'novo.txt', mode: 'stage', index: 0, hunk: '' }), /rastreados/)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 5 })
  }
})
