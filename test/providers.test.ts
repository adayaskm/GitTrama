import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReview, listReviews, providerProject, providerRequest, reviewAddress } from '../src/providers.ts'

test('reconhece apenas os provedores documentados e bloqueia outros destinos', async () => {
  assert.deepEqual(providerProject('git@github.com:octo/projeto.git'), { provider: 'github', path: ['octo', 'projeto'] })
  assert.deepEqual(providerProject('https://gitlab.com/grupo/sub/projeto.git'), { provider: 'gitlab', path: ['grupo', 'sub', 'projeto'] })
  assert.equal(providerProject('https://github.com.example.net/octo/projeto.git'), null)
  assert.equal(providerProject('E:/repos/local.git'), null)
  await assert.rejects(providerRequest('github', 'https://example.net/user', 'token-sintetico'), /Endereço/)
})

test('lista e publica revisões com payloads próprios de GitHub e GitLab', async () => {
  const gh = providerProject('https://github.com/octo/projeto.git')!
  const gl = providerProject('https://gitlab.com/grupo/sub/projeto.git')!
  const draft = { title: 'Revisão exemplo', body: 'Descrição', head: 'tema', base: 'main' }
  const githubFetch: typeof fetch = async (url, options) => {
    assert.equal(String(url), 'https://api.github.com/repos/octo/projeto/pulls?per_page=25&state=open&page=2')
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer token-sintetico')
    assert.equal(options?.redirect, 'error')
    return Response.json([{ number: 2, title: 'Exemplo', user: { login: 'dev' }, head: { ref: 'tema' }, base: { ref: 'main' } }], {
      headers: { link: '<https://api.github.com/example>; rel="next"' },
    })
  }
  const list = await listReviews(gh, 'token-sintetico', 2, githubFetch)
  assert.equal(list.items[0].number, 2)
  assert.equal(list.more, true)
  assert.equal(reviewAddress(gh, 2), 'https://github.com/octo/projeto/pull/2')
  const gitlabFetch: typeof fetch = async (url, options) => {
    assert.equal(String(url), 'https://gitlab.com/api/v4/projects/grupo%2Fsub%2Fprojeto/merge_requests')
    assert.equal(options?.method, 'POST')
    assert.deepEqual(JSON.parse(String(options?.body)), {
      title: draft.title, description: draft.body, source_branch: draft.head, target_branch: draft.base,
    })
    return Response.json({ iid: 4, title: draft.title, source_branch: draft.head, target_branch: draft.base })
  }
  const created = await createReview(gl, 'token-sintetico', draft, gitlabFetch)
  assert.equal(created.number, 4)
  assert.equal(reviewAddress(gl, 4), 'https://gitlab.com/grupo/sub/projeto/-/merge_requests/4')
  await assert.rejects(listReviews(gh, null, 1, async () => new Response(null, { status: 429 })), /Limite/)
})
