import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inspectRepository, locateGit, runGit } from '../src/git.ts'
import { readDiff } from '../src/features.ts'
import { blame, fileLog, searchCommits } from '../src/tools.ts'

// Um repositório hostil pode declarar conversores (textconv) e diff externo na própria config.
// O app não deve executá-los ao mostrar diff, blame, histórico de arquivo ou buscar conteúdo.
test('não executa textconv nem diff externo definidos pelo repositório', async () => {
  const git = await locateGit()
  const base = await mkdtemp(path.join(os.tmpdir(), 'gittrama-seguranca-'))
  const repo = path.join(base, 'repo')
  const marker = path.join(repo, '.git', 'executou')
  const run = (...args: string[]) => runGit(git, repo, args)
  const ran = () => access(marker).then(() => true, () => false)
  try {
    await mkdir(repo)
    await run('init', '--template=', '-qb', 'main')
    await run('config', '--local', 'user.name', 'GitTrama Fixture')
    await run('config', '--local', 'user.email', 'fixture@example.invalid')
    await run('config', '--local', 'commit.gpgsign', 'false')
    await run('config', '--local', 'core.autocrlf', 'false')
    await writeFile(path.join(repo, '.gitattributes'), '*.bin diff=hostil\n')
    await writeFile(path.join(repo, 'a.bin'), 'um\n')
    await run('add', '-A')
    await run('commit', '-qm', 'Primeiro')
    await writeFile(path.join(repo, 'a.bin'), 'dois\n')
    await run('commit', '-qam', 'Segundo')
    await writeFile(path.join(repo, 'a.bin'), 'tres\n')
    await run('config', '--local', 'diff.hostil.textconv', 'sh -c \'echo x >> .git/executou; cat "$0"\'')
    await run('config', '--local', 'diff.external', 'sh -c \'echo x >> .git/executou\'')

    // Controle: o Git puro executa o conversor no blame.
    await run('blame', '--porcelain', '--', 'a.bin')
    assert.ok(await ran(), 'o cenário de teste deveria acionar o textconv')
    await rm(marker)

    const snapshot = await inspectRepository(git, repo)
    const head = (await run('rev-parse', 'HEAD')).trim()
    await blame(git, snapshot, 'a.bin', null)
    await fileLog(git, snapshot, 'a.bin')
    await searchCommits(git, snapshot, 'dois', 'content')
    await readDiff(git, snapshot, { source: 'commit', oid: head })
    await readDiff(git, snapshot, { source: 'worktree', path: 'a.bin' })
    assert.equal(await ran(), false, 'um conversor do repositório foi executado')
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 5 })
  }
})
