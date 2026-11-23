// Smoke test da janela nativa. Uso:
//   node_modules\electron\dist\electron.exe test\desktop-smoke.cjs --repo=C:\caminho\repo-demo
// O repositório deve ter ao menos 2 commits e o arquivo não rastreado pendente.txt.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')

const repoArg = process.argv.find(arg => arg.startsWith('--repo='))
if (!repoArg) { console.error('Informe --repo=<caminho>'); process.exit(2) }
const repo = repoArg.slice('--repo='.length)

require(path.join(__dirname, '..', 'dist', 'main.cjs'))

async function waitFor(label, check, timeout = 25000) {
  const end = Date.now() + timeout
  do {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      if (!/context|frame/i.test(error.message)) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  } while (Date.now() < end)
  throw new Error('Tempo esgotado: ' + label)
}

app.whenReady().then(async () => {
  const win = await waitFor('janela', () => BrowserWindow.getAllWindows()[0])
  const contents = win.webContents
  const read = code => contents.executeJavaScript(code)
  const tab = name => read(`[...document.querySelectorAll(".workspace-tabs button")].find(b => b.textContent.includes(${JSON.stringify(name)})).click()`)
  const button = (scope, text) => read(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return 'none'; b.click(); return 'ok' })()`)
  const confirm = () => read('document.querySelector(".prompt button.primary").click()')

  await waitFor('grafo', () => read('document.querySelectorAll(".graph-row").length >= 2'))
  assert.equal(contents.getURL(), 'gittrama://app/index.html')
  assert.equal(contents.getLastWebPreferences().sandbox, true)
  assert.equal(await read('typeof process'), 'undefined')

  await read('document.querySelector(".graph-row").click()')
  await waitFor('diff do commit com mensagem', () => read('document.querySelector(".diff-pane pre")?.innerText.includes("Autor:")'))
  for (const label of ['Reverter', 'Tag', 'Reset soft', 'Reset mixed', 'Reset hard']) {
    assert.ok(await read(`[...document.querySelectorAll("button")].some(b => b.textContent.trim() === ${JSON.stringify(label)})`), 'botão ausente: ' + label)
  }
  await fs.writeFile(path.join(__dirname, '..', '..', '..', 'work', 'gittrama-0.3-historico.png'), (await contents.capturePage()).toPNG())

  await tab('Alterações')
  await waitFor('arquivo pendente', () => read('document.querySelector("tbody")?.innerText.includes("pendente.txt")'))

  // Atualização automática: arquivo criado fora do app aparece sem clicar em Atualizar.
  await fs.writeFile(path.join(repo, 'externo.txt'), 'criado fora do app\n')
  await waitFor('watcher detectou arquivo externo', () => read('document.querySelector("tbody")?.innerText.includes("externo.txt")'), 15000)

  // Descartar arquivo não rastreado com confirmação.
  await read(`[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("externo.txt")).querySelector(".danger-text").click()`)
  await waitFor('diálogo de descarte', () => read('!!document.querySelector(".prompt")'))
  await confirm()
  await waitFor('arquivo descartado', () => read('!document.querySelector("tbody")?.innerText.includes("externo.txt")'))
  await assert.rejects(fs.access(path.join(repo, 'externo.txt')))

  // Incluir tudo e commit multilinha.
  assert.notEqual(await button('.commit-footer button', 'Incluir tudo'), 'none')
  await waitFor('stage total', () => read('document.querySelector("tbody")?.innerText.includes("Adicionado")'))
  await button('.commit-footer button', 'Criar commit')
  await waitFor('diálogo de commit', () => read('!!document.querySelector(".prompt textarea")'))
  assert.ok(await read('!!document.querySelector(".prompt .check-option")'), 'opção amend ausente')
  await fs.writeFile(path.join(__dirname, '..', '..', '..', 'work', 'gittrama-0.3-commit.png'), (await contents.capturePage()).toPNG())
  await read(`(() => { const t = document.querySelector(".prompt textarea"); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; set.call(t, "Commit do smoke\\n\\nCorpo"); t.dispatchEvent(new Event("input", { bubbles: true })) })()`)
  await confirm()
  await waitFor('pasta limpa após commit', () => read('document.querySelector(".no-changes")?.innerText.includes("limpa")'))

  // Stage por trechos: dois trechos distantes, inclui só o primeiro pela interface.
  const { execFileSync } = require('node:child_process')
  const lines = edit => Array.from({ length: 30 }, (_, i) => edit(i + 1)).join('\n') + '\n'
  await fs.writeFile(path.join(repo, 'texto.txt'), lines(i => 'linha ' + i))
  execFileSync('git', ['-C', repo, 'add', 'texto.txt'])
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'Texto base'])
  await fs.writeFile(path.join(repo, 'texto.txt'), lines(i => i === 2 || i === 25 ? 'linha ' + i + ' NOVA' : 'linha ' + i))
  await waitFor('texto.txt na lista', () => read('document.querySelector("tbody")?.innerText.includes("texto.txt")'), 15000)
  await read(`[...document.querySelectorAll("tbody .file-name")].find(b => b.textContent === "texto.txt").click()`)
  await waitFor('dois trechos', () => read('document.querySelectorAll(".hunk").length === 2'))
  await fs.writeFile(path.join(__dirname, '..', '..', '..', 'work', 'gittrama-0.4-trechos.png'), (await contents.capturePage()).toPNG())
  assert.notEqual(await button('.hunk-bar button', 'Incluir trecho'), 'none')
  await waitFor('um trecho restante', () => read('document.querySelectorAll(".hunk").length === 1'))
  const cached = execFileSync('git', ['-C', repo, 'diff', '--cached'], { encoding: 'utf8' })
  assert.match(cached, /\+linha 2 NOVA/)
  assert.doesNotMatch(cached, /linha 25 NOVA/)

  // Stage por linha: no trecho restante, escolhe só a linha adicionada.
  await read(`[...document.querySelectorAll(".hunk .pickable")].find(s => s.textContent === "+linha 25 NOVA").click()`)
  await waitFor('linha marcada', () => read('document.querySelectorAll(".hunk .pickable.picked").length === 1'))
  await fs.writeFile(path.join(__dirname, '..', '..', '..', 'work', 'gittrama-0.5-linhas.png'), (await contents.capturePage()).toPNG())
  assert.notEqual(await button('.hunk-bar button', 'Incluir 1 linha'), 'none')
  await waitFor('linha no stage', () => /\+linha 25 NOVA/.test(execFileSync('git', ['-C', repo, 'diff', '--cached'], { encoding: 'utf8' })))
  assert.doesNotMatch(execFileSync('git', ['-C', repo, 'diff', '--cached'], { encoding: 'utf8' }), /^-linha 25$/m)

  // Progresso e cancelamento: remoto ssh simulado que nunca responde.
  const sleeper = path.join(repo, '..', 'ssh-lento.cjs')
  await fs.writeFile(sleeper, 'setTimeout(() => {}, 120000)\n')
  execFileSync('git', ['-C', repo, 'config', 'core.sshCommand', `"${process.execPath.replace(/\\/g, '/')}" "${sleeper.replace(/\\/g, '/')}"`])
  execFileSync('git', ['-C', repo, 'remote', 'add', 'lento', 'ssh://example.invalid/projeto.git'])
  await tab('Remotos')
  await waitFor('remoto lento', () => read('document.querySelector(".repo-center")?.innerText.includes("lento")'))
  await read(`[...document.querySelectorAll(".data-row")].find(r => r.innerText.includes("lento")).querySelector("button").click()`)
  await waitFor('painel de progresso', () => read('!!document.querySelector(".progress-panel")'))
  await fs.writeFile(path.join(__dirname, '..', '..', '..', 'work', 'gittrama-0.5-progresso.png'), (await contents.capturePage()).toPNG())
  const started = Date.now()
  await button('.progress-panel button', 'Cancelar')
  await waitFor('progresso encerrado', () => read('!document.querySelector(".progress-panel")'), 15000)
  await waitFor('mensagem de cancelamento', () => read('document.querySelector(".alert")?.innerText.includes("cancelada")'))
  assert.ok(Date.now() - started < 15000)

  console.log('Janela nativa: sandbox, diff com mensagem, ações de commit, watcher, descarte, incluir tudo, commit multilinha stage por trechos e por linha, progresso e cancelamento verificados.')
  app.exit(0)
}).catch(error => {
  console.error(error.stack || error.message)
  app.exit(1)
})
