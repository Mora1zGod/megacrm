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

## Pendente para ir para produção

* Escolher o provedor de TEF (contrato com SiTef/PayGo/Getnet) e homologar com a adquirente.
* Implementar o agente seguindo este contrato (sugestão: .NET ou Node empacotado, serviço do Windows, auto-início).
* Testar no caixa: aprovar, negar, cancelar no pinpad, estornar pelo CRM, queda de internet no meio da transação.
