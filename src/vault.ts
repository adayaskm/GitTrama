import { app, safeStorage } from 'electron'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Provider } from './contracts.ts'
import { GitError } from './git.ts'

function location() { return path.join(app.getPath('userData'), 'providers.json') }
async function stored(): Promise<Partial<Record<Provider, string>>> {
  try { return JSON.parse(await readFile(location(), 'utf8')) ?? {} }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new GitError('Não foi possível ler as conexões salvas.')
  }
}
export async function connected(provider: Provider) {
  return typeof (await stored())[provider] === 'string'
}

export async function getToken(provider: Provider): Promise<string | null> {
  const value = (await stored())[provider]
  if (!value) return null
  try { return (await safeStorage.decryptStringAsync(Buffer.from(value, 'base64'))).result }
  catch { throw new GitError('Não foi possível acessar o token no cofre do sistema. Reconecte o provedor.') }
}

export async function saveToken(provider: Provider, token: string | null) {
  const file = location()
  const contents = await stored()
  if (token === null) delete contents[provider]
  else {
    if (!await safeStorage.isAsyncEncryptionAvailable()
      || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      throw new GitError('O cofre seguro do sistema está indisponível.')
    }
    try { contents[provider] = (await safeStorage.encryptStringAsync(token)).toString('base64') }
    catch { throw new GitError('Não foi possível proteger o token no cofre do sistema.') }
  }
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify(contents), { mode: 0o600 })
    await rename(temporary, file)
  } finally { await rm(temporary, { force: true }).catch(() => {}) }
}
