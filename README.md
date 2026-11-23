# GitTrama — Cliente Git visual para Windows

GitTrama 0.5.1 é o novo nome do Marco. A janela mostra o grafo de commits, as referências e o painel de diff. A aba **Alterações** separa o index da pasta de trabalho.

## Abrir

Extraia todo o [GitTrama para Windows x64](../GitTrama-Windows-x64-0.5.1.zip) e abra **GitTrama.exe** na pasta extraída. O app usa a instalação local do Git para Windows e reaproveita os repositórios recentes da instalação anterior do Marco.

## Operações

- **Pastas de outro usuário do Windows.** Se o Git recusar a pasta (comum em discos externos ou após reinstalar o Windows), o app oferece Confiar nesta pasta e abrir. A liberação fica só no GitTrama, sem alterar a configuração global do Git.

- **Histórico e branches.** Grafo paginado com relações entre pais e filhos, branches locais e remotas, tags, diff de commit, troca, criação e renomeação de branches.
- **Alterações e commits.** Diff da pasta e do index, inclusão e retirada de arquivos do stage (um a um ou todos) e por trechos: no diff de um arquivo, cada trecho tem os botões Incluir trecho, Descartar trecho ou, no stage, Retirar trecho. Clicando nas linhas + ou − dá para escolher só algumas linhas do trecho, descarte de alterações com confirmação, commits com mensagem de várias linhas (Ctrl+Enter) e correção do último commit (amend).
- **Ações no histórico.** O diff do commit mostra autor, data, mensagem completa e resumo de arquivos. A partir de um commit: cherry-pick, reverter, criar tag e reset soft, mixed ou hard.
- **Branches e tags.** Excluir branch (com opção de forçar), criar branch local a partir de uma branch remota com upstream e excluir tags.
- **Atualização automática.** A janela se atualiza quando arquivos, o index ou as refs mudam fora do app e quando volta ao foco.
- **Remotos.** Fetch, pull em fast-forward e push da branch atual para o remoto confirmado na interface. Durante a operação, um painel mostra o progresso do Git e o botão Cancelar encerra o Git e os processos que ele abriu (ssh, https).
- **Integração de commits.** Merge, rebase e cherry-pick, com retomada, cancelamento e resolução por arquivo. O editor interno aceita arquivos UTF-8 regulares.
- **Stash e worktrees.** Guardar, aplicar, recuperar e remover stash, além de listar, criar, abrir e remover worktrees.
- **Revisões.** Listagem paginada, criação e abertura de pull requests no GitHub.com e merge requests no GitLab.com. A comparação usa os commits disponíveis localmente. Para repositórios privados e criação de revisões, conecte um token pessoal compatível com o provedor e com o repositório. O app protege o token no sistema operacional.

## Desenvolvimento

Se o Node não estiver no PATH, use o Node 24 portátil em `../GitKraken-Research/tools/node-v24.22.3-win-x64`.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd test
node_modules\electron\dist\electron.exe test\desktop-smoke.cjs --repo=C:\caminho\repo-demo
npm.cmd run build
npm.cmd start
```

O Git pode ser localizado pelo PATH ou por um caminho absoluto na variável `GITTRAMA_GIT`. Em Windows x64, `npm.cmd run package:win` gera o ZIP portátil após preparar o runtime local do Electron.

## Atualizações

A distribuição portátil é atualizada baixando e extraindo a nova versão. O código inclui o atualizador nativo para distribuição MSIX. Para ativá-lo, gere e assine um MSIX com identidade estável, publique o MSIX e configure `resources/update-feed.json` dentro do pacote com `{"url":"https://seu-dominio/releases/GitTrama.msix"}`. O cliente consulta somente HTTPS e recusa downgrades. A assinatura, hospedagem e validação de uma atualização real requerem a infraestrutura da publicação. [Electron autoUpdater](https://www.electronjs.org/docs/latest/api/auto-updater)
