// Mede o GitTrama num repositório sintético grande.
// Uso: node scripts/bench-history.ts [pasta] [commits]
// A pasta é criada se não existir; padrão: 100000 commits com branches e merges a cada 40 commits.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { readHistory, readOverview } from '../src/features.ts'
import { inspectRepository, locateGit, runGit } from '../src/git.ts'
import { placeCommits } from '../src/layout.ts'
import { fileLog, searchCommits } from '../src/tools.ts'

const directory = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'gittrama-bench-100k'))
const total = Number(process.argv[3] ?? 100000)

// Gera o histórico com git fast-import: uma linha principal e, a cada 40 commits, um ramo de 3 commits integrado por merge.
function stream(count: number) {
  const parts: string[] = []
  let mark = 0
  let main = 0
  const when = 1700000000
  const commit = (ref: string, message: string, parents: number[], file: string, content: string) => {
    mark++
    const data = Buffer.byteLength(message)
    parts.push(`commit ${ref}\nmark :${mark}\nauthor Pessoa ${mark % 7} <p${mark % 7}@exemplo.test> ${when + mark * 60} +0000\ncommitter Pessoa ${mark % 7} <p${mark % 7}@exemplo.test> ${when + mark * 60} +0000\ndata ${data}\n${message}\n`)
    if (parents[0]) parts.push(`from :${parents[0]}\n`)
    for (const parent of parents.slice(1)) parts.push(`merge :${parent}\n`)
    parts.push(`M 100644 inline ${file}\ndata ${Buffer.byteLength(content)}\n${content}\n`)
    return mark
  }
  while (mark < count) {
    main = commit('refs/heads/main', 'Commit principal ' + (mark + 1), main ? [main] : [], 'arquivo-' + (mark % 50) + '.txt', 'linha ' + mark + '\n')
    if (mark % 40 === 0 && mark + 4 < count) {
      let side = main
      for (let step = 0; step < 3; step++) side = commit('refs/heads/tema', 'Tema ' + mark + ' passo ' + step, [side], 'tema.txt', 'tema ' + mark + ' ' + step + '\n')
      main = commit('refs/heads/main', 'Merge do tema ' + mark, [main, side], 'merge.txt', 'merge ' + mark + '\n')
    }
  }
  return parts.join('')
}

async function timed<T>(label: string, run: () => Promise<T> | T, describe: (value: T) => string = () => '') {
  const start = performance.now()
  const value = await run()
  const elapsed = performance.now() - start
  console.log(label.padEnd(44) + elapsed.toFixed(0).padStart(7) + ' ms  ' + describe(value))
  return value
}

const git = await locateGit()
if (!existsSync(path.join(directory, '.git'))) {
  await mkdir(directory, { recursive: true })
  await runGit(git, directory, ['init', '-q', '-b', 'main'])
  await timed('Gerar ' + total + ' commits (fast-import)', () => new Promise<void>((resolve, reject) => {
    const child = spawn(git, ['-C', directory, 'fast-import', '--quiet'], { stdio: ['pipe', 'inherit', 'inherit'] })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolve() : reject(new Error('fast-import terminou com código ' + code)))
    child.stdin.end(stream(total))
  }))
  await runGit(git, directory, ['checkout', '-q', '-f', 'main'], false, undefined, 120000)
}

const repo = await timed('Abrir (inspectRepository)', () => inspectRepository(git, directory))
const overview = await timed('Referências (readOverview)', () => readOverview(git, repo), value => value.refs.length + ' refs')
const tips = [...new Set([repo.head!, ...overview.refs.map(ref => ref.oid)])]
const count = Number((await runGit(git, directory, ['rev-list', '--count', '--all'])).trim())
console.log('Commits no repositório: ' + count)
await timed('Primeira página do histórico', () => readHistory(git, repo, 0, tips), value => value.commits.length + ' commits')
await timed('Página no meio (offset ' + Math.floor(count / 2) + ')', () => readHistory(git, repo, Math.floor(count / 2), tips))
await timed('Última página (offset ' + (count - 100) + ')', () => readHistory(git, repo, count - 100, tips), value => value.commits.length + ' commits')
const all = await timed('Ler o histórico inteiro de uma vez', async () => {
  const commits = []
  for (let offset = 0, more = true; more; offset += 5000) {
    const value = await runGit(git, directory, ['log', '--topo-order', '-z', '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%s', '--skip=' + offset, '--max-count=5000', ...tips], false, undefined, 120000)
    const page = value.split('\0')
    for (let index = 0; index + 5 < page.length; index += 6) commits.push({ oid: page[index].replace(/^\n/, ''), parents: page[index + 1] ? page[index + 1].split(' ') : [], author: page[index + 2], email: page[index + 3], date: page[index + 4], subject: page[index + 5] })
    more = page.length > 6 * 4999
  }
  return commits
}, value => value.length + ' commits')
await timed('Layout do grafo (placeCommits, tudo)', () => placeCommits(all), value => 'faixas: ' + (Math.max(...value.map(row => row.lane)) + 1))
await timed('Busca por mensagem', () => searchCommits(git, repo, 'Merge do tema 9', 'message'), value => value.length + ' resultados (máx. 300)')
await timed('Busca por autor', () => searchCommits(git, repo, 'Pessoa 3', 'author'), value => value.length + ' resultados (máx. 300)')
await timed('Histórico de um arquivo (--follow)', () => fileLog(git, repo, 'arquivo-7.txt'), value => value.length + ' commits (máx. 500)')
