import { execFile } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { FuseV1Options, FuseVersion, flipFuses, getCurrentFuseWire } from '@electron/fuses'

const run = promisify(execFile)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const runtime = path.join(root, 'node_modules', 'electron', 'dist')
const { name, productName, version, main } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const output = path.resolve(process.argv[2] ?? path.join(root, '..', 'GitTrama-Windows-x64-' + version + '.zip'))
const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
const staging = await mkdtemp(path.join(os.tmpdir(), 'gittrama-package-'))
const directory = path.join(staging, 'GitTrama')
const archive = path.join(staging, 'distribution.zip')
try {
  await access(path.join(runtime, 'electron.exe'))
  await access(path.join(root, main))
  await cp(runtime, directory, { recursive: true })
  await rename(path.join(directory, 'electron.exe'), path.join(directory, 'GitTrama.exe'))
  // Endurecimento do executável: sem modo Node (ELECTRON_RUN_AS_NODE), sem NODE_OPTIONS e sem --inspect,
  // para que o GitTrama.exe não sirva para rodar scripts arbitrários nem receba um depurador por fora.
  const exe = path.join(directory, 'GitTrama.exe')
  const fuses = {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  }
  await flipFuses(exe, { version: FuseVersion.V1, ...fuses })
  const wire = await getCurrentFuseWire(exe)
  for (const [fuse, enabled] of Object.entries(fuses)) {
    if ((wire[fuse] === 49) !== enabled) throw new Error('Fusível do Electron não aplicado: ' + FuseV1Options[fuse])
  }
  // O app padrão do Electron não é usado pelo GitTrama.
  await rm(path.join(directory, 'resources', 'default_app.asar'), { force: true })
  const payload = path.join(directory, 'resources', 'app')
  await mkdir(payload, { recursive: true })
  await cp(path.join(root, 'dist'), path.join(payload, 'dist'), { recursive: true })
  await writeFile(path.join(payload, 'package.json'), JSON.stringify({ name, productName, version, main }, null, 2))
  await writeFile(path.join(directory, 'LEIA-ME.txt'),
    'GitTrama - Cliente Git visual para Windows\r\n\r\nExtraia todo o ZIP e abra GitTrama.exe.\r\nUse o Git para Windows instalado na sua conta.\r\n')
  await run(tar, ['-a', '-cf', archive, '-C', staging, 'GitTrama'])
  const { stdout } = await run(tar, ['-tf', archive])
  const entries = new Set(stdout.trim().split(/\r?\n/))
  for (const name of ['GitTrama.exe', 'icudtl.dat', 'resources/app/package.json', ...['index.html', 'main.cjs', 'preload.cjs', 'renderer.js', 'renderer.css'].map(name => 'resources/app/dist/' + name)]) {
    if (!entries.has('GitTrama/' + name)) throw new Error('Arquivo ausente do ZIP: ' + name)
  }
  await mkdir(path.dirname(output), { recursive: true })
  await cp(archive, output, { force: true })
  console.log(output + ' (' + (await stat(output)).size + ' bytes)')
} finally {
  await rm(staging, { recursive: true, force: true })
}
