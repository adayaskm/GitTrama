# GitTrama

**Cliente Git visual para Windows.** Grafo de commits, editor de conflitos de 3 vias, rebase interativo, desfazer e refazer, menus no botão direito e tema escuro, numa janela rápida que usa o Git já instalado no seu computador.

[**Baixar a versão mais recente**](https://github.com/adayaskm/GitTrama/releases/latest) · [Guia do usuário](docs/guia-do-usuario.md) · [Arquitetura e desenvolvimento](docs/arquitetura.md)

## Instalar

1. Instale o [Git para Windows](https://git-scm.com/download/win), se ainda não tiver.
2. Baixe `GitTrama-Windows-x64-<versão>.zip` na [página de Releases](https://github.com/adayaskm/GitTrama/releases/latest).
3. Clique com o botão direito no ZIP → **Extrair tudo** e abra **GitTrama.exe** na pasta extraída. Não abra o `.exe` de dentro do ZIP.

O executável não tem assinatura digital. Se aparecer "O Windows protegeu o computador", clique em **Mais informações** → **Executar assim mesmo**.

## Recursos

**Repositórios**
- Abrir, **clonar** (https, ssh, `git@…` ou pasta local, com progresso e cancelamento) e **criar** repositórios.
- **Abas**, uma por repositório, cada uma lembrando a própria visão.

**Histórico**
- Grafo com avatares, branches, tags e carregamento contínuo ao rolar.
- Busca por mensagem, autor, hash ou conteúdo alterado.
- Cherry-pick, revert, tag, reset e **rebase interativo** (reordenar, editar mensagem, squash, fixup, remover).

**Branches**
- **Botão direito** em branches, tags e commits: checkout, merge, rebase, reset, criar branch ou tag aqui, renomear, worktree, copiar nome ou hash, excluir (inclusive no remoto).
- **Arrastar** uma branch sobre um commit para fazer merge ou rebase.

**Alterações**
- Stage por arquivo, por trecho ou por **linhas escolhidas**; descarte com confirmação.
- Caixa de commit fixa (Ctrl+Enter) e correção do último commit.
- Diff **unificado ou lado a lado**, com cores de sintaxe e as palavras alteradas destacadas.

**Conflitos**
- Editor de **3 vias** (atual, base e outra) com escolha por bloco, prévia e edição livre.
- Continuar, pular ou abortar merge, rebase, cherry-pick e revert.

**Segurança no dia a dia**
- **Desfazer e refazer** (Ctrl+Z / Ctrl+Shift+Z) para commits, stage, descartes, branches, tags, merge e rebase.
- O app recusa desfazer se o repositório mudou por fora, para não perder trabalho.

**Mais**
- Histórico de arquivo (acompanha renomeações) e **blame**.
- Fetch, pull e push com progresso e cancelamento; stash e worktrees.
- Pull requests do GitHub e merge requests do GitLab, com token cifrado pelo Windows.
- **Paleta de comandos** (Ctrl+K), atalhos de teclado e tema escuro (padrão) ou claro.
- Painéis **redimensionáveis**: arraste as divisórias; duplo clique restaura.
- Otimização com commit-graph para repositórios grandes: em 100 mil commits, a página do histórico cai de 0,67 s para 0,08 s.

## Atalhos principais

| Atalho | Ação |
| --- | --- |
| Ctrl+K | Paleta de comandos |
| Ctrl+Z / Ctrl+Shift+Z | Desfazer / refazer |
| Ctrl+F | Buscar commits |
| Ctrl+1 … Ctrl+7 | Trocar de visão |
| Ctrl+Enter | Commit |
| Ctrl+O / Ctrl+W | Abrir repositório / fechar aba |
| F5 | Atualizar |

A lista completa e o passo a passo de cada recurso estão no [guia do usuário](docs/guia-do-usuario.md).

## Desenvolvimento

Requer [Node.js 24](https://nodejs.org/) ou mais novo e o Git para Windows.

```powershell
npm.cmd ci
npm.cmd run check        # verificação de tipos
npm.cmd test             # testes de unidade e integração com Git real
npm.cmd run build        # compila para dist/
npm.cmd start            # abre o app
npm.cmd run package:win  # gera o ZIP portátil para Windows x64
```

Estrutura do código, modelo de segurança, como o desfazer funciona, smoke test da janela real e benchmark estão em [docs/arquitetura.md](docs/arquitetura.md).

## Limitações

- Só Windows x64 por enquanto.
- Integração de revisões apenas com GitHub.com e GitLab.com (sem Bitbucket, Azure DevOps ou Jira).
- O rebase interativo aceita só histórico linear.
- O executável não é assinado; o atualizador automático só funciona numa distribuição MSIX assinada (veja abaixo).

## Atualizações automáticas (MSIX)

A versão portátil é atualizada baixando o novo ZIP. O código inclui o atualizador nativo do Electron para distribuição MSIX: gere e assine um MSIX com identidade estável, publique-o e configure `resources/update-feed.json` no pacote com `{"url":"https://seu-dominio/releases/GitTrama.msix"}`. O cliente consulta só HTTPS e recusa versões mais antigas.
