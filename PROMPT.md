# eBass — brief de redesenho

> Este arquivo é o ponto de entrada de qualquer sessão aberta nesta pasta.
> Leia inteiro antes de tocar em qualquer arquivo.

---

## 0. Estado atual

`eBass` é uma cópia isolada e funcional do extractor do zarbig. Nada foi redesenhado
ainda: `index.html` é o HTML antigo com paths corrigidos. O visual é o do zarbig.

**Nenhuma dependência com o zarbig.** Não há remote, submodule, import ou referência
cruzada. O que existe aqui é uma cópia congelada. Não busque arquivos fora desta pasta.

Rodar localmente: abrir `index.html` direto funciona para o fluxo público (r.jina.ai é
CORS-friendly). Para testar o agente local, o agente precisa estar rodando em
`http://127.0.0.1:8787`.

---

## 1. O que o produto faz

Um DJ cola o link de uma playlist do Spotify e recebe o link do YouTube para cada faixa.

O problema real: montar set exige passar faixa por faixa do Spotify para o YouTube,
procurando manualmente, checando se é a versão certa (não um cover, não um remix
aleatório, não um upload de fã com 400 views). Uma playlist de 60 faixas leva uma
tarde. A ferramenta faz em minutos.

O que a torna útil, e não só um buscador:

- **casamento por artista + título**, com filtro de sufixo (`official audio`, `topic`)
  para preferir o upload certo
- **filtro de já possuídas**: cola os nomes da pasta local, ele desmarca o que já tens
- **exclusão por palavra** no título (skip `remix`, `live`, `sped up`, etc)
- **download opcional** via agente local, salvando o áudio em disco
- **export** em csv, txt, lista formatada ou só links

---

## 2. Entrevista (respostas já preenchidas)

Estas são as decisões de produto. Foram levantadas lendo o código, não inventadas.
Discorde de qualquer item antes de implementar.

### 2.1 Quem usa

DJ amador a semi-profissional. Prepara set em casa, no notebook, às vezes de última
hora. Não é dev. Não vai ler documentação. Abre a página, cola o link, espera.

Contexto de uso: **sentado, desktop, com o Spotify aberto em outra aba**. Mobile é
secundário (o agente de download é bloqueado em mobile por UA), mas a página precisa
abrir e não quebrar no celular.

Estado emocional ao abrir: **pressa e desconfiança**. Já usou ferramenta que devolveu
links errados. Precisa ver progresso e precisa poder conferir faixa por faixa.

### 2.2 A dor

1. Não sabe se o link está certo até clicar. Precisa de sinal visual de confiança
   por faixa (match exato vs aproximado vs falhou).
2. Perde tempo procurando onde está o botão que importa. Hoje a tela tem 5 cards
   empilhados à esquerda: controles, agente, admin toggle, admin tools, playlist tools.
   A ação principal (generate links) está do outro lado, embaixo da lista.
3. Não entende o que aconteceu quando falha. Depende do debug console no rodapé.

### 2.3 Ação primária

**Colar o link da playlist e carregar.** Depois disso, **gerar os links**.

Essas duas são as únicas ações que 90% dos usuários vão fazer. Todo o resto
(exclusões, já possuídas, admin, download, export) é secundário e deve estar
visualmente subordinado.

### 2.4 O inviolável

Nada disso pode mudar de comportamento sem decisão explícita do usuário. **Edição
livre:** qualquer arquivo pode ser lido e editado (incluindo todo o `assets/js/`);
o que se preserva é o contrato, não o arquivo congelado.

- os **fluxos**: público (jina), admin (youtube api),
  agente local de download — continuam funcionando
- o **admin gate** (md5 + `showCustomModal`) em `extractor.js`
- os **helpers globais** de `core.js`: `mostrarToast`, `fetchWithTimeout`,
  `showCustomModal`, `escapeHtml`, `sanitizeFileName`, `copyText`
- as **chaves de storage** em `window.EBASS_STORAGE`
- os **3 estados**: vazio, carregando (`.zb-progress`), resultado
- `prefers-reduced-motion`

### 2.5 O negociável

- ordem, agrupamento e posição dos cards
- densidade e hierarquia tipográfica
- rótulos visíveis (mas ver regra de strings abaixo)
- o debug console: pode virar painel colapsável, mas não pode desaparecer
- cor de destaque, se o contraste AA for mantido

### 2.6 O que mata o produto

Não introduzir, em nenhuma hipótese:

- cadastro, login de usuário, conta
- backend, servidor, banco de dados
- bundler, framework, TypeScript, dependência npm
- player de áudio embutido
- integração com a API do Spotify (o link é colado, não autenticado)
- qualquer feature que não exista hoje no código

---

## 3. Direção do redesenho — UI inteiramente nova

**Toda a superfície visível é refeita.** Não é um ajuste do layout atual: é uma cara
nova. O que sobrevive é a funcionalidade, a finalidade, a utilidade e as opções de
configuração. O que morre é tudo que o usuário vê.

Concretamente, refaça do zero:

- `index.html` inteiro — a marcação, a ordem, o agrupamento, os rótulos
- `assets/css/app.css` inteiro — o layout, a densidade, a hierarquia
- `assets/css/components.css` — substituído por um sistema de componentes próprio
- `assets/css/base.css` — substituído (os tokens podem manter nome, não valor)

O que muda de papel:

- `assets/js/extractor.js`, `assets/js/download.js`, `assets/js/core.js`,
  `assets/js/config.js` — **editáveis**, com estas condições:
  - os **fluxos** continuam funcionando (público, admin, agente)
  - os **helpers globais** de `core.js` e as **chaves de `EBASS_STORAGE`**
    mantêm a assinatura
  - `config.js` continua fonte única das chaves e URLs
  - edição por diff, não por reescrita cega: 84 KB não se reescreve "de memória"
- os **53 IDs** e os `onclick` inline — são a ponte entre HTML e JS. Podem ser
  alterados, mas só junto: id novo no HTML exige a referência correspondente no JS,
  e vice-versa. Editar um lado só quebra em silêncio.

Reescrever a UI mantendo os IDs é a operação inteira: o HTML pode mudar de ordem,
de hierarquia, de conteúdo ao redor. Se um `id` precisar mudar, o HTML e o JS mudam
no mesmo commit — o verificador da seção 3.2 pega qualquer ponta solta.

### 3.0 O que conta como "mesma funcionalidade"

Antes de remover qualquer coisa da tela, responda: existe código que depende disso?

- Se sim, o elemento **permanece**, mesmo que escondido, com outro rótulo ou em outro
  lugar.
- Se não, e for puramente decorativo, pode sair.
- Na dúvida, mantém.

Tudo que é configurável hoje continua configurável: resultados por busca, delay,
buscas paralelas, lote de download, timeout, cookies do navegador, navegador de
cookies, auto-download, sufixo de query, uso da api oficial, auto-pick, palavras
excluídas, chave jina, filtro de já possuídas, seleção em massa, export em 4 formatos,
modo manual removido, gate de admin, console de debug, escolha da pasta de download.

### 3.1 Direção visual — a cara nova

Não repita o neo-brutalism do zarbig. É uma ferramenta nova, com identidade própria.

Direção: **console de instrumento musical**. Não um painel de administração, não uma
landing page. A referência mental é um equipamento de áudio: display escuro, tipografia
técnica e condensada, números que se leem de longe, indicadores que acendem.

Regras:

- **densidade alta no resultado, calma no início.** A tela inicial é quase vazia: uma
  entrada, uma ação. A tela de resultado é densa e informativa.
- **cor com função, não decoração.** Um accent que só marca o que importa (ação
  primária, estado ativo, falha). Nada de cor ambiente.
- **estado visível sem ler.** Cada faixa comunica seu estado por forma e cor, não só
  por texto.
- **tipografia técnica.** Monospace para dados (título, artista, link, contadores).
  Contraste forte entre rótulo e valor.
- **bordas duras, zero blur.** Sombra sólida ou nenhuma. Cantos retos.
- **movimento só como feedback.** 75-150ms, linear ou ease-out, nunca acima de 200ms.
  Sem bounce. `prefers-reduced-motion` respeitado.

Proibido:

- replicar o CSS do zarbig por inércia (copiar valores porque já estão lá)
- gradiente suave, glassmorphism, sombra com blur, canto arredondado macio
- ícone decorativo sem função
- texto explicativo longo na interface


### 3.2 Contrato com o JS — o inventário

Este inventário foi extraído dos três arquivos JS. É a lista fechada do que a UI nova
**obriga-se** a fornecer. Nada aqui pode faltar.

#### IDs lidos por `getElementById` (56)

Estáticos, existem no HTML:

```
main                          url                           btnClearUrl
pTitle                        status                        selCount
busca                         lista                         trackToolbar
btnOnlySelected               btnYt                         btnDl
btnDlFolder                   dlFolderInfo                  chkYtMusic
resCard                       toastContainer                debugLog
agentCard                     agentStatus                   btnAgentToggle
agentBody                     agentTokenInput               btnPasteToken
btnConnectAgent               agentHelp                     btnAdminToggle
adminCard                     ytApiKeyInput                 cfgMaxResults
cfgDelay                      cfgSearchWorkers              cfgDlBatch
cfgDlTimeout                  cfgDlCookies                  cfgAutoDownload
cfgDlBrowser                  cfgSuffix                     cfgUseApi
cfgAutoPick                   toolsCard                     exclusionInput
scanFolderInput               ownedPillsBox                 ownedCount
btnExportToggle               exportBox

jinaApiKeyInput               cfgExcludeKeywords            kwPillsBox

zbProgress                    zbProgressLabel               zbProgressInfo
zbProgressTrack               zbProgressFill
```

Gerados em runtime pelo JS (não escreva no HTML, mas o CSS precisa existir):

```
btnClearUrl        (botão x do campo de url, criado em extractor.js)
adminBgPick        (widget de gradiente criado por core.js)
dl-badge-<trackId> (badge de download por linha)
track-<trackId>    (linha da lista de faixas)
```

**Contagem verificada:** 55 IDs lidos pelo JS, 4 gerados em runtime (`btnClearUrl`,
`adminBgPick`, `dl-badge-`, `track-`), **51 estáticos** que o HTML precisa conter. O
`index.html` tem exatamente esses 51 — o modo manual (`manualBox`, `htmlManual`) foi
removido; a carga da playlist é sempre pela API pública do spotify.



#### Seletores CSS que o JS consulta (25)

Estes nomes são contrato entre CSS e JS. O CSS pode estilizar como quiser; renomear
um deles é permitido desde que o JS que o consulta mude no mesmo commit:

```
main                    .app-header           .col-controls
.stretch-results        .badges-container     .custom-modal-card
.pill                   .zarbig-opt-item      .is-active
.is-min                 .is-online            .is-unsupported
.show                   #adminBgPick          #adminBgMin
#adminBgReset           #modalInput           #modalBtnConfirm
#modalBtnCancel         #zbModalInput         #zbModalConfirm
#zbModalCancel          #zbModalCheck         [aria-controls=...]
```

Os `#zbModal*` e `#modal*` são criados por `showCustomModal` em `core.js`. O CSS novo
precisa estilizar essas classes, senão o modal aparece sem estilo.

#### `onclick` inline que o HTML precisa manter

Cada botão carrega seu handler no atributo. Ao reescrever a marcação, o `onclick`
viaja junto com o `id`. A lista completa está no `index.html` atual — leia antes de
reescrever e confira um por um:

```
extrair  toggleBox  limparCacheLinks
kwKeydown  kwPaste  kwCommitInput  salvarJinaKey  limparJinaKey
toggleAgentBody  colarTokenAgente  conectarAgente  toggleAdminMode
salvarYtKey  limparYtKey  alternarUsoApi  salvarAdminCfg
escanearPasta  aplicarFiltroExclusao  onPastaSelecionada
selecionarFalhas  inverterSelecao
retentarFalhas  resetarLinks  rechecarKeywords
copiarTudo  baixarCsv  copiarApenasLinks  baixarTxt  toggleExport
ownedKeydown  ownedPaste  ownedCommitInput
render  toggleSomenteMarcadas  selecionarTodas  buscarLinksYoutube
iniciarDownload  escolherPastaDownload  copiarLog  limparLog  salvarUrlPlaylist
```

#### Funções globais com clique programático

`download.js` e `core.js` chamam estas por nome. Se você mover um botão, o handler
continua o mesmo:

```
iniciarDownload  escolherPastaDownload  toggleAgentBody  setAgenteAberto
conectarAgente  salvarTokenAgente  colarTokenAgente
```

#### Regras de execução

1. **Nunca renomeie um ID ou uma das 25 classes fixas sozinho.** Um rename esquecido
   quebra a ferramenta em silêncio — sem erro de console. Renomear é permitido desde
   que HTML **e** JS mudem no mesmo commit.
2. `extractor.js` tem 84 KB: edite por diff. Não reescreva o arquivo inteiro de uma
   vez, nem "de memória" — perde função e comentário.
3. **Nunca remova um comentário existente** que não seja parte da alteração.
4. Preserve `config.js` como fonte única das chaves e URLs.
5. Zero dependência nova. Phosphor e blueimp-md5 via CDN continuam.
6. Ao terminar, rode o verificador: ele confere que todo `id` que o JS lê existe no
   HTML e que os handlers inline têm função correspondente.


```js
// confere que a UI nova nao perdeu nenhum contrato com o JS
const fs = require('fs');
const html = fs.readFileSync('index.html', 'utf8');
const statics = new Set([...html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]));
const js = ['assets/js/extractor.js', 'assets/js/download.js', 'assets/js/core.js']
  .map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const need = [...new Set([...js.matchAll(/getElementById\(\s*['"`]([A-Za-z0-9_-]+)/g)]
  .map((m) => m[1]))].filter((i) => !['track-', 'dl-badge-', 'adminBgPick', 'btnClearUrl'].includes(i));
const missing = need.filter((i) => !statics.has(i));
console.log(missing.length ? 'MISSING: ' + missing.join(', ') : 'OK: all ' + need.length + ' ids present');
```

Saída esperada: `OK: all 52 ids present`.



---

## 4. Trabalho a fazer nesta pasta

### 4.1 Redesenho

Aplicar a seção 3. A UI é escrita do zero: `index.html`, `base.css`,
`components.css` e `app.css` novos. O JS é editável quando a UI nova exigir —
o contrato de comportamento da seção 2.4 continua valendo.

Ordem de execução:

1. Auditar `extractor.js` e `download.js` para descobrir **toda** classe CSS e todo
   `id`/`getElementById` que o JS toca. Nada pode quebrar.
2. Inventariar os 53 IDs: qual elemento, qual handler, qual função.
3. Escrever a marcação nova preservando os 53 IDs.
4. Escrever os tokens e o sistema de componentes novos.
5. Escrever o layout novo.
6. Testar no browser: fluxo público, estados vazio/carregando/resultado, mobile.

Regra de ouro: um ID que some quebra a ferramenta em silêncio. O teste final confere
que os 53 existem no DOM depois de tudo escrito.


### 4.2 Repositório e publicação

Independente do zarbig. Sem remote compartilhado, sem submodule.

1. `git init`
2. `.gitignore` já existe: nunca commitar `.env`, `repomix-output.xml`, cache,
   `node_modules`
3. `README.md` já existe descrevendo o produto
4. GitHub Pages: branch `main`, raiz `/`. O site é 100% estático, funciona direto.
5. No Pages o `index.html` é servido na raiz, então os paths relativos `assets/...`
   continuam válidos. Não use caminho absoluto (`/assets/...`).

---

## 5. Contexto de ferramentas

- `impeccable` (skill global) pode ser usado para `polish`, `critique` e `audit` em
  **modo leitura**. Não usar `bolder` nem `delight` — vão escapar do neo-brutalism.
- `web-design-guidelines` (skill global) serve para revisão de acessibilidade, mas
  ignore as regras dele sobre cantos arredondados e sombras suaves.
- Browser local para validar visual: `node 'C:\Users\User\cl-tools\pw\play.mjs'`.
- Ao terminar qualquer alteração: abrir a página, exercitar o fluxo público e
  confirmar que o console não tem erro.

---

## 6. Pendências conhecidas

### 6.1 link do agente aponta para o repo do zarbig

`index.html` linha 85, o botão `download agent (.zip)`:

```
https://github.com/getoledo-co/zarbig/releases/latest/download/zarbig-yt-agent.zip
```

O binário do agente (`agent/agent.py`, `agent/start.bat` no zarbig) **não foi copiado**
nesta pasta. Então hoje o link funciona, mas busca um release do repositório do zarbig —
o único vínculo que sobrou, e é só uma URL.

Decidir quando o repo do eBass existir:

- republicar o agente como release do eBass e trocar a URL em `config.js`
  (`agentZipUrl`) e no `index.html`
- ou manter o link apontando para o zarbig de forma consciente
- ou esconder o card do agente até o release existir

A URL está duplicada em `config.js` (`agentZipUrl`) e no HTML. O HTML é o que vale hoje;
unificar as duas é parte do redesenho.

### 6.2 o agente não está nesta pasta

Se o download for parte do produto, `agent/agent.py` e `agent/start.bat` precisam ser
trazidos do zarbig e publicados como release. Combine antes.

---

## 7. Primeira coisa a fazer ao abrir esta pasta

Não escreva código de UI sem antes ter o inventário do passo 4.1 item 1 e 2.

Responda:

1. Confirma ou discorda de cada item da seção 2?
2. A direção visual da seção 3.1 está certa?
3. Há acesso ao repositório GitHub para onde publicar? Se não, o item 4.2 fica
   pendente e o trabalho para no redesenho local.

Depois disso, siga direto para o redesenho. Não peça aprovação intermediária a cada
arquivo: entregue a UI completa e valide no browser.



