import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inspectRepository, locateGit, parseStatus } from '../src/git.ts'

test('interpreta conflitos e renames sem alterar espaços no caminho', () => {
  const parsed = parseStatus([
    '# branch.oid abcdef',
    '# branch.head (detached)',
    '2 R. N... 100644 100644 100644 a b R100 novo nome.txt',
    '# branch.head nome-antigo.txt',
    'u UU N... 100644 100644 100644 100644 a b c conflito.txt',
    '?   arquivo com espaços.txt',
    '',
  ].join('\0'))
  assert.equal(parsed.branch, null)
  assert.deepEqual(parsed.changes.map(change => [change.path, change.originalPath, change.kind]), [
    ['novo nome.txt', '# branch.head nome-antigo.txt', 'tracked'],
    ['conflito.txt', undefined, 'conflict'],
    ['  arquivo com espaços.txt', undefined, 'untracked'],
  ])
})

test('Git real cobre abertura de subpasta, index, worktree, HEAD e bare', async () => {
  const git = await locateGit()
  const directory = await mkdtemp(path.join(os.tmpdir(), 'marco-'))
  const repo = path.join(directory, 'repositório local')
  const subdir = path.join(repo, 'subpasta')
  const bare = path.join(directory, 'armazenamento.git')
  const linked = path.join(directory, 'worktree vinculada')
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(directory, 'empty-gitconfig'),
  }
  const run = (cwd: string, ...args: string[]) => execFileSync(git, ['-C', cwd, ...args], {
    env, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
  try {
    await mkdir(subdir, { recursive: true })
    await assert.rejects(inspectRepository(git, directory), /não pertence/)
    run(repo, 'init', '-q', '-b', 'main')
    const empty = await inspectRepository(git, subdir)
    assert.equal(empty.branch, 'main')
    assert.equal(empty.head, null)
    assert.deepEqual(empty.changes, [])
    assert.equal(empty.path, await realpath(repo))

    await writeFile(path.join(repo, 'origem.txt'), 'conteúdo inicial\n')
    await writeFile(path.join(repo, 'duplo.txt'), 'conteúdo inicial\n')
    run(repo, 'add', '.')
    run(repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Inicial')
    const initialOid = run(repo, 'rev-parse', 'HEAD')
    await rename(path.join(repo, 'origem.txt'), path.join(repo, 'destino com espaço.txt'))
    await writeFile(path.join(repo, 'duplo.txt'), 'versão em stage\n')
    run(repo, 'add', '-A')
    await writeFile(path.join(repo, 'duplo.txt'), 'versão local\n')
    await writeFile(path.join(repo, 'ainda não rastreado.txt'), 'novo\n')
    const dirty = await inspectRepository(git, subdir)
    assert.equal(dirty.head, initialOid)
    assert.deepEqual(dirty.changes.find(change => change.index === 'R'), {
      path: 'destino com espaço.txt', originalPath: 'origem.txt', index: 'R', worktree: '.', kind: 'tracked',
    })
    assert.equal(dirty.changes.find(change => change.path === 'duplo.txt')?.worktree, 'M')
    assert.equal(dirty.changes.find(change => change.kind === 'untracked')?.path, 'ainda não rastreado.txt')

    run(repo, 'worktree', 'add', '--detach', '-q', linked, initialOid)
    const other = await inspectRepository(git, linked)
    assert.equal(other.kind, 'linked-worktree')
    assert.equal(other.branch, null)
    assert.equal(other.head, initialOid)
    assert.equal(other.commonDir, dirty.commonDir)

    run(directory, 'clone', '--bare', '-q', repo, bare)
    const storage = await inspectRepository(git, bare)
    assert.equal(storage.kind, 'bare')
    assert.equal(storage.branch, 'main')
    assert.equal(storage.head, initialOid)
    assert.deepEqual(storage.changes, [])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
