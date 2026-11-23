import type { Provider, Review, ReviewDraft } from './contracts.ts'
import { GitError } from './git.ts'

export type Project = { provider: Provider; path: string[] }

export function providerProject(remote: string): Project | null {
  const scp = /^(?:[^@/:]+@)?(github\.com|gitlab\.com):(.+)$/i.exec(remote)
  let url: URL
  try { url = new URL(scp ? 'ssh://' + scp[1] + '/' + scp[2] : remote) }
  catch { return null }
  const provider = url.hostname === 'github.com' ? 'github' : url.hostname === 'gitlab.com' ? 'gitlab' : null
  if (!provider || url.port || url.search || url.hash || !['https:', 'ssh:'].includes(url.protocol)) return null
  const projectPath = url.pathname.replace(/\/$/, '').replace(/\.git$/, '').slice(1).split('/')
  if (projectPath.length < 2 || (provider === 'github' && projectPath.length !== 2)
    || !projectPath.every(part => /^[a-z0-9_.-]+$/i.test(part) && part !== '.' && part !== '..')) return null
  return { provider, path: projectPath }
}

export function reviewAddress(project: Project, number: unknown): string {
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) throw new GitError('Número de revisão inválido.')
  return 'https://' + (project.provider === 'github' ? 'github.com/' : 'gitlab.com/') + project.path.map(encodeURIComponent).join('/')
    + (project.provider === 'github' ? '/pull/' : '/-/merge_requests/') + number
}

function endpoint(project: Project) {
  return project.provider === 'github'
    ? 'https://api.github.com/repos/' + project.path.map(encodeURIComponent).join('/') + '/pulls'
    : 'https://gitlab.com/api/v4/projects/' + encodeURIComponent(project.path.join('/')) + '/merge_requests'
}

export async function providerRequest(provider: Provider, url: string, token: string | null, draft?: object, request = fetch) {
  const origin = provider === 'github' ? 'https://api.github.com' : 'https://gitlab.com'
  if (new URL(url).origin !== origin) throw new GitError('Endereço de integração inválido.')
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (provider === 'github') {
    headers.Accept = 'application/vnd.github+json'
    headers['X-GitHub-Api-Version'] = '2022-11-28'
  }
  if (token) headers.Authorization = 'Bearer ' + token
  if (draft) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await request(url, {
      headers, method: draft ? 'POST' : 'GET', body: draft ? JSON.stringify(draft) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(15000),
    })
  } catch { throw new GitError('O provedor não respondeu. Verifique a conexão e tente novamente.') }
  if (response.status === 401) throw new GitError('Token inválido ou expirado.')
  if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0' && !response.ok) {
    throw new GitError('Limite de consultas do provedor atingido.')
  }
  if (response.status === 403 || response.status === 404) throw new GitError('Repositório indisponível para a conta conectada.')
  if (response.status === 409 || response.status === 422) throw new GitError('O provedor recusou a revisão. Verifique se as branches estão publicadas e se já existe uma revisão aberta.')
  if (!response.ok) throw new GitError('O provedor retornou HTTP ' + response.status + '.')
  return response
}

function review(provider: Provider, value: unknown): Review {
  if (!value || typeof value !== 'object') throw new GitError('Resposta inválida do provedor.')
  const item = value as Record<string, unknown>
  const get = (object: unknown, key: string): string => {
    if (!object || typeof object !== 'object') return ''
    const result = (object as Record<string, unknown>)[key]
    return typeof result === 'string' ? result : ''
  }
  const number = provider === 'github' ? item.number : item.iid
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) throw new GitError('O provedor devolveu um número de revisão inválido.')
  const head = provider === 'github' ? get(item.head, 'ref') : get(item, 'source_branch')
  const base = provider === 'github' ? get(item.base, 'ref') : get(item, 'target_branch')
  const sha = provider === 'github' ? get(item.head, 'sha') : get(item, 'sha')
  const baseSha = provider === 'github' ? get(item.base, 'sha') : get(item.diff_refs, 'base_sha')
  const hash = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
  return {
    number, title: get(item, 'title'), author: provider === 'github' ? get(item.user, 'login') : get(item.author, 'username'),
    base, head, oid: hash.test(sha) ? sha : null, baseOid: hash.test(baseSha) ? baseSha : null,
  }
}

export async function listReviews(project: Project, token: string | null, page: number, request = fetch) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw new GitError('Página de revisões inválida.')
  const response = await providerRequest(
    project.provider, endpoint(project) + '?per_page=25&state=' + (project.provider === 'github' ? 'open' : 'opened') + '&page=' + page,
    token, undefined, request,
  )
  const items: unknown = await response.json()
  if (!Array.isArray(items)) throw new GitError('Resposta inválida do provedor.')
  return { items: items.map(item => review(project.provider, item)), more: response.headers.get('link')?.includes('rel="next"') || !!response.headers.get('x-next-page') }
}

export async function createReview(project: Project, token: string, draft: ReviewDraft, request = fetch) {
  if (!draft || [draft.title, draft.body, draft.head, draft.base].some(value => typeof value !== 'string' || value.includes('\0'))
    || !draft.title.trim() || draft.title.length > 255 || draft.body.length > 20000
    || !draft.head || !draft.base || draft.head === draft.base || draft.head.includes(':') || draft.base.includes(':')) {
    throw new GitError('Informe título e duas branches diferentes do mesmo remoto.')
  }
  const body = project.provider === 'github'
    ? { title: draft.title.trim(), body: draft.body, head: draft.head, base: draft.base }
    : { title: draft.title.trim(), description: draft.body, source_branch: draft.head, target_branch: draft.base }
  const response = await providerRequest(project.provider, endpoint(project), token, body, request)
  return review(project.provider, await response.json())
}
