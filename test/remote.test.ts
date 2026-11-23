import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inspectRepository, locateGit, runGit, runGitStreaming } from '../src/git.ts'
import { executeAction } from '../src/features.ts'

async function fixture(git: string, base: string) {
  const repo = path.join(base, 'local')
  const server = path.join(base, 'servidor.git')
  const run = (cwd: string, ...args: string[]) => runGit(git, cwd, args)
  await mkdir(repo)
  await run(repo, 'init', '--template=', '-qb', 'main')
  await run(repo, 'config', '--local', 'user.name', 'GitTrama Fixture')
  await run(repo, 'config', '--local', 'user.email', 'fixture@example.invalid')
  await run(repo, 'config', '--local', 'commit.gpgsign', 'false')
  for (let i = 0; i < 5; i++) {
    await writeFile(path.join(repo, 'arquivo-' + i + '.txt'), ('conteúdo ' + i + '\n').repeat(2000))
    await run(repo, 'add', '--all')
    await run(repo, 'commit', '-qm', 'Commit ' + i)
  }
  await run(base, 'init', '--bare', '-q', server)
  await run(repo, 'remote', 'add', 'origin', 'file:///' + server.replace(/\\/g, '/'))
  return { repo, server, run }
}

test('push e fetch enviam progresso linha a linha', async () => {
  const git = await locateGit()
  const base = await mkdtemp(path.join(os.tmpdir(), 'gittrama-progresso-'))
  try {
    const { repo, run } = await fixture(git, base)
    const lines: string[] = []
    await executeAction(git, await inspectRepository(git, repo), { type: 'push', remote: 'origin' }, undefined, { progress: line => lines.push(line) })
    assert.ok(lines.some(line => /objects|Writing|Counting|->/i.test(line)), 'sem progresso: ' + lines.join(' | '))
    assert.equal((await run(repo, 'rev-parse', '--abbrev-ref', '@{upstream}')).trim(), 'origin/main')

    const clone = path.join(base, 'clone')
    await run(base, 'clone', '-q', 'file:///' + path.join(base, 'servidor.git').replace(/\\/g, '/'), clone)
    await run(repo, 'commit', '--allow-empty', '-qm', 'Novo')
    await executeAction(git, await inspectRepository(git, repo), { type: 'push', remote: 'origin' })
    const fetched: string[] = []
    await executeAction(git, await inspectRepository(git, clone), { type: 'fetch', remote: 'origin' }, undefined, { progress: line => fetched.push(line) })
    assert.ok(fetched.length > 0, 'fetch sem progresso')
    assert.equal((await run(clone, 'log', '-1', '--format=%s', 'origin/main')).trim(), 'Novo')
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('cancelar encerra o Git e os processos filhos', async () => {
  const git = await locateGit()
  const base = await mkdtemp(path.join(os.tmpdir(), 'gittrama-cancelar-'))
  try {
    const { repo, run } = await fixture(git, base)
    const pidFile = path.join(base, 'ssh.pid').replace(/\\/g, '/')
    const sleeper = path.join(base, 'ssh-lento.cjs')
    await writeFile(sleeper, `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 120000)\n`)
    await run(repo, 'config', '--local', 'core.sshCommand', `"${process.execPath.replace(/\\/g, '/')}" "${sleeper.replace(/\\/g, '/')}"`)
    await run(repo, 'remote', 'add', 'lento', 'ssh://example.invalid/projeto.git')

    const controller = new AbortController()
    const started = Date.now()
    const pending = executeAction(git, await inspectRepository(git, repo), { type: 'fetch', remote: 'lento' }, undefined, { signal: controller.signal })
    let pid = 0
    while (!pid && Date.now() - started < 15000) {
      pid = Number(await readFile(pidFile, 'utf8').catch(() => '0'))
      if (!pid) await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(pid > 0, 'o comando ssh simulado não iniciou')
    controller.abort()
    await assert.rejects(pending, /cancelada/)
    assert.ok(Date.now() - started < 20000)
    await new Promise(resolve => setTimeout(resolve, 500))
    assert.throws(() => process.kill(pid, 0), 'o processo filho continuou rodando')

    await assert.rejects(runGitStreaming(git, repo, ['fetch', 'lento'], { signal: AbortSignal.abort() }), /cancelada/)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 5 })
  }
})
