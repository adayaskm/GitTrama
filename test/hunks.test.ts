import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inspectRepository, locateGit, runGit } from '../src/git.ts'
import { executeAction, readDiff } from '../src/features.ts'
import { splitPatch } from '../src/patch.ts'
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
