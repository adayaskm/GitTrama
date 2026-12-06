# GitTrama — Cliente Git visual para Windows

GitTrama 0.6.0 é um cliente Git visual com grafo de commits, abas de repositórios, tema claro e escuro, editor de conflitos de 3 vias, rebase interativo e desfazer/refazer.

## Abrir

Baixe o **GitTrama-Windows-x64-0.6.0.zip** na [página de Releases](https://github.com/adayaskm/GitTrama/releases/latest), extraia tudo e abra **GitTrama.exe** na pasta extraída. O app precisa do [Git para Windows](https://git-scm.com/download/win) instalado.

O executável não tem assinatura digital: se o Windows mostrar "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**.

## Interface

- **Abas.** Cada repositório aberto fica numa aba, que lembra a própria visão. A barra lateral esquerda tem Abrir, Clonar, Criar e os recentes.
- **Tema.** Escuro por padrão; também claro ou do sistema (botão no rodapé da barra lateral ou pela paleta).
- **Paleta de comandos (Ctrl+K).** Busca aproximada por todas as ações: abrir recentes, trocar de visão, fetch/pull/push, stash, branch, tema e outras.
- **Atalhos.** Ctrl+K paleta · Ctrl+Z desfazer · Ctrl+Shift+Z ou Ctrl+Y refazer · F5 atualizar · Ctrl+F buscar commits · Ctrl+1…7 visões · Ctrl+O abrir · Ctrl+W fechar aba · Ctrl+Tab próxima aba · Ctrl+Enter commit · Esc fecha o painel.

## Operações

- **Clonar e criar.** Clone por https, ssh, `git@servidor:caminho` ou pasta local, com progresso e cancelamento. Criar inicia um repositório com a branch `main` numa pasta escolhida.
- **Histórico.** Grafo com avatares, datas relativas, branches, tags e HEAD, carregado em páginas de 400 commits conforme a rolagem. A busca encontra commits por mensagem, autor, hash ou conteúdo alterado (`-S`).
- **Arrastar para merge ou rebase.** Arraste uma branch local (no grafo ou na barra lateral) sobre um commit: o app oferece merge na branch atual ou rebase da branch atual.
- **Ações no commit.** Cherry-pick, reverter, tag, reset (soft, mixed ou hard) e **rebase interativo** a partir do commit: reordenar, manter, editar mensagem, juntar (squash/fixup) e remover commits. Aceita histórico linear.
- **Desfazer e refazer.** Commit, amend, stage, descarte (inclusive de arquivos novos), branches, tags, merge, rebase, rebase interativo, cherry-pick, revert, pull e reset. O app recusa desfazer se o repositório mudou por fora desde a ação.
- **Alterações.** Listas separadas de conflitos, não incluídas e no stage, com caixa de commit fixa (Ctrl+Enter) e opção de corrigir o último commit. No diff de um arquivo dá para incluir, retirar ou descartar por trecho ou por linhas escolhidas.
- **Diff.** Modo unificado ou lado a lado, cores de sintaxe (JS/TS, Python, C/C++, C#, Java, Go, Rust, shell, PowerShell, CSS, JSON, INI, SQL, HTML/XML), destaque das palavras alteradas e painel expansível.
- **Editor de conflitos de 3 vias.** Cada bloco mostra a versão atual, a base (quando o Git a registra) e a outra versão, com escolha por bloco (atual, outra, as duas em qualquer ordem, base ou texto livre), prévia do resultado e edição do arquivo inteiro.
- **Arquivos.** Lista dos arquivos rastreados com histórico do arquivo (acompanha renomeações) e blame com autor, data e atalho para o commit.
- **Remotos.** Fetch, pull em fast-forward e push com progresso e cancelamento que encerra o Git e os processos filhos.
- **Stash e worktrees.** Guardar, aplicar, recuperar e remover stash; listar, criar, abrir e remover worktrees.
- **Revisões.** Pull requests do GitHub.com e merge requests do GitLab.com: listar, criar e abrir, com token protegido pelo sistema operacional.
- **Pastas de outro usuário do Windows.** Se o Git recusar a pasta, o app oferece Confiar nesta pasta e abrir, sem alterar a configuração global do Git.
- **Repositórios grandes.** Quando o histórico demora, o app sugere **Otimizar**, que grava o commit-graph do Git. Também disponível na paleta.

## Desempenho

`node scripts/bench-history.ts [pasta] [commits]` cria um repositório sintético (padrão: 100 mil commits com merges) e mede as consultas. Resultado em Windows 11 com Git 2.x:

| Consulta | Sem commit-graph | Com commit-graph |
| --- | ---: | ---: |
| Abrir o repositório | 362 ms | 248 ms |
| Primeira página do histórico | 673 ms | 83 ms |
| Página no fim (offset 99 900) | 675 ms | 150 ms |
| Layout do grafo para 100 mil commits | 88 ms | 86 ms |
| Busca por mensagem | 731 ms | 728 ms |
| Histórico de um arquivo | 441 ms | 344 ms |

## Desenvolvimento

Requer [Node.js 24](https://nodejs.org/) ou mais novo.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd test
npm.cmd run build
npm.cmd start
```

Smoke test da janela real (precisa de um repositório demo com dois commits na `main` e o arquivo não rastreado `pendente.txt`; `GITTRAMA_TEST_PICKS` responde aos seletores de pasta de Criar e Clonar):

```powershell
$env:GITTRAMA_USER_DATA = "C:\temp\gittrama-dados"; $env:GITTRAMA_TEST_PICKS = "C:\temp\novo;C:\temp\clones"
node_modules\electron\dist\electron.exe test\desktop-smoke.cjs --repo=C:\temp\demo --shots=C:\temp\capturas
```

O Git pode ser localizado pelo PATH ou por um caminho absoluto na variável `GITTRAMA_GIT`. Em Windows x64, `npm.cmd run package:win` gera o ZIP portátil após preparar o runtime local do Electron.

## Atualizações

A distribuição portátil é atualizada baixando e extraindo a nova versão. O código inclui o atualizador nativo para distribuição MSIX. Para ativá-lo, gere e assine um MSIX com identidade estável, publique o MSIX e configure `resources/update-feed.json` dentro do pacote com `{"url":"https://seu-dominio/releases/GitTrama.msix"}`. O cliente consulta somente HTTPS e recusa downgrades. A assinatura, hospedagem e validação de uma atualização real requerem a infraestrutura da publicação. [Electron autoUpdater](https://www.electronjs.org/docs/latest/api/auto-updater)
