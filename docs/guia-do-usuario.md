# Guia do usuário do GitTrama

Este guia explica cada parte da janela e como fazer as tarefas mais comuns. Para instalar, veja o [README](../README.md).

- [Primeiros passos](#primeiros-passos)
- [A janela](#a-janela)
- [Histórico e grafo](#histórico-e-grafo)
- [Menu do botão direito](#menu-do-botão-direito)
- [Alterações e commits](#alterações-e-commits)
- [Diff](#diff)
- [Branches: merge, rebase e arrastar](#branches-merge-rebase-e-arrastar)
- [Rebase interativo](#rebase-interativo)
- [Conflitos](#conflitos)
- [Desfazer e refazer](#desfazer-e-refazer)
- [Arquivos, histórico de arquivo e blame](#arquivos-histórico-de-arquivo-e-blame)
- [Remotos: fetch, pull e push](#remotos-fetch-pull-e-push)
- [Stash e worktrees](#stash-e-worktrees)
- [Pull requests e merge requests](#pull-requests-e-merge-requests)
- [Repositórios grandes](#repositórios-grandes)
- [Atalhos de teclado](#atalhos-de-teclado)
- [Problemas comuns](#problemas-comuns)

## Primeiros passos

Na barra escura à esquerda há três botões:

- **Abrir**: escolhe uma pasta que já é um repositório Git (pode ser uma subpasta; o app encontra a raiz).
- **Clonar**: cole o endereço (`https://…`, `ssh://…`, `git@servidor:caminho` ou uma pasta local), confirme o nome da pasta e depois escolha onde ela será criada. O progresso aparece no topo e o botão **Cancelar** interrompe o clone e apaga a pasta incompleta. Em repositórios privados, o Git para Windows abre a própria janela de login.
- **Criar**: escolhe uma pasta e inicia um repositório novo com a branch `main`.

Os repositórios abertos ficam em **Recentes** e em abas no topo da janela.

## A janela

| Área | O que tem |
| --- | --- |
| Barra escura (esquerda) | Abrir, Clonar, Criar, repositórios recentes, paleta de comandos e troca de tema |
| Abas (topo) | Um repositório por aba. Cada aba lembra a visão em que estava. O `+` abre outro repositório |
| Barra de ferramentas | Desfazer, Refazer, Fetch, Pull, Push, Branch, Stash, Pop, a branch atual com ↑ commits a enviar e ↓ commits a receber, e Atualizar |
| Barra de branches | Branches locais, remotas e tags, com filtro. Clique mostra o commit; duplo clique faz checkout; botão direito abre o menu |
| Centro | As visões: Histórico, Alterações, Arquivos, Stash, Worktrees, Remotos e Revisões (Ctrl+1 a Ctrl+7) |
| Painel de detalhes (direita) | Diff do commit ou do arquivo escolhido, ou o editor de conflitos |
| Rodapé | Estado do Git, pasta do repositório e avisos (por exemplo, "Desfeito: commit.") |

**Redimensionar:** arraste as divisórias verticais entre a barra de branches, o centro e o painel de detalhes (e, na visão Arquivos, entre as listas e o diff). O tamanho fica salvo. Duplo clique numa divisória volta ao tamanho padrão; com a divisória em foco, as setas ← → ajustam pelo teclado. O botão ⤢ do painel de detalhes o expande para ocupar o centro.

**Tema:** escuro por padrão. O botão no rodapé da barra escura alterna para o claro; a paleta (Ctrl+K) também oferece "Tema do sistema".

## Histórico e grafo

O grafo mostra os commits de todas as branches e tags, com avatar e data relativa. As etiquetas indicam `HEAD`, branches locais (verde, a atual preenchida), remotas (azul) e tags (amarelo). Mais commits são carregados sozinhos conforme você rola, 400 por vez.

Clique num commit para ver no painel da direita o autor, a mensagem completa, os arquivos e o diff, com os botões Cherry-pick, Reverter, Tag, **Rebase interativo daqui** e **Reset…** (soft, mixed ou hard). As setas ↑ ↓ andam pelos commits.

**Buscar (Ctrl+F):** digite e escolha o tipo: Mensagem, Autor, Hash (mínimo 4 caracteres) ou Conteúdo alterado (commits que adicionaram ou removeram o texto). A busca cobre todas as branches e mostra até 300 resultados. **Limpar** volta ao grafo.

## Menu do botão direito

Clique com o botão direito numa branch ou tag (na barra de branches ou nas etiquetas do grafo) ou num commit do grafo. Itens que não se aplicam aparecem desativados. O menu também funciona pelo teclado: ↑ ↓, Enter e Esc.

**Branch local**

| Item | O que faz |
| --- | --- |
| Checkout *branch* | Troca para a branch (igual ao duplo clique) |
| Pull / Push / Fetch | Só na branch atual, com o remoto de upstream |
| Merge *branch* em *atual* | Integra a branch na branch atual |
| Rebase *atual* sobre *branch* | Reaplica os commits da branch atual sobre a escolhida |
| Reset *atual* para aqui… | Move a branch atual para o commit da escolhida (soft, mixed ou hard) |
| Criar branch aqui… | Cria uma branch nova nesse commit sem trocar de branch |
| Criar tag aqui… | Cria uma tag nesse commit |
| Renomear… | Muda o nome da branch |
| Abrir em nova worktree | Cria uma worktree com essa branch numa pasta vazia que você escolhe |
| Ver no histórico / Copiar nome | Seleciona o commit no grafo / copia o nome |
| Excluir *branch* | Apaga a branch local (com opção de forçar). Ctrl+Z recria |

**Branch remota**: Checkout (usa a branch local de mesmo nome ou cria uma que acompanha a remota), Merge, Rebase, Reset, Criar branch/tag aqui, Ver no histórico, Copiar nome e **Excluir do remoto**, que apaga a branch no servidor depois de confirmar. Essa exclusão afeta todos que usam o repositório e não tem desfazer.

**Tag**: Criar branch/tag aqui, Ver no histórico, Copiar nome e Excluir tag.

**Commit**: Criar branch aqui, Criar tag aqui, Cherry-pick, Reverter, Reset da branch atual para o commit, Rebase interativo daqui, Copiar hash e Copiar mensagem.

## Alterações e commits

A visão **Alterações** separa três listas: **Conflitos**, **Não incluídas** (mudanças na pasta) e **No stage** (o que vai no próximo commit). Em cada arquivo:

- **Incluir** / **Retirar** move o arquivo entre a pasta e o stage. **Incluir tudo** e **Retirar tudo** fazem o mesmo com a lista inteira.
- **Descartar** volta o arquivo para a versão do stage; num arquivo novo, apaga do disco. Ctrl+Z restaura.
- O ícone de relógio abre o histórico do arquivo.

Clique no nome para ver o diff. Num arquivo rastreado, cada trecho tem **Incluir trecho**, **Descartar trecho** ou, no stage, **Retirar trecho**. Clique nas linhas `+` e `−` para escolher só algumas; os botões passam a dizer, por exemplo, "Incluir 2 linhas".

A caixa de commit fica embaixo: a primeira linha é o resumo (o app avisa se passar de 72 caracteres) e o resto é a descrição. **Ctrl+Enter** confirma. **Corrigir último commit** faz um amend, preenchendo a mensagem anterior. O rascunho da mensagem sobrevive à troca de visão.

## Diff

O painel de detalhes mostra o diff em modo **Unificado** ou **Lado a lado** (a escolha fica salva), com números de linha, cores de sintaxe e as palavras alteradas destacadas dentro de cada linha. Cada arquivo tem um cabeçalho com +/− que recolhe ou expande o arquivo. Em arquivos alterados no stage e na pasta, os botões **Na pasta** e **No stage** alternam a comparação.

Linguagens com cores: JavaScript/TypeScript, Python, C/C++, C#, Java, Go, Rust, shell, PowerShell, CSS, JSON, INI/TOML, SQL e HTML/XML.

## Trocar de branch

Duplo clique numa branch da barra lateral, ou botão direito → **Checkout**. Numa branch remota (`origin/…`), o app troca para a branch local de mesmo nome ou cria uma que acompanha a remota.

Se você tem alterações sem commit em arquivos que a outra branch também muda, o Git não deixa trocar, para não perder o seu trabalho. O app explica quais arquivos bloqueiam e oferece **Guardar no stash e trocar**: as alterações vão para o stash com uma descrição como "alterações de X antes de trocar para Y", e a troca acontece. Para trazê-las de volta, use **Aplicar** ou **Pop** na visão Stash (na branch que quiser). Se preferir, cancele e faça commit ou descarte antes.

Em repositórios grandes (por exemplo, projetos de jogo com muitos assets binários), a troca pode levar alguns minutos; o app espera até 5 minutos.

## Branches: merge, rebase e arrastar

Merge e rebase **sempre alteram a branch atual**. Há três formas:

1. Botão direito na branch → Merge ou Rebase.
2. Selecionar a branch na barra lateral e usar os botões embaixo dela.
3. **Arrastar** uma branch local (da barra lateral ou uma etiqueta do grafo) e soltar sobre um commit. O app pergunta se quer fazer merge da outra branch na atual ou rebase da atual sobre a outra.

Se houver conflitos, a operação fica em andamento: veja [Conflitos](#conflitos).

## Rebase interativo

Clique num commit antigo da branch atual e escolha **Rebase interativo daqui** (no painel ou no botão direito). A lista mostra os commits depois dele, o mais novo no topo. Para cada um:

- **Manter**, **Editar mensagem**, **Juntar (squash)** com o commit anterior escrevendo a mensagem combinada, **Juntar sem mensagem** (fixup) ou **Remover**.
- As setas ▲ ▼ mudam a ordem.

O app só aceita histórico linear (sem commits de merge no intervalo) e confere a lista antes de começar. Se aparecer conflito, resolva e use **Continuar**. **Ctrl+Z** desfaz o rebase inteiro.

## Conflitos

Quando um merge, rebase, cherry-pick ou revert para por conflito, uma faixa amarela no topo mostra a operação em andamento com **Continuar**, **Pular** (exceto no merge) e **Abortar**.

Em **Alterações**, clique no arquivo em conflito para abrir o **editor de 3 vias**. Cada bloco mostra:

- **Atual**: a versão da sua branch.
- **Base**: o ancestral comum, quando o Git o registra (configure `merge.conflictStyle=diff3` para vê-lo sempre).
- **Outra**: a versão que está chegando.

Escolha o resultado de cada bloco: Atual, Outra, Atual + outra, Outra + atual, Base ou **Editar** para escrever à mão. A prévia mostra o resultado. **Tudo atual** e **Tudo da outra** resolvem todos os blocos; **Editar resultado** abre o arquivo inteiro como texto. **Salvar resolução** grava o arquivo e o marca como resolvido. Os botões **Arquivo atual** e **Arquivo da outra** pegam uma versão inteira.

Com todos os conflitos resolvidos, clique em **Continuar** na faixa amarela.

## Desfazer e refazer

**Ctrl+Z** desfaz e **Ctrl+Shift+Z** (ou Ctrl+Y) refaz. Os botões da barra mostram o nome da ação ao passar o mouse.

Funciona para: commit e amend, incluir e retirar (arquivo, trecho, linha, tudo), descartar (inclusive arquivos novos), checkout e criação de branch, renomear, excluir branch, criar e excluir tag, merge, rebase, rebase interativo, cherry-pick, revert, pull e reset (o hard só quando a pasta estava limpa antes).

O histórico de desfazer fica na memória enquanto o app está aberto, separado por repositório. Se o repositório mudar por fora (outro programa ou o terminal) depois de uma ação, o app recusa desfazê-la para não perder trabalho. Fetch, push e exclusão no remoto não têm desfazer.

## Arquivos, histórico de arquivo e blame

A visão **Arquivos** lista os arquivos rastreados, com busca. Ao escolher um:

- **Histórico**: os commits que mexeram no arquivo, acompanhando renomeações, com o diff de cada um.
- **Blame**: cada linha com o commit, o autor e a data. Clique no autor para abrir aquele commit no histórico do arquivo.

## Remotos: fetch, pull e push

Os botões da barra usam o remoto de upstream da branch atual (ou o primeiro remoto). A visão **Remotos** tem os três botões para cada remoto.

- **Fetch** baixa as novidades sem mexer nos seus arquivos.
- **Pull** traz e integra em fast-forward.
- **Push** envia a branch atual e configura o upstream. Pede confirmação.

Durante a operação aparece o progresso do Git; **Cancelar** encerra o Git e os processos que ele abriu. A autenticação é a do próprio Git (Git Credential Manager ou chave SSH).

## Stash e worktrees

- **Stash**: guardar alterações com uma descrição, ver, aplicar, aplicar e remover (Pop) ou excluir. O botão Pop da barra aplica o stash mais recente.
- **Worktrees**: lista as pastas de trabalho do repositório. Para criar, use "Abrir em nova worktree" numa branch local; depois é possível abrir ou remover cada uma.

## Pull requests e merge requests

A visão **Revisões** funciona com repositórios do GitHub.com e do GitLab.com. Escolha o remoto e conecte um token pessoal:

- GitHub: token pessoal com acesso ao repositório e permissão de leitura e escrita em pull requests.
- GitLab: token pessoal com acesso à API do projeto.

O token é cifrado pelo Windows (DPAPI, via `safeStorage`) e nunca aparece na interface. Depois de conectar, dá para listar, abrir no navegador, ver o diff de uma revisão com os commits disponíveis localmente e criar uma nova a partir da branch atual.

## Repositórios grandes

Se a primeira página do histórico demorar, aparece a sugestão **Otimizar**, que grava o commit-graph do Git. Em 100 mil commits, a página cai de cerca de 0,67 s para 0,08 s. O comando também está na paleta ("Otimizar histórico").

## Atalhos de teclado

| Atalho | Ação |
| --- | --- |
| Ctrl+K | Paleta de comandos |
| Ctrl+Z | Desfazer |
| Ctrl+Shift+Z ou Ctrl+Y | Refazer |
| F5 | Atualizar |
| Ctrl+F | Buscar commits |
| Ctrl+1 … Ctrl+7 | Histórico, Alterações, Arquivos, Stash, Worktrees, Remotos, Revisões |
| Ctrl+O | Abrir repositório |
| Ctrl+W | Fechar a aba atual |
| Ctrl+Tab / Ctrl+Shift+Tab | Próxima / aba anterior |
| Ctrl+Enter | Ir para a caixa de commit; dentro dela, confirmar o commit |
| Esc | Fechar o painel de detalhes, um diálogo ou o menu |
| ↑ ↓ | Andar pelos commits do grafo ou pelos itens de um menu |

Ctrl+Z e Ctrl+Y não agem enquanto o cursor está num campo de texto, para não atrapalhar a edição.

## Problemas comuns

**"O Git não foi encontrado."** Instale o [Git para Windows](https://git-scm.com/download/win) ou defina a variável `GITTRAMA_GIT` com o caminho do `git.exe`.

**O Git recusa a pasta ("dubious ownership").** Acontece com discos externos ou pastas criadas por outro usuário do Windows. O app mostra **Confiar nesta pasta e abrir**. A liberação fica salva só no GitTrama, sem mudar a configuração global do Git.

**O Windows bloqueia o GitTrama.exe.** O executável não tem assinatura digital. Clique em **Mais informações** → **Executar assim mesmo**.

**Push ou pull pedem senha várias vezes.** O app usa a autenticação do Git. Confira o Git Credential Manager (`git credential-manager configure`) ou a chave SSH.

**"Operação cancelada. O Git deixou o arquivo index.lock".** Feche outros programas Git e apague `.git/index.lock` se o problema continuar.

**Ctrl+Z diz que o repositório mudou.** Alguma coisa alterou o repositório depois da ação. Isso é proposital: o app não desfaz por cima de mudanças que não fez.
