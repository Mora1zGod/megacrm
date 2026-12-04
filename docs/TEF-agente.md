# Agente TEF do PDV (pinpad no computador do caixa)

O PDV do CRM (`/pdv`) roda no navegador. O navegador não fala com pinpad nem com a rede da adquirente, então
cada computador de caixa com TEF roda um **agente local** — um programa pequeno (Windows, serviço ou app na bandeja)
que recebe o pedido do CRM em `http://127.0.0.1:7171` e conversa com o pinpad pela biblioteca do provedor de TEF
(ex.: **SiTef** `CliSiTef`, **PayGo** `PGWebLib`, **Scope**, ou o SDK da Getnet/adquirente).

Nada de dado do cartão passa pelo CRM: número, senha e chip ficam entre o pinpad, a biblioteca do TEF e a adquirente.
O CRM só recebe **aprovado/negado + NSU + autorização + bandeira + comprovante** e grava junto da venda (`pdv_payments`).

```
Navegador (CRM /pdv)  ──HTTP local──▶  Agente TEF (127.0.0.1:7171)  ──DLL/SDK──▶  Pinpad + provedor TEF  ──▶  Adquirente
        ▲                                         │
        └────────── NSU / autorização ◀───────────┘
        │
        └──▶ pdv_sale_create (Supabase)  — só grava a venda com o NSU aprovado
```

## Ligar no CRM

1. Instalar e abrir o agente no computador do caixa (ele gera um **token de pareamento**).
2. CRM → Parque → PDV → Configurações → TEF: marcar "Usar TEF", conferir o endereço (`http://127.0.0.1:7171`),
   colar o token **neste computador** e clicar em "Salvar token e testar agente" (chama `/v1/status`).
3. No caixa aparecem as formas "TEF · débito" e "TEF · crédito" (crédito com parcelas 1x–12x).

O token fica só no navegador daquele computador (`localStorage megacrm_tef_token`); cada caixa tem o seu.

## Contrato HTTP do agente (v1)

Todas as respostas em JSON. Toda chamada traz o cabeçalho `X-PDV-Token: <token de pareamento>`; sem ele ou errado → `401`.

### `GET /v1/status`
```json
{ "ok": true, "version": "1.0.0", "pinpad": "conectado", "acquirer": "SiTef" }
```

### `POST /v1/payment`
Pedido (valor em centavos; `reference` é único por tentativa e vai para o comprovante/conciliação):
```json
{ "amount_cents": 15700, "type": "credito", "installments": 3, "reference": "PDV-1a2b3c4d-lx9k2" }
```
Resposta (aprovada):
```json
{ "approved": true, "nsu": "123456", "auth": "A1B2C3", "brand": "VISA", "installments": 3,
  "receipt_customer": "…via do cliente…", "receipt_merchant": "…via do estabelecimento…" }
```
Resposta (negada / cancelada no pinpad): `{ "approved": false, "message": "Saldo insuficiente" }`

O CRM espera até **180 s** (cliente digitando a senha). O agente deve responder só depois que a transação terminar
no pinpad (aprovada, negada ou cancelada pelo operador).

### `POST /v1/cancel`
Estorno/desfazimento da transação aprovada:
```json
{ "nsu": "123456", "amount_cents": 15700, "reference": "PDV-1a2b3c4d-lx9k2" }
```
Resposta: `{ "ok": true }` ou `{ "ok": false, "message": "…" }`.

O CRM chama o `cancel` sozinho quando:
* o operador tira um pagamento TEF já aprovado da lista antes de finalizar;
* a venda **não grava** no banco depois do TEF aprovado (ex.: caixa fechado por outro, lotação do Day Use) — se o
  estorno automático falhar, a tela mostra o NSU para estornar no pinpad.

Cancelar uma venda já gravada (PDV → Vendas, `pdv.manage`) **não** estorna o TEF: o operador faz o estorno no pinpad
(função administrativa do provedor) com o NSU que aparece na venda.

### Confirmação (2ª perna do TEF)
Provedores como SiTef/PayGo exigem **confirmar** a transação depois de imprimir o comprovante; sem confirmação ela é
desfeita automaticamente. Recomendação: o agente confirma logo ao devolver `approved: true` (o CRM já pede o `cancel`
se a venda não gravar). Se o provedor exigir confirmação só depois da venda gravada, incluir `POST /v1/confirm { nsu }`
— o PDV pode chamar depois do `pdv_sale_create` (ponto único em `PdvCaixa.tsx → PaymentDialog.finish`).

## Segurança do agente

* Escutar **só** em `127.0.0.1` (nunca `0.0.0.0`).
* CORS: `Access-Control-Allow-Origin: https://crm.amaipark.com` (e o domínio de teste, se houver) — nunca `*`.
* Responder ao preflight com `Access-Control-Allow-Private-Network: true`, `Access-Control-Allow-Headers: Content-Type, X-PDV-Token`
  (Chrome exige isso para uma página https chamar o `127.0.0.1`).
* Exigir o `X-PDV-Token` em todas as rotas; comparar em tempo constante.
* Não gravar número de cartão nem trilha; log só com NSU, valor, bandeira e resultado.
* Uma transação por vez (fila): segundo `/v1/payment` enquanto outro está no pinpad → `409`.

## Implementação pronta: Getcard / Scope "Gerenciador Troca de Arquivos" (`tools/tef-agent/`)

Feita em cima do manual "Troca de Arquivos — Especificação Técnica v1.00 (29/06/2026)" (suporte: tef@getcard.com.br).

* `agent.js` (Node 18+, sem dependências) + `iniciar.bat` (com janela, para teste) + `iniciar-com-windows.bat` → `iniciar-oculto.vbs` → `bandeja.ps1` (sem janela: ícone perto do relógio com Copiar token / Ver registro / Reiniciar, vigia que reabre o agente, sem "Sair"). Na 1ª execução cria `config.json` com o **token** (colar no CRM) e a pasta
  `C:\TEF_DIAL`. Escuta só em 127.0.0.1:7171; CORS só para `https://crm.amaipark.com`; responde ao preflight do Chrome (Private Network).
* Mapeamento: `/v1/status` → **ATV** (espera `Resp\intpos.sts` até 7 s) · `/v1/payment` → **CRT** (003-000 valor em centavos, 004-000=0,
  731-000 crédito 1/débito 2, 732-000 à vista 1 / parcelado pelo estabelecimento 3 + 018-000 parcelas, 749-000=1 cartão, 716/733/735/736/738/706)
  e espera `Resp\intpos.001` sem limite · `/v1/confirm` → **CNF** · `/v1/cancel` → **NCN** se a transação ainda está pendente ou **CNC**
  (cancelamento com NSU/aut./data/hora/código de controle da original) se já foi confirmada.
* Regras do manual seguidas: grava `intpos.tmp` + flush + renomeia; apaga a pasta Resp antes de cada pedido e depois de ler; confere o 001-000;
  no máximo 4 leituras por segundo; nova tentativa de leitura quando o antivírus segura o arquivo; 1 operação por vez; estado em disco
  (`state.json`) para queda de energia; antes de um CRT novo a anterior pendente é confirmada (venda com vários cartões, item 5.8).
* No CRM: a venda só grava com o NSU aprovado; gravou → CNF; não gravou → NCN automático. Ao abrir o caixa, se o agente tiver um TEF aprovado
  sem confirmação, aparece o aviso "A venda existe — confirmar / Não existe — desfazer" (o operador decide olhando as vendas, nunca o sistema sozinho).
* Comprovantes: as vias do cliente (713-xxx, ou 029-xxx via única) e do estabelecimento (715-xxx) saem na térmica junto da venda.

Pontos a combinar com a Getcard na homologação: valor do **706-000** (capacidades da automação — fica em `config.json`), código de
certificação **738-000**, e se exigem confirmar só DEPOIS da impressão (hoje o CNF vai quando a venda grava; a impressão é pelo navegador e
não devolve "sucesso/falha" — se exigirem, o PDV passa a perguntar "imprimiu certo?" antes do CNF).

## Pendente para ir para produção

* Escolher o provedor de TEF (contrato com SiTef/PayGo/Getnet) e homologar com a adquirente.
* Implementar o agente seguindo este contrato (sugestão: .NET ou Node empacotado, serviço do Windows, auto-início).
* Testar no caixa: aprovar, negar, cancelar no pinpad, estornar pelo CRM, queda de internet no meio da transação.

## Impressora térmica pelo mesmo agente (v1.1.0, 03/12/2026)

O agente do caixa também imprime **direto** na térmica: o PDV converte cada comprovante (o mesmo HTML de `receipts.ts`) em
ESC/POS (`src/app/routes/pdv/escpos.ts`: texto nativo PC850, QR nativo `GS ( k`, faixa invertida, letra 2x/3x, fonte B nos textos
legais, logo em bitmap, corte `GS V 66` por página) e manda para o agente, que grava em RAW no spooler do Windows (`imprimir.ps1`,
winspool `WritePrinter`, tipo RAW — não passa pelo driver gráfico, então brilho/meio-tom do driver não importam).

* `GET /v1/info` → `{ ok, version, printer, windows }` (não toca no TEF)
* `GET /v1/printers` → `{ printers[], selected, default }` (impressoras instaladas no Windows)
* `POST /v1/printer { name }` → grava a impressora em `config.json` **deste computador**
* `POST /v1/print { data_b64 }` → imprime (um trabalho por vez; até 2 MB)

A impressora é do COMPUTADOR, não do usuário: qualquer pessoa que entrar no CRM naquele caixa imprime nela. O modo ("agente" ou
"navegador") e a bobina ficam no navegador do computador (`megacrm_pdv_printmode`, `megacrm_pdv_paper`). Se o agente falhar, o PDV
avisa e abre a impressão pelo navegador. Instalação: Node.js LTS + pasta `tools/tef-agent` em `C:\AMAI\agente`, `iniciar.bat`
(mostra o token) e `iniciar-com-windows.bat` (abre sozinho com o Windows).
