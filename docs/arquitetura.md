# Arquitetura e desenvolvimento

Documentação técnica do GitTrama para quem vai mexer no código.

## Visão geral

GitTrama é um app Electron com interface em React. Todo acesso ao disco e ao Git acontece no processo principal; a interface roda isolada e só conversa com ele por um conjunto pequeno de chamadas IPC validadas.

```
┌──────────────────────────────┐        IPC (marco:*)        ┌──────────────────────────────┐
│ Renderer (React, sandbox)    │  ─────────────────────────▶ │ Processo principal (Node)    │
│ renderer.tsx, graph.tsx, ui/ │ ◀─────────────────────────  │ main.ts → features.ts, git.ts│
│ window.marco (preload.ts)    │   eventos: changed, progress│ tools.ts, undo.ts, vault.ts  │
└──────────────────────────────┘                             └──────────────┬───────────────┘
                                                                            │ execFile / spawn
                                                                            ▼
                                                                      git.exe do sistema
```

| Peça | Versão |
| --- | --- |
| Electron | 45 |
| React | 19 |
| TypeScript | 7 (`tsc --noEmit`, só verificação) |
| Bundler | esbuild (`scripts/build.mjs`) |
| Testes | `node --test` do Node 24, que executa `.ts` direto |

## Segurança

- **Renderer isolado:** `sandbox: true`, `contextIsolation: true`, sem Node. A página é servida pelo protocolo próprio `gittrama://app/`, com lista fixa de arquivos.
- **IPC validado:** cada handler confere que o remetente é `gittrama://app/index.html`. Os parâmetros são tratados como não confiáveis: caminhos são normalizados e não podem sair do repositório, hashes precisam ter 40 ou 64 caracteres hexadecimais, nomes de branch passam por `git check-ref-format`, nada começa com `-`.
- **Repositório ativo:** as consultas recebem o caminho do repositório e só rodam se ele for o repositório aberto (`forActive`), evitando que a interface aponte o Git para uma pasta arbitrária.
- **Fila exclusiva:** `exclusive()` serializa os jobs Git para não haver dois comandos concorrentes no mesmo repositório.
- **Pastas confiáveis:** quando o Git recusa uma pasta por "dubious ownership", só essa pasta pode ser liberada (`marco:trust`). A lista fica em `trusted.json` nos dados do app e é passada por `-c safe.directory=` em cada comando, sem tocar na configuração global do Git.
- **Tokens:** guardados com `safeStorage` (DPAPI no Windows). O renderer nunca recebe o token. As chamadas à API vão só para `api.github.com` e `gitlab.com`, com `redirect: 'error'`.
- **Programas definidos pelo repositório:** diff, blame, histórico de arquivo e busca por conteúdo usam `--no-ext-diff --no-textconv`, então conversores e diff externo da config do repositório não são executados (teste em `test/security.test.ts`). `core.fsmonitor` fica desligado. Hooks do Git continuam valendo, como em qualquer cliente: não abra pastas de repositório de origem desconhecida.
- **Executável endurecido:** o empacotamento desliga os fusíveis do Electron `RunAsNode`, `EnableNodeOptionsEnvironmentVariable` e `EnableNodeCliInspectArguments` (o `GitTrama.exe` não roda scripts como Node nem aceita depurador externo), liga `EnableCookieEncryption` e remove o `default_app.asar`.

## Execução do Git (`src/git.ts`)

`runGit(git, cwd, args, acceptMissing?, input?, timeout?, extraEnv?)` usa `execFile` (sem shell) e sempre acrescenta:

- `--no-optional-locks`, `-c core.fsmonitor=false`, `-c core.quotePath=false` quando necessário, os `-c safe.directory=` das pastas confiáveis e `--literal-pathspecs` em comandos com caminho;
- ambiente limpo: remove variáveis `GIT_*` herdadas e define `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`, `GIT_SEQUENCE_EDITOR=true` e `LC_ALL=C` (mensagens em inglês, previsíveis para análise).

Erros viram `GitError` com uma mensagem em português. Conflitos de merge, rebase ou cherry-pick (linhas `CONFLICT` no stdout) geram uma mensagem própria.

`runGitStreaming` usa `spawn` para clone, fetch, pull, push e exclusão de branch remota. Ele lê o stderr linha a linha (separando por `\r` e `\n`) para o painel de progresso e cancela com `taskkill /T /F`, encerrando também `ssh` e auxiliares de credencial.

O Git é procurado no PATH ou em `GITTRAMA_GIT` (caminho absoluto).

## Módulos

### Processo principal

| Arquivo | Responsabilidade |
| --- | --- |
| `main.ts` | Janela, protocolo `gittrama://`, handlers IPC, observador de arquivos, recentes, pastas confiáveis, clone e init |
| `git.ts` | `runGit`, `runGitStreaming`, localização do Git, `inspectRepository` e leitura do `status --porcelain=v2` |
| `features.ts` | `readOverview`, `readHistory`, `readDiff` e `executeAction`, que implementa todas as ações (commit, stage, merge, rebase interativo, stash, worktree…) |
| `tools.ts` | Validação de endereço de clone, lista de arquivos, histórico de arquivo com `--follow`, blame, busca de commits e intervalo para rebase interativo |
| `undo.ts` | Pilha de desfazer/refazer por repositório |
| `patch.ts` | Divide diffs em trechos e monta patches de linhas escolhidas para `git apply` |
| `providers.ts`, `vault.ts` | API do GitHub e do GitLab; cofre de tokens |
| `updates.ts` | Atualizador nativo para distribuição MSIX (desligado no ZIP portátil) |
| `preload.ts` | Expõe `window.marco` com `contextBridge` |
| `contracts.ts` | Tipos compartilhados: `Repository`, `Action`, `DiffQuery`, `MarcoApi`… |

### Interface

| Arquivo | Responsabilidade |
| --- | --- |
| `renderer.tsx` | App, abas, atalhos, paleta, barra de ferramentas, barra de branches, visão Alterações, painel de detalhes, menus do botão direito e divisórias |
| `graph.tsx` | Grafo virtualizado em canvas, etiquetas arrastáveis e menu de contexto |
| `layout.ts` | `placeCommits`: distribui os commits em faixas (puro, testável) |
| `ui/common.tsx` | Ícones SVG, avatar, `Modal` e `Prompt` (diálogo de confirmação, texto ou escolhas) |
| `ui/diff.tsx` | Diff unificado e lado a lado, sintaxe, palavras alteradas, ações por trecho e por linha |
| `ui/merge.tsx` | Editor de conflitos de 3 vias |
| `ui/rebase.tsx` | Diálogo de rebase interativo |
| `ui/files.tsx` | Visão Arquivos: histórico de arquivo e blame virtualizado |
| `ui/palette.tsx` | Paleta de comandos e diálogo de clone |
| `ui/menu.tsx` | Menu do botão direito, divisória arrastável e `usePaneSize` |
| `reviews.tsx` | Visão Revisões |
| `conflict.ts`, `diffmodel.ts`, `highlight.ts`, `shared.ts` | Funções puras: análise de marcadores de conflito, modelo de diff e diff de palavras, realce de sintaxe, iniciais/cores/datas |
| `renderer.css` | Estilos com variáveis CSS; o tema escuro é `:root[data-theme="dark"]` |

## Fluxo de uma ação

1. A interface chama `window.marco.act(repo, action)`. Ações destrutivas passam antes por um `Prompt` de confirmação.
2. `main.ts` confere o remetente, entra na fila exclusiva e relê o repositório (`inspectRepository`).
3. `captureUndoState` guarda o necessário para desfazer (HEAD, branch, `write-tree` do index, cópia de arquivo descartado, hash de branch ou tag excluída).
4. `refreshAfterAction` executa a ação; um `GitError` vira mensagem, não exceção.
5. Se deu certo, `recordUndo` empilha a entrada de desfazer com suas verificações.
6. A interface recebe o repositório atualizado e recarrega histórico e referências.

O observador de arquivos (`fs.watch` na pasta e no `.git`) avisa a interface com `files` ou `refs`, e ela se atualiza em silêncio quando não há operação em andamento.

## Desfazer

Cada entrada tem `undo`, `redo`, `canUndo` e `canRedo`. As verificações confirmam que o repositório está exatamente como a ação o deixou antes de desfazer, por isso mudanças externas invalidam a entrada em vez de serem sobrescritas.

| Ação | Como desfaz |
| --- | --- |
| commit, amend | `update-ref` da branch para o HEAD anterior |
| merge, rebase, rebase interativo, cherry-pick, revert, pull | `reset --keep` para o HEAD anterior |
| stage, unstage, trechos, linhas | `read-tree` do index salvo com `write-tree` |
| descartar | cópia do arquivo em `.git/gittrama-undo` |
| criar, trocar, renomear e excluir branch; criar e excluir tag | recria ou apaga a referência pelo hash |
| reset | volta o HEAD e o index; hard só se a pasta estava limpa |

## Rebase interativo

O app monta o arquivo de tarefas e roda `git rebase -i` com `GIT_SEQUENCE_EDITOR` copiando esse arquivo. "Editar mensagem" e "squash" viram `pick`/`fixup` seguidos de `exec git commit --amend --only --allow-empty --cleanup=whitespace -F <arquivo>`, então nenhum editor é aberto. Usa `--no-autosquash --no-update-refs` e recusa intervalos com merges.

## Testes

```powershell
npm.cmd run check     # tipos
npm.cmd test          # testes de unidade e de integração com Git real
```

Os testes criam repositórios temporários e cobrem status, stage por trecho e por linha, ações, conflitos, remotos com cancelamento, provedores, histórico, busca, blame, rebase interativo, desfazer e os modelos puros.

**Smoke test da janela real** (`test/desktop-smoke.cjs`): abre o Electron, clica pela interface e confere o resultado no Git. Precisa de um repositório demo com dois commits na `main` e o arquivo não rastreado `pendente.txt`.

```powershell
npm.cmd run build
$env:GITTRAMA_USER_DATA = "C:\temp\gittrama-dados"
$env:GITTRAMA_TEST_PICKS = "C:\temp\novo;C:\temp\clones"
node_modules\electron\dist\electron.exe test\desktop-smoke.cjs --repo=C:\temp\demo --shots=C:\temp\capturas
```

| Variável | Uso |
| --- | --- |
| `GITTRAMA_USER_DATA` | Pasta de dados isolada (recentes, pastas confiáveis, tokens) |
| `GITTRAMA_TEST_PICKS` | Respostas para os seletores de pasta, separadas por `;`, consumidas em ordem (Criar, Clonar…) |
| `GITTRAMA_GIT` | Caminho absoluto do `git.exe` |

## Desempenho

`node scripts/bench-history.ts [pasta] [commits]` gera um repositório sintético com `git fast-import` (padrão: 100 mil commits com um merge a cada 40) e mede abrir, referências, páginas do histórico, layout do grafo, buscas e histórico de arquivo. Com commit-graph, a primeira página leva cerca de 80 ms; sem ele, cerca de 670 ms, porque `--topo-order` percorre o grafo inteiro.

## Empacotamento

```powershell
npm.cmd run package:win
```

Gera `../GitTrama-Windows-x64-<versão>.zip` com o runtime do Electron e o app compilado. A versão vem do `package.json` (altere-a com um script Node para não gravar BOM no arquivo).
