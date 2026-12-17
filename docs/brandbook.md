# LaCalle Brand System V1.1 — aplicação no LaCalle Finance

O documento normativo é o **LaCalle Brand System V1.1**, em PDF — o mesmo que
`Life/docs/brandbook.md` aplica ao LaCalle Life. Este arquivo não o substitui
e não o resume: ele registra **como o Finance o aplica**, onde a aplicação
diverge (por peculiaridade própria do produto, não por descuido), e o que
ainda falta verificar.

Quando este arquivo e o brandbook discordarem, o brandbook vence — pág. 2.
Onde o Finance e o Life leem a mesma regra de formas diferentes e as duas são
defensáveis, isto fica registrado aqui e lá, para que uma auditoria futura
encontre a razão, não uma inconsistência.

O contrato técnico vive em `src/lib/theme.js`, com o contraste aferido em
`src/lib/tokens.test.js` — o mesmo método do `tokens.test.ts` do Life, lendo
os valores de produção em vez de duplicá-los no teste.

---

## Onde a marca vive

| Arquivo | Papel |
| --- | --- |
| `src/components/LogoSymbol.jsx` | O símbolo oficial (Proposta 01), traçado do raster do PDF — mesma ressalva do Life: não existe vetor oficial ainda, e o comentário do arquivo já cita a pág. 51 sobre isso. `fill="currentColor"`, nunca recolorido no acento. |
| `src/lib/theme.js` | Todos os tokens de cor, raio, sombra e motion, com a razão de cada valor comentada inline. |
| `src/lib/tokens.test.js` | Contraste de cada token e de cada opção de `PALETTES` contra WCAG 2.2. |
| `src/components/ui.jsx` | Componentes compartilhados: `Card`, `Btn`, `BtnGhost`, `StatTile`, `Modal`, contagem animada. |
| `src/components/AuthScreen.jsx` | Login/cadastro — formulário simples, sem copy de marketing. |

---

## As divergências

### 1. O acento não é único — é escolhido pela pessoa no perfil

**Atualizado em 17/12/2026:** a cor do Finance é o **azul real `#4169E1`**, padrão de conta
nova, da tela de login e de `BRAND` em `theme.js` (texto da marca). Substitui o Gold que o Brand
System V2 tinha fixado em 10/09/2026, e diverge dele. As cores do Perfil continuam **como
personalização por conta**, não como identidade do produto:

A pág. 19 do Brand System atribui um acento fixo por submarca. O Finance tem
oito (`PALETTES` em `theme.js`: Azul real, Gold, Azul, Teal, Roxo, Rosa,
Laranja, Verde), e a pessoa escolhe qual usa no próprio perfil — Azul real é o
padrão pra conta nova — `AccentContext` expõe o valor corrente para `Btn` e
qualquer componente que precise dele.

**Por que a divergência existe e fica:** o Finance é uma ferramenta
compartilhada dentro de uma relação/família — mais de uma pessoa usa a mesma
lógica de produto em contas diferentes — e a cor de destaque é o jeito mais
simples de cada uma reconhecer a própria conta à distância, sem depender de
nome ou avatar. Isto não é "o acento virou decoração": continua havendo só
**um** acento ativo por vez, na mesma proporção de escassez que a pág. 20
pede — o que muda é qual dos oito ele é.

**O que isto exige, e já está feito:** cada uma das oito opções precisa
sustentar 4,5:1 como rótulo de botão (Ink ou branco por cima, o que `onAccent` escolher), exatamente como o
acento único do Life precisa. `tokens.test.js` lê `PALETTES` direto do código
— igual a como lê os tokens de `theme.js` — e testa todas, não só a
padrão. Uma oitava opção que alguém adicionar sem medir quebra o
build sozinha.

Nota: **Verde (`#34D399`) é uma das oito opções.** Ele coincide com o acento
do Life. Não é um problema — Finance e Life não aparecem lado a lado na
mesma tela — mas vale saber que "verde LaCalle" deixou de identificar um
produto específico assim que virou uma cor escolhível aqui.

### 2. A tinta sobre o acento é Ink (`BG`), não branco — mesma razão do Life

Documentado no próprio código (`ui.jsx`, comentário acima de `Btn`): branco
sobre qualquer um dos seis acentos mede entre ~2,8:1 e ~3,7:1, abaixo dos
4,5:1 que a pág. 48 exige. Ink passa em todos com folga. É a mesma
divergência 1 do Life (pág. 25), independente — encontrada e corrigida no
Finance sem referência cruzada ao Life na hora, o que é um bom sinal: as duas
aplicações convergiram sozinhas na mesma leitura da pág. 48.

### 3. Texto terciário precisa ser opaco, não translúcido — BUG-04

`TX3` (labels, estados vazios, cabeçalhos de seção) era `TX2` com alfa 0,68.
Medido, isso caía para ~3,68–4,06:1 nas superfícies reais — abaixo do
mínimo. Trocado por `#848C96`, um cinza opaco calibrado para ficar
visivelmente mais apagado que `TX2` e ainda assim passar de 4,5:1 nas três
superfícies (`BG`, `CARD`, `C2`). `tokens.test.js` também prova que a
hierarquia `TX > TX2 > TX3` continua em luminância, não só em contraste —
sem isso, a correção de acessibilidade poderia ter achatado a hierarquia
visual que ela deveria preservar.

### 4. Modo claro: segue o sistema — desde 24/11/2026

Até 24/11/2026 o Finance era só escuro. Num teste de uso pediram tema claro
(quem usa de dia, na rua), e o Pedro aprovou. Agora o app segue o
`prefers-color-scheme` do sistema:

- As cores dos dois temas ficam em `src/lib/palette.js`. O escuro é o de
  sempre. O claro é o do LaCalle Life no claro (canvas `#E2E7ED`, cartão
  branco, Ink `#111111`, bordas `#C2C9D2`/`#76808D`, e os tons "-text" de
  sucesso, aviso e erro), para as duas apps falarem a mesma língua.
- O azul de texto e da marca no claro é `#2C4BB5` (no escuro, `#7292F5`). O botão principal
  continua no accent escolhido, com o rótulo que `onAccent` escolher nos dois temas.
- O tema é escolhido quando o app abre; trocar o tema do sistema com o app
  aberto só vale na próxima abertura (os ícones e gráficos SVG recebem cor
  por atributo, que não aceita `var()`).
- `tokens.test.js` confere o contraste dos dois temas, e
  `tema-claro.browser.test.jsx` passa o axe nas telas principais em claro.

### 5. Duração de contagem animada — feito, 18/09/2026

`useCountUp` (`ui.jsx`) e o segundo call site em `HeroNumberAnimated`
passavam `520`/`650` soltos, nenhum nomeado. O tier `--duration-data: 550ms`
do Life foi ratificado; portado para o Finance como `DUR_DATA=550` em
`theme.js`, e os dois call sites migrados para ele.

### 6. Duas peças novas do Motion System do Life — portadas, 18/09/2026

O LaCalle Life ganhou duas decisões de motion na leva de sessões de
17-18/09/2026 (`Life/docs/brandbook.md`). As duas foram portadas para o
Finance nesta entrega.

**Bounce na transição de aba.** O Finance não tem "page transition" no
sentido do Life — é uma página só, com estado de aba (`setTab`), não
navegação de rota. O candidato natural era aplicar o bounce à entrada do
`TabPanel` ativo, não a cada card dentro dele, e foi isso que ficou:
`TabPanel` (`ui.jsx`) ganhou a classe `tab-panel-enter`, que reaproveita o
keyframe `fadeIn` já existente com `DUR_PAGE=900ms`/`EASE_BOUNCE` (ambos em
`theme.js`) no lugar do `EASE_OUT` padrão — como cada aba é renderizada
condicionalmente (`{tab==="x"&&<TabPanel>}`), o `TabPanel` remonta a cada
troca e a animação toca de novo, igual à entrada de página do Life.

**Encolher no toque, universal — feito.** O Finance tinha duas regras
divergentes: `button:active:not(:disabled){transform:scale(0.97)}`
(`LacalleFinance.jsx`, global no app) e `.wl-btn:active{transform:scale(0.98)}`
(`AuthScreen.jsx`, só login/cadastro) — porque a tela de login roda antes do
`<style>` global do app montar. As duas foram unificadas em `PRESS_SCALE=0.95`
(`theme.js`), igual ao Life. Não há aqui equivalente a "todo link": o Finance
não navega por `<a>` internamente, é tudo estado de aba; a única superfície de
`<a>` real é o link externo de `LinkifiedText` nas notas, sem regra de escala
própria — mesma lacuna que já existia, não introduzida por esta entrega.

---

## QA — o que foi verificado nesta entrega, e o que não foi

Ao contrário do checklist do Life (rodado no navegador, pág. 53, 15/08/2026),
esta primeira versão do brandbook do Finance foi montada por leitura de
código (`theme.js`, `tokens.test.js`, `ui.jsx`, `LacalleFinance.jsx`), não por
medição no navegador nos dois temas e três larguras. Marcar algo como "passa"
sem ter visto a tela seria a mesma auto-declaração que o Life recusa fazer.
Por isso:

### Verificado (por código e teste automatizado)

- [x] Contraste de texto primário/secundário/terciário nas três superfícies
      reais — `tokens.test.js`, 3 pares × 3 níveis
- [x] Contraste do rótulo do botão primário para as seis opções de acento —
      `tokens.test.js`, lendo `PALETTES` do código-fonte
- [x] Tinta Ink sobre o acento, não branco — `Btn` em `ui.jsx`
- [x] Ícones de uma única biblioteca linear (Lucide) — único import em todo
      `LacalleFinance.jsx` e `ui.jsx`
- [x] Símbolo nunca recolorido no acento — `LogoSymbol` usa `currentColor`
- [x] Raios fixos e nomeados (8/12/16/20 — `R_CHIP`/`R_BTN`/`R_CARD`/`R_MODAL`),
      nenhum valor solto encontrado nos componentes lidos
- [x] `prefers-reduced-motion` respeitado — `index.css` força durações a
      120ms, e `useCountUp` também checa a preferência e pula a contagem
- [x] Card sem sombra difusa — `SH_SM` é `0 1px 2px rgba(0,0,0,.32)`,
      elevação equivalente à do Life, calibrada pro fundo escuro

### Verificado no navegador — QA de 10/09/2026, conta real do Pedro em produção

- [x] Único botão primário por tela — passa em Início, Transações, Previstos,
      Parcelas e Metas. As "ações rápidas" da Home (Nova Receita/Despesa/
      Aporte/Resgate/Nova Meta) são um trilho de atalhos de estilo secundário
      (borda + fundo transparente), não cinco primários competindo — só existe
      um botão de preenchimento sólido por tela.
- [ ] **Alvos de toque de 44×44 em mobile — FALHA real, sistemática.** Ver
      achado detalhado abaixo.
- [ ] Grid/breakpoints em largura real de celular — não verificado nesta
      sessão: a janela do navegador não aceitou redimensionar abaixo da
      resolução de desktop neste ambiente. O código tem breakpoints reais
      (`@media(max-width:760px)` troca abas por bottom nav, `560px` e `380px`
      ajustam tipografia/espaçamento) e um comentário próprio (`BUG-08`) já
      documentando a preocupação com 44px na bottom nav — mas isso não foi
      visto renderizado, só lido.
- [x] Os 3 testes de identidade — ver abaixo, agora medidos, não só lidos.

### Achado real: alvos de toque abaixo de 44×44, em quase toda lista

O Finance não tem nenhum equivalente ao utilitário `touch-44` que o Life já
usa (área de toque ampliada por `::after`, sem crescer o ícone visual). Toda
ação de linha é só `padding` em volta do ícone, e o padding não chega nem
nos 24×24 que a pág. 23 aceita fora de ação primária no desktop:

| Onde | Ação | Medido (desktop) |
| --- | --- | --- |
| `TransactionsTab.jsx:95-96` | Editar / Excluir, em toda linha de transação | 22&times;25px |
| Previstos (linha de gasto previsto) | Ignorar mês / Mover pra Metas / Editar / Excluir | 22&times;25px |
| Previstos (linha de gasto previsto) | Marcar como pago / não pago | 24&times;24px |
| Metas (linha de meta) | Transferir / Editar / Excluir | mesmo padrão, 22&times;25px |
| `LacalleFinance.jsx:1745` | "Salvar agora" (retry de sync, cabeçalho) | **11&times;11px** — o pior caso |

Medido com `getBoundingClientRect()` direto no DOM em produção
(lacalle-finance.netlify.app), não estimado. Repete em pelo menos três telas
(Transações, Previstos, Metas), então não é um botão esquecido, é um padrão
sem solução — o Finance nunca ganhou o equivalente ao `touch-44`. Correção
proposta, não implementada ainda: mesma técnica do Life (pseudo-elemento
`::after` com `max(100%, 2.75rem)`), aplicada em CSS puro já que este projeto
não usa Tailwind.

---

## Os três testes de identidade — pág. 52 (medidos em produção, 10/09/2026)

**Teste 01 · logo removida. Passa.** Cards de raio 16 com borda de 1px, hero
único do "Saldo" (ver auditoria abaixo), listas em vez de grade pros dados
secundários — confirmado nas cinco telas.

**Teste 02 · cor removida. Passa, com uma correção já feita mas não publicada.**
A "economia este mês" (`LacalleFinance.jsx`, perto da linha 2284) usava só
cor pra dizer se o resultado do mês foi bom ou ruim — corrigido nesta mesma
sessão com `ArrowUpCircle`/`ArrowDownCircle` ao lado do valor, mesmo ícone já
usado em "Nova Receita"/"Nova Despesa". Ainda não está no ar: o site em
produção (Netlify) reflete o build anterior a esta correção. As cores
"Entradas"/"Saídas" nas listas não entram nessa regra — sempre vêm com o
rótulo de texto ao lado, nunca cor sozinha.

**Teste 03 · motion removido. Passa** — `prefers-reduced-motion` implementado
globalmente (`index.css`) e no hook de contagem (`useCountUp`); nenhuma
informação nova depende só da animação. Não testado com a preferência do SO
ligada de verdade nesta sessão, só confirmado por leitura do código.

---

## Auditoria visual externa — as mesmas duas referências, aplicadas ao Finance (09/09/2026)

Pedro pediu para verificar onde a auditoria feita no Life (duas referências:
um redesign de produto e uma landing institucional) também se aplica aqui.
Resultado, por item:

### Já resolvido, independentemente — vale citar como precedente

**Home consolidada como hero único.** Antes de qualquer referência externa
entrar na conversa, o Finance já tinha feito exatamente o movimento que a
Referência 1 mostrou para o Life: `LacalleFinance.jsx:2265-2283` registra que
"Resumo do mês" + 3 cards de saldo (7 repetições do padrão ícone+número+
legenda antes de qualquer conteúdo real) viraram um card único, em
04-06/09/2026. Ao aplicar a mesma ideia na Home do Life, vale usar esta
consolidação do Finance como o exemplo já validado em produção, não só a
referência externa.

### Aplica, com um gap real a fechar

**Componente de comparação temporal (cor + ícone + texto).** O Finance já
tem `ComparisonBar` (duas barras, média vs. mês atual) e o token
`DATA_COMPARISON`. A "economia este mês", que usava só cor num texto solto
sem ícone, foi corrigida em 10/09/2026 — ver Teste 02 acima. O componente
formal de comparação (nomeado, reutilizável) proposto no `docs/brandbook.md`
do Life segue sem existir nos dois produtos; a correção pontual daqui não o
substitui.

**Duração de contagem sem tier nomeado.** Já registrado na divergência 5
acima; é a mesma pendência, só repetida aqui por completude da auditoria.

### Não se aplica, ou se aplica ao contrário do Life

- **Tema escuro com glow decorativo — rejeitado no Life, aqui é mais sutil e
  aceitável.** O Finance nasceu dark-only (claro só desde 24/11/2026, ver item 4). Dois
  usos de gradiente/glow existem e são **contidos, não ambientais**: o botão
  primário tem `box-shadow: 0 2px 10px accent40` (`ui.jsx:482`, um brilho de
  10px sob o botão, na cor do acento — indica a ação, não decora a página), e
  o card "Quanto você pode gastar" (`LacalleFinance.jsx:2309`) usa um
  gradiente de 14% de opacidade contido dentro do próprio card, não vazando
  para o fundo. Nenhum dos dois é o halo de página inteira que a Referência 1
  do Life propunha e que foi rejeitado — mas é o ponto mais próximo que o
  sistema já tem disso. **Não deixar crescer**: se algum dia um card pedir
  glow mais forte ou um segundo gradiente na mesma tela, é hora de revisar
  contra a mesma regra que rejeitou o halo do Life, não de assumir que "aqui
  já é dark, então vale mais".
- **Landing institucional com criação de conta — invertido em relação ao
  Life.** No Life isso foi rejeitado porque o produto não tem conta. **O
  Finance já tem** (`AuthScreen.jsx`), e hoje é só um formulário funcional,
  sem copy de marketing. Se um dia fizer sentido uma landing para o Finance,
  é aqui — não no Life — que ela teria um produto real para descrever. Não é
  uma recomendação para construir uma agora, só o registro de que a rejeição
  do Life não se transfere ao Finance pela razão oposta.
- **Confetti cotidiano** — nenhum uso encontrado no Finance. A rejeição vale
  igual à do Life, por ser regra de marca (pág. 36), não peculiaridade de um
  produto.
- **Fotografia como dado** — não se aplica; o Finance não tem uma superfície
  equivalente à "refeição registrada" do Life.
- **Nav por pílula segmentada / tela anotada como documentação** — não
  investigado nesta leitura; candidatos a revisão quando o Finance tiver sua
  própria passada de UI, não uma prioridade da auditoria de marca.

---

## Nova cara — a gramática do Life no Finance (04/10/2026)

Implementada a partir do protótipo aprovado, na branch `melhorias-auditoria`.

- **Toda tela abre igual:** `PageHeader` (ícone num quadrado `MUTED`, título,
  uma linha de contexto, ações à direita). Seções fora do card com
  `SectionTitle` em caixa alta pequena.
- **Navegação:** barra lateral de 240px no computador, com dois grupos (Dia a
  dia, Planejamento); no celular, 5 destinos embaixo e o resto no "Mais".
- **Escolhido não é cor cheia com texto branco.** `Segmented` pinta o
  escolhido com a superfície do estado (`SUCCESS_SURFACE`,
  `DANGER_SURFACE`, `accentSurface`) e o texto na cor. Branco sobre verde,
  vermelho ou Gold claros media de 1,67:1 a 2,77:1.
- **Acento escolhido pela pessoa:** texto na cor do acento usa
  `accentText(accent)`, que clareia até 4,75:1 sobre `accentSurface`. Azul,
  roxo e rosa na cor cheia ficavam abaixo de 4,5:1. Isso responde à nota da
  V1.2 abaixo: cada acento escolhível ganha o mesmo tratamento, por fórmula,
  e `tokens.test.js` mede os sete.
- **Formulários em folha** (`Modal align="sheet"`, sobre `<dialog>`), com
  rótulo visível ligado a cada campo. Exclusão de item é em dois toques
  (`useArmed`), com Desfazer no aviso.
- **Totais do topo** (`Totals`): três colunas no computador; no celular o
  primeiro ocupa a linha, porque em três colunas "R$ 1.705,90" já era cortado
  com reticências de 320 a 375px.
- **Gráficos em SVG** (`charts.jsx`): barras sólidas, sem degradê (o
  brandbook reserva degradê para superfície), o mês atual com o valor
  escrito, uma linha de resumo sempre visível e tabela para leitor de tela.
  O recharts saiu (pacote de 1.046 KB para 662 KB).
- **Marca:** a Proposta 02 (`FinanceMark`) no login e nas telas de carga; o
  símbolo antigo fica só no `LaCalleReveal` da marca-mãe.
- **Relatório em PDF** sai em papel branco e texto preto, sem os tokens do
  escuro: é documento, não tela.

---

## Redesign de 17/12/2026: o mesmo padrão do Life

Protótipo aprovado pelo Pedro ("LaCalle Finance · protótipo do redesign"), com uma única
mudança pedida na hora: a cor. O Gold foi testado, o Pedro não gostou, e **o padrão passou a ser o
azul real `#4169E1`** (texto da marca `#7292F5` no escuro e `#2C4BB5` no claro; texto branco sobre o
azul). O Gold continua como opção no Perfil. Valem as regras do "Redesign v2" do brandbook do Life:

- **Base escura** igual à do Life (`palette.js`): fundo `#080B0B`, chrome `#111716` (cabeçalho,
  barra inferior, lateral), cartão `#1A211F`, elevado `#222B28`. O tema claro não mudou.
- **Gradientes** só no topo do fundo (preso à página, não acompanha a rolagem), no botão primário,
  na pílula selecionada, no quadrado dos ícones e nos anéis. **Cartões chapados.** São calculados do
  acento escolhido no Perfil (`accentGradient`, `pillGradient`, `tileGradient`, `topGlow` em
  `theme.js`), então valem em todas as cores do Perfil, não só na padrão.
- **Barra inferior flutuante** (66 de altura, 12 das bordas, cantos de 24), sem `backdrop-filter`.
- **Pílulas** de 32 (`Segmented`), **ícone de página** em quadrado de 44, **Mais como tela**, metas
  com anel de progresso, transações com o ícone da categoria.

## Categorias e gráficos (17/12/2026)

Cada categoria tem um ícone de linha num quadrado com gradiente na cor dela, borda fina e um fio
de luz no topo (`iconTile` em `theme.js`; `CategoryIcon` e `CatTile` em `ui.jsx`). Categoria criada
pela pessoa usa a etiqueta. Figuras 3D foram testadas e recusadas. Os gráficos (barras, área do
patrimônio, barras de categoria e anéis) levam gradiente leve.

## Lacunas conhecidas

- **QA no navegador feito em 10/09/2026** (conta real do Pedro em produção),
  no molde do que o Life já tinha feito em 15/08/2026 — ver seção própria
  acima. Ficou pendente só a largura real de celular (o navegador não
  redimensionou abaixo de desktop neste ambiente) e o teste de
  `prefers-reduced-motion` com a preferência do SO de fato ligada.
- ~~**Alvos de toque abaixo de 44×44 em praticamente toda lista**~~ —
  resolvido. `touch-44` existe em `index.css` e todo botão só de ícone passa
  por `IconButton` (ui.jsx), que já o aplica. Onde havia vários ícones
  colados, as áreas de 44px se sobrepunham e um toque em Editar podia cair em
  Excluir: em Previstos e Metas cada linha ficou com uma ação direta e um
  "..." que abre as outras numa folha (04/10/2026). A largura real de celular
  é medida nos testes de navegador (320, 360, 375, 390 e 414px), não mais
  só lida no código.
- **"Economia este mês" sem ícone** — corrigido no código nesta sessão, ainda
  não publicado no Netlify.
- **`R_BTN`, `R_INPUT`, alturas de controle** não foram conferidos linha a
  linha nesta leitura — só os raios de card/modal, que
  aparecem em `cardStyle`/`Modal` de forma centralizada e fácil de verificar.
  Uma auditoria de controles (botão, input, chip) fica pendente.
- ~~**Motion System do Life ganhou bounce de transição e encolher universal
  no toque, nenhum dos dois portado ainda**~~ — texto desatualizado: os dois
  foram portados em `d6bca30` (ver divergência 6), com `PRESS_SCALE` único
  em `theme.js` no lugar do 0.97 e do 0.98.
- **Seis acentos escolhíveis** é uma decisão de produto que o Brand System
  V1.1 não prevê — não é lacuna do Finance, é lacuna do documento normativo,
  que hoje só descreve um acento fixo por submarca. Candidato a uma nota na
  V1.2 do próprio Brand System: "quando a submarca permite acento
  escolhível pelo usuário, cada opção precisa do mesmo tratamento de
  contraste do acento único."
