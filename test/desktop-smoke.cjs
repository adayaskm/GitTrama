// Smoke test da janela nativa. Uso:
//   set GITTRAMA_TEST_PICKS=<pasta-init>;<pasta-pai-do-clone>
//   node_modules\electron\dist\electron.exe test\desktop-smoke.cjs --repo=C:\caminho\repo-demo [--shots=C:\pasta]
// O repositório deve ter ao menos 2 commits, a branch main e o arquivo não rastreado pendente.txt.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const { execFileSync } = require('node:child_process')

const argument = name => process.argv.find(arg => arg.startsWith('--' + name + '='))?.slice(name.length + 3)
const repo = argument('repo')
if (!repo) { console.error('Informe --repo=<caminho>'); process.exit(2) }
const shots = argument('shots') ?? path.join(__dirname, '..', '..', '..', 'work')
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' })

require(path.join(__dirname, '..', 'dist', 'main.cjs'))

async function waitFor(label, check, timeout = 25000) {
  const end = Date.now() + timeout
  let last
  do {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      last = error
      if (!/context|frame/i.test(error.message)) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  } while (Date.now() < end)
  throw new Error('Tempo esgotado: ' + label + (last ? ' (' + last.message + ')' : ''))
}

app.whenReady().then(async () => {
  const win = await waitFor('janela', () => BrowserWindow.getAllWindows()[0])
  win.setSize(1500, 940)
  const contents = win.webContents
  const read = code => contents.executeJavaScript(code)
  const shot = async name => { await new Promise(resolve => setTimeout(resolve, 400)); await fs.writeFile(path.join(shots, 'gittrama-' + name + '.png'), (await contents.capturePage()).toPNG()) }
  const click = (selector, text) => read(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find(b => ${text === undefined ? 'true' : `b.textContent.trim().includes(${JSON.stringify(text)})`}); if (!b || b.disabled) return 'none'; b.click(); return 'ok' })()`)
  const must = async (selector, text) => assert.equal(await click(selector, text), 'ok', 'não encontrei ' + selector + ' ' + (text ?? ''))
  const view = name => must('.view-tabs button', name)
  const fill = (selector, value) => read(`(() => { const t = document.querySelector(${JSON.stringify(selector)}); const proto = t instanceof HTMLTextAreaElement ? HTMLTextAreaElement : t instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(t, ${JSON.stringify(value)}); t.dispatchEvent(new Event(t instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); return true })()`)
  const key = (keyName, modifiers = {}, target = 'window') => read(`${target}.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(keyName)}, bubbles: true, ...${JSON.stringify(modifiers)} }))`)
  const confirm = () => must('.prompt .dialog-actions button.primary, .prompt .dialog-actions button.danger')
  const idle = () => waitFor('Git ocioso', () => read('document.querySelector(".workspace")?.getAttribute("aria-busy") === "false"'))
  const subjects = () => git('log', '--format=%s').trim().split('\n')

  await waitFor('grafo', () => read('document.querySelectorAll(".graph-row").length >= 2'))
  assert.equal(contents.getURL(), 'gittrama://app/index.html')
  assert.equal(contents.getLastWebPreferences().sandbox, true)
  assert.equal(await read('typeof process'), 'undefined')
  assert.ok(await read('!!document.querySelector(".graph-row .avatar")'), 'avatar ausente no grafo')

  // Tema claro e escuro.
  if (await read('document.documentElement.dataset.theme === "dark"')) await must('.rail-button', 'Tema claro')
  await must('.rail-button', 'Tema escuro')
  await waitFor('tema escuro', () => read('document.documentElement.dataset.theme === "dark"'))
  await read('document.querySelector(".graph-row").click()')
  await waitFor('diff do commit', () => read('!!document.querySelector(".detail-panel .commit-card") && !!document.querySelector(".detail-panel .diff-file, .detail-panel .diff-empty")'))
  for (const label of ['Cherry-pick', 'Reverter', 'Tag', 'Reset…', 'Rebase interativo daqui']) {
    assert.ok(await read(`[...document.querySelectorAll(".commit-buttons button")].some(b => b.textContent.trim() === ${JSON.stringify(label)})`), 'botão ausente: ' + label)
  }
  await shot('historico-escuro')
  await must('.detail-panel .segmented button', 'Lado a lado')
  await waitFor('diff lado a lado', () => read('!!document.querySelector(".diff-split")'))
  await shot('lado-a-lado-escuro')
  await must('.detail-panel .segmented button', 'Unificado')
  await must('.rail-button', 'Tema claro')
  await waitFor('tema claro', () => read('document.documentElement.dataset.theme === "light"'))

  // Busca de commits.
  const firstSubject = subjects().at(-1)
  await fill('.search-bar input', firstSubject)
  await must('.search-bar button', 'Buscar')
  await waitFor('resultado da busca', () => read(`document.querySelectorAll(".graph-row").length === 1 && document.querySelector(".graph-row").innerText.includes(${JSON.stringify(firstSubject)})`))
  await must('.search-bar button', 'Limpar')
  await waitFor('histórico restaurado', () => read('document.querySelectorAll(".graph-row").length >= 2'))

  // Alterações: watcher, descarte e desfazer o descarte.
  await view('Alterações')
  await waitFor('arquivo pendente', () => read('document.querySelector(".changes-lists")?.innerText.includes("pendente.txt")'))
  await fs.writeFile(path.join(repo, 'externo.txt'), 'criado fora do app\n')
  await waitFor('watcher detectou arquivo externo', () => read('document.querySelector(".changes-lists")?.innerText.includes("externo.txt")'), 15000)
  await read(`[...document.querySelectorAll(".file-row")].find(r => r.innerText.includes("externo.txt")).querySelector(".danger-text").click()`)
  await waitFor('diálogo de descarte', () => read('!!document.querySelector(".prompt")'))
  await confirm()
  await waitFor('arquivo descartado', () => read('!document.querySelector(".changes-lists")?.innerText.includes("externo.txt")'))
  await assert.rejects(fs.access(path.join(repo, 'externo.txt')))
  await idle()
  await must('.tool', 'Desfazer')
  await waitFor('descarte desfeito', () => read('document.querySelector(".changes-lists")?.innerText.includes("externo.txt")'))
  assert.equal(await fs.readFile(path.join(repo, 'externo.txt'), 'utf8'), 'criado fora do app\n')

  // Incluir tudo e commit pela caixa inline; depois desfaz e refaz o commit.
  await must('.file-section button', 'Incluir tudo')
  await waitFor('stage total', () => read('[...document.querySelectorAll(".file-section")].at(-1)?.innerText.includes("pendente.txt")'))
  await fill('.commit-box textarea', 'Commit do smoke\n\nCorpo')
  await shot('alteracoes')
  await must('.commit-box button.primary')
  await waitFor('commit criado', () => subjects()[0] === 'Commit do smoke')
  await idle()
  await must('.tool', 'Desfazer')
  await waitFor('commit desfeito', () => subjects()[0] !== 'Commit do smoke')
  await idle()
  await must('.tool', 'Refazer')
  await waitFor('commit refeito', () => subjects()[0] === 'Commit do smoke')
  await idle()

  // Stage por trechos e por linha.
  const lines = edit => Array.from({ length: 30 }, (_, i) => edit(i + 1)).join('\n') + '\n'
  await fs.writeFile(path.join(repo, 'texto.txt'), lines(i => 'linha ' + i))
  git('add', 'texto.txt')
  git('commit', '-qm', 'Texto base')
  await fs.writeFile(path.join(repo, 'texto.txt'), lines(i => i === 2 || i === 25 ? 'linha ' + i + ' NOVA' : 'linha ' + i))
  await waitFor('texto.txt na lista', () => read('document.querySelector(".changes-lists")?.innerText.includes("texto.txt")'), 15000)
  await read(`[...document.querySelectorAll(".file-row")].find(r => r.innerText.includes("texto.txt")).querySelector(".file-open").click()`)
  await waitFor('dois trechos', () => read('document.querySelectorAll(".diff-hunk").length === 2'))
  await shot('trechos')
  await must('.hunk-actions button', 'Incluir trecho')
  await waitFor('um trecho restante', () => read('document.querySelectorAll(".diff-hunk").length === 1'))
  assert.match(git('diff', '--cached'), /\+linha 2 NOVA/)
  assert.doesNotMatch(git('diff', '--cached'), /linha 25 NOVA/)
  await read(`[...document.querySelectorAll(".diff-row.pickable.add")].find(s => s.innerText.includes("linha 25 NOVA")).click()`)
  await waitFor('linha marcada', () => read('document.querySelectorAll(".diff-row.picked").length === 1'))
  await must('.hunk-actions button', 'Incluir 1 linha')
  await waitFor('linha no stage', () => /\+linha 25 NOVA/.test(git('diff', '--cached')))
  assert.doesNotMatch(git('diff', '--cached'), /^-linha 25$/m)
  await idle()
  git('add', '-A')
  git('commit', '-qm', 'Trechos')

  // Rebase interativo: junta os dois últimos commits e depois desfaz.
  await fs.writeFile(path.join(repo, 'a.txt'), 'a\n'); git('add', 'a.txt'); git('commit', '-qm', 'Commit A')
  await fs.writeFile(path.join(repo, 'b.txt'), 'b\n'); git('add', 'b.txt'); git('commit', '-qm', 'Commit B')
  const base = git('rev-parse', 'HEAD~2').trim()
  await view('Histórico')
  await waitFor('Commit B no grafo', () => read('document.querySelector(".graph-row")?.innerText.includes("Commit B")'), 15000)
  await read(`document.querySelector('.graph-row[data-commit="${base}"]').click()`)
  await must('.commit-buttons button', 'Rebase interativo daqui')
  await waitFor('lista do rebase', () => read('document.querySelectorAll(".rebase-row").length === 2'))
  await fill('.rebase-row select', 'squash')
  await waitFor('campo da mensagem', () => read('!!document.querySelector(".rebase-row textarea")'))
  await fill('.rebase-row textarea', 'A e B juntos')
  await shot('rebase')
  await must('.rebase-dialog .dialog-actions button.primary', 'Iniciar rebase')
  await waitFor('rebase concluído', () => subjects()[0] === 'A e B juntos' && subjects()[1] === 'Trechos')
  await idle()
  await must('.tool', 'Desfazer')
  await waitFor('rebase desfeito', () => subjects()[0] === 'Commit B')
  await idle()

  // Arrastar branch para fazer merge, com conflito resolvido no editor de 3 vias.
  git('checkout', '-qb', 'tema')
  await fs.writeFile(path.join(repo, 'a.txt'), 'a do tema\n'); git('commit', '-qam', 'Tema muda A')
  git('checkout', '-q', 'main')
  await fs.writeFile(path.join(repo, 'a.txt'), 'a da main\n'); git('commit', '-qam', 'Main muda A')
  await waitFor('branch tema no grafo', () => read('[...document.querySelectorAll(".graph-row .ref-local")].some(r => r.textContent === "tema")'), 15000)
  await read(`(() => { const dt = new DataTransfer(); dt.setData("application/x-gittrama-branch", "tema"); const row = document.querySelector('.graph-row[data-commit="${git('rev-parse', 'HEAD').trim()}"]'); row.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true })); row.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })) })()`)
  await waitFor('escolhas do arrastar', () => read('document.querySelector(".prompt")?.innerText.includes("Merge tema em main")'))
  await shot('arrastar')
  await must('.prompt .dialog-actions button', 'Merge tema em main')
  await waitFor('conflito', () => read('!!document.querySelector(".operation-bar")'))
  await view('Alterações')
  await waitFor('arquivo em conflito', () => read('!!document.querySelector(".conflict-section .file-open")'))
  await must('.conflict-section .file-open')
  await waitFor('editor de conflitos', () => read('document.querySelectorAll(".merge-block").length === 1'))
  await must('.merge-choices button', 'Outra + atual')
  await waitFor('prévia do resultado', () => read('!!document.querySelector(".merge-preview")'))
  await shot('conflito')
  await must('.merge-footer button', 'Salvar resolução')
  await confirm()
  await waitFor('conflito resolvido', () => read('!document.querySelector(".conflict-section")'))
  assert.equal(await fs.readFile(path.join(repo, 'a.txt'), 'utf8'), 'a do tema\na da main\n')
  await idle()
  await must('.operation-bar button', 'Continuar')
  await waitFor('merge concluído', () => git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').length === 3)
  await idle()

  // Botão direito numa branch da barra lateral: menu com checkout, merge e criar branch aqui.
  await read('(() => { const b = [...document.querySelectorAll(".ref-item")].find(b => b.innerText.trim() === "tema"); const r = b.getBoundingClientRect(); b.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5 })) })()')
  await waitFor('menu da branch', () => read('!!document.querySelector(".context-menu")'))
  for (const label of ['Checkout tema', 'Merge tema em main', 'Rebase main sobre tema', 'Criar branch aqui…', 'Renomear…', 'Excluir tema']) {
    assert.ok(await read(`[...document.querySelectorAll(".context-item")].some(b => b.innerText.includes(${JSON.stringify(label)}))`), 'item ausente: ' + label)
  }
  await shot('menu-branch')
  await must('.context-item', 'Criar branch aqui…')
  await waitFor('diálogo da nova branch', () => read('!!document.querySelector(".prompt input")'))
  await fill('.prompt input', 'via-menu')
  await confirm()
  await waitFor('branch criada pelo menu', () => git('branch', '--list', 'via-menu').includes('via-menu'))
  assert.equal(git('branch', '--show-current').trim(), 'main')
  await idle()
  // Duplo clique para trocar com alteração local que seria sobrescrita: oferece stash e troca.
  await fs.writeFile(path.join(repo, 'a.txt'), 'local sem commit\n')
  await waitFor('alteração local vista', () => read('document.body.innerText.includes("a.txt")'), 15000)
  await idle()
  await read('[...document.querySelectorAll(".ref-item")].find(b => b.innerText.trim() === "tema").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))')
  await waitFor('oferta de stash', () => read('document.querySelector(".prompt")?.innerText.includes("Guardar no stash e trocar")'))
  assert.ok(await read('document.querySelector(".prompt").innerText.includes("a.txt")'), 'o aviso deve citar o arquivo')
  await shot('troca-bloqueada')
  await must('.prompt .dialog-actions button', 'Guardar no stash e trocar')
  await waitFor('trocou com stash', () => git('branch', '--show-current').trim() === 'tema')
  assert.match(git('stash', 'list'), /antes de trocar para tema/)
  await idle()
  git('switch', '-q', 'main'); git('stash', 'pop', '-q')
  assert.equal(await fs.readFile(path.join(repo, 'a.txt'), 'utf8'), 'local sem commit\n')
  git('checkout', '--', 'a.txt')
  await waitFor('de volta na main', () => read('document.querySelector(".ref-item.current")?.innerText.includes("main")'), 15000)
  await idle()
  // Botão direito num commit do grafo.
  await view('Histórico')
  await read('(() => { const row = document.querySelector(".graph-row"); const r = row.getBoundingClientRect(); row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 300, clientY: r.top + 10 })) })()')
  await waitFor('menu do commit', () => read('[...document.querySelectorAll(".context-item")].some(b => b.innerText.includes("Copiar hash"))'))
  await key('Escape', {}, 'document.querySelector(".context-menu")')
  await waitFor('menu fechado', () => read('!document.querySelector(".context-menu")'))

  // Divisória: arrastar aumenta a barra lateral.
  const before = await read('document.querySelector(".ref-sidebar").getBoundingClientRect().width')
  await read('(() => { const s = document.querySelector(".repo-layout > .splitter"); const r = s.getBoundingClientRect(); const x = r.left + 3, y = r.top + 50; s.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y })); s.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: x + 120, clientY: y })); s.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: x + 120, clientY: y })) })()')
  await waitFor('barra lateral mais larga', () => read(`document.querySelector(".ref-sidebar").getBoundingClientRect().width > ${before + 100}`))
  assert.ok(Number(await read('localStorage.getItem("gittrama.pane.sidebar")')) > 300)
  await shot('divisoria')

  // Arquivos: histórico e blame.
  await view('Arquivos')
  await waitFor('lista de arquivos', () => read('[...document.querySelectorAll(".file-entry")].some(b => b.innerText.includes("a.txt"))'))
  await read('[...document.querySelectorAll(".file-entry")].find(b => b.innerText.startsWith("a.txt")).click()')
  await waitFor('histórico do arquivo', () => read('document.querySelectorAll(".file-commit").length >= 3'))
  await waitFor('diff do arquivo', () => read('!!document.querySelector(".file-diff .diff-file")'))
  await must('.files-detail .segmented button', 'Blame')
  await waitFor('blame', () => read('document.querySelectorAll(".blame-row").length === 2'))
  await shot('blame')

  // Paleta de comandos.
  await key('k', { ctrlKey: true })
  await waitFor('paleta', () => read('!!document.querySelector(".palette")'))
  await fill('.palette-input input', 'tema escuro')
  await waitFor('comando filtrado', () => read('document.querySelector(".palette-list li.active")?.innerText.includes("Tema escuro")'))
  await shot('paleta')
  await key('Enter', {}, 'document.querySelector(".palette-input input")')
  await waitFor('tema pela paleta', () => read('document.documentElement.dataset.theme === "dark" && !document.querySelector(".palette")'))

  // Criar repositório e clonar abrem novas abas.
  await must('.rail-button', 'Criar')
  await waitFor('aba do repositório novo', () => read('document.querySelectorAll(".repo-tab").length === 2'))
  await must('.rail-button', 'Clonar')
  await fill('.prompt input', repo)
  await waitFor('nome sugerido', () => read('document.querySelectorAll(".prompt input")[1].value.length > 0'))
  await read('(() => { const inputs = document.querySelectorAll(".prompt input"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(inputs[1], "clone-smoke"); inputs[1].dispatchEvent(new Event("input", { bubbles: true })) })()')
  await must('.prompt button.primary', 'Escolher destino e clonar')
  await waitFor('aba do clone', () => read('document.querySelectorAll(".repo-tab").length === 3 && document.querySelector(".repo-tab[aria-selected=true]")?.innerText.includes("clone-smoke")'), 60000)
  await waitFor('grafo do clone', () => read('document.querySelectorAll(".graph-row").length >= 3'))
  await shot('abas')
  await must('.repo-tab .tab-open', path.basename(repo))
  await waitFor('voltou ao demo', () => read(`document.querySelector(".repo-tab[aria-selected=true]")?.innerText.includes(${JSON.stringify(path.basename(repo))})`))
  await idle()

  // Progresso e cancelamento: remoto ssh simulado que nunca responde.
  const sleeper = path.join(repo, '..', 'ssh-lento.cjs')
  await fs.writeFile(sleeper, 'setTimeout(() => {}, 120000)\n')
  git('config', 'core.sshCommand', `"${process.execPath.replace(/\\/g, '/')}" "${sleeper.replace(/\\/g, '/')}"`)
  git('remote', 'add', 'lento', 'ssh://example.invalid/projeto.git')
  await view('Remotos')
  await waitFor('remoto lento', () => read('document.querySelector(".repo-center")?.innerText.includes("lento")'))
  await read(`[...document.querySelectorAll(".data-row")].find(r => r.innerText.includes("lento")).querySelector("button").click()`)
  await waitFor('painel de progresso', () => read('!!document.querySelector(".progress-panel")'))
  await shot('progresso')
  const started = Date.now()
  await must('.progress-panel button', 'Cancelar')
  await waitFor('progresso encerrado', () => read('!document.querySelector(".progress-panel")'), 15000)
  await waitFor('mensagem de cancelamento', () => read('(document.querySelector(".notice")?.innerText ?? "").includes("cancelada")'))
  assert.ok(Date.now() - started < 15000)

  console.log('Janela nativa: sandbox, temas, diff lado a lado, busca, watcher, descarte e desfazer, commit inline com desfazer/refazer, trechos e linhas, rebase interativo, arrastar para merge, editor de conflitos, histórico e blame, paleta, menu do botão direito, divisórias, criar, clonar, abas, progresso e cancelamento verificados.')
  app.exit(0)
}).catch(error => {
  console.error(error.stack || error.message)
  app.exit(1)
})
