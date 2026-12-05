# CLAUDE.md — WhatsApp Hub (AMAI Park)

## Visão geral

Plataforma open source self-hosted de automação WhatsApp. Uma instância
atende **múltiplas organizações totalmente isoladas** (multi-tenant, migrações
`20260810*_mt_*`): criação de templates assistida por IA, aprovação na Meta
via Zernio, disparos em massa por Broadcasts, agente de IA com RAG, inbox em
tempo real com handoff IA ↔ humano, dashboard analítico.

> Para o passo a passo de instalação pelo wizard `/setup`, consultar `README.md`. O `CLAUDE.md` foca
> em *como o código está organizado* e nas regras a respeitar ao alterá-lo.

## Multi-tenancy (organizações)

- **`whatsapp_hub.organizations`** (`id, name, slug, status active|archived`).
  TODAS as tabelas de domínio têm `org_id NOT NULL` (exceto o log
  `webhook_events`, nullable). UNIQUEs são
  org-scoped: `(org_id, phone)`, `(org_id, name)` etc. `app_settings`,
  `ai_agent_config` e `repurchase_config` viraram 1 linha POR ORG.
- **Claims no JWT** (`raw_app_meta_data`, espelhadas por `handle_new_user`):
  `role`, `org_id`, `home_org_id`, `is_super_admin`. Helpers SQL:
  `current_org_id()`, `is_super_admin()`, `current_org_active()`,
  `default_org_id()` (fallback só p/ integrações single-org legadas:
  landing).
- **RLS**: predicado único `org_id = current_org_id() AND current_org_active()`
  + gate de role. Org arquivada = acesso zero (webhooks descartam com 200,
  crons filtram `status='active'`). Super admin NÃO enxerga dados de domínio —
  gerencia orgs no console `/admin` e "entra" numa org via
  `api/admin/switch-org` (troca a claim `org_id` + `refreshSession()`).
- **DEFAULTs de `org_id`**: `current_org_id()` (JWT) nas tabelas de domínio;
  tabelas-filhas têm trigger `_org_from_parent` que herda o org da linha-pai
  (inserts via service role). Edge Functions devem SEMPRE gravar org_id
  explícito em `contacts`/`conversations`.
- **Credenciais POR ORG**: `public.org_settings (org_id, key, value_encrypted)`
  substitui o antigo `public.app_settings` global (mantido como legado).
  `getCredential(orgId, key)` nos dois runtimes; caches keyed por
  `${orgId}:${key}`.
- **Signup só via convite**: `handle_new_user` exige `invited_org_id` +
  `invited_role` no metadata (1º usuário da instância = admin + super admin da
  org padrão `principal`).
- **Canais (números WhatsApp)**: `whatsapp_hub.channels` — N números por org,
  `provider 'zernio'` (accountId oficial) ou `'uazapi'` (server_url + token
  cifrado AES-GCM na linha). `conversations.channel_id` / `campaigns.channel_id`
  carimbam o número; envio resolve contexto via
  `_shared/channels.ts::getSendContextForConversation`. `channels.assigned_member`
  = conversas entrantes daquele número são atribuídas automaticamente ao membro
  (fallback: round-robin da org). `channels.ai_enabled` (default true) = IA por
  número: refina o master switch `ai_agent_config.active_whatsapp` — com false,
  conversa nova nasce e é flipada pelo webhook para `human_active`+`ai_paused`
  via UPDATE (o flip dispara os triggers de handoff: notifica o operador
  vinculado, ou rodízio/fanout se o número não tem dono); `process-ai-message`
  também checa `ai_enabled` para conversas existentes. Cenários: número
  compartilhado da equipe = IA + rodízio; número pessoal de vendedor =
  `assigned_member` + `ai_enabled=false`. Webhook Zernio roteia por `?org=<uuid>` na URL
  (HMAC com o secret da org); webhook UAZAPI por `?secret=<channels.webhook_secret>`.
- **Foto de perfil de lead**: `contacts.profile_pic_url` — só via UAZAPI
  (`POST /chat/details`), refresh best-effort no webhook a cada 7 dias.
  Zernio/Meta não expõem foto de contato; fallback = iniciais.
- **Perfil de membro**: `app_users.display_name/avatar_url` (bucket público
  `whatsapp-hub-avatars`, path `<org_id>/<user_id>.<ext>`); campos sensíveis
  (`role`, `org_id`, `is_super_admin`) protegidos por trigger `_app_users_guard`.
- **Wizard `/setup`**: 3 passos (Preparar → Credenciais core → Bootstrap). As
  chaves de API (Zernio/OpenAI/UAZAPI) são configuradas DEPOIS, dentro do CRM,
  em `/settings` (Credenciais/Canais).

---

## Stack

- **Frontend.** React 18 + Vite + TypeScript + Tailwind CSS v4 + shadcn/ui.
- **Backend.** Supabase Cloud (Postgres, Auth, Realtime, Edge Functions,
  Storage, pgvector).
- **Jobs & Cron.** `pg_cron` + `pg_net` para disparos em batch e follow-ups.
- **API WhatsApp.** Zernio (`https://zernio.com/api/v1`) — intermediário que
  relaya para a Meta Cloud API. Toda comunicação (templates, broadcasts, inbox,
  mídia) passa pelo Zernio; o aluno conecta o WhatsApp no Zernio (Embedded
  Signup) e informa apenas a `ZERNIO_API_KEY`. Webhooks entram assinados com
  `X-Zernio-Signature` (HMAC-SHA256).
- **Embeddings.** OpenAI `text-embedding-3-small` (sempre, independente da
  LLM escolhida).
- **LLMs disponíveis.** OpenAI · Anthropic Claude · Google Gemini. A escolha
  fica na credencial `llm_provider` em `public.app_settings` (definida no
  wizard `/setup` ou em `/settings/credentials`) e é lida em runtime via
  `getCredential`. Não existe env var `LLM_PROVIDER`.
- **Transcrição de áudio.** OpenAI Whisper.
- **Idioma da interface.** Português BR (sem i18n no v1).

---

## Self-Hosted Setup

A instalação de produção é orientada pelo wizard `/setup`. Ele coleta os
tokens de bootstrap, roda migrations, deploya Edge Functions, configura as
envs core na Vercel e persiste credenciais de aplicação criptografadas em
`public.app_settings`.

---

## Schema do banco

Todas as tabelas de aplicação vivem no schema `whatsapp_hub` — projeto
Supabase dedicado, sem outros apps compartilhando a instância.

### Regras de schema

1. Toda tabela de aplicação fica em `whatsapp_hub.*`.
2. Migrations começam com:
   ```sql
   CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
   SET search_path TO whatsapp_hub;
   ```
3. `public` fica reservado para extensions e tipos compartilhados — nunca
   dados de aplicação.
4. Storage buckets prefixados: `whatsapp-hub-*`.
5. PostgREST precisa expor o schema (ver `README.md` passo 4).

### Padrão de queries no frontend

```ts
const { data } = await supabase
  .schema('whatsapp_hub')
  .from('conversations')
  .select('*');
```

Nunca usar o schema `public` para lógica de aplicação.

---

## Auth & Roles

- Supabase Auth com email/senha.
- Enum `whatsapp_hub.tenant_role` (nome herdado, semântica nova): valores
  permitidos `'admin' | 'operator'`.
- Trigger `whatsapp_hub.handle_new_user` em `auth.users`:
  - Se o convite trouxe `raw_user_meta_data.invited_role` = `'admin'` ou
    `'operator'`, usa esse valor.
  - Caso contrário, conta as linhas em `app_users`. Se zero, o novo usuário
    vira `admin`. Se ≥ 1, vira `operator`.
  - Insere em `app_users (user_id, role, accepted_at = now())`.
  - Espelha a role em `auth.users.raw_app_meta_data.role` para que policies
    possam consultá-la via JWT sem ler `app_users`.
- `app_users` é a tabela de membros da instância (substitui `tenant_members`
  do build SaaS antigo). Desde 13/10/2026: **UNIQUE (user_id, org_id)** — uma linha por organização
  (ver "Várias organizações" abaixo). Toda leitura por `user_id` precisa filtrar `org_id`.
- Policies RLS gateiam por `whatsapp_hub.current_user_role()`:
  - `'admin'` — controla templates, campanhas, knowledge, settings, equipe.
  - `'operator'` — opera inbox + contatos + tags do dia a dia.

---

## Banco de dados (schema `whatsapp_hub`)

### Tabelas centrais

```
app_settings (singleton, id = 1)
├── business_hours        JSONB   ({ mon: {start,end}, tue: ..., ... })
├── out_of_hours_message  TEXT
└── onboarding_completed  BOOLEAN  (mantido como flag de "settings preenchidos")

app_users
├── user_id  UUID  (FK auth.users, UNIQUE)
├── role     ENUM('admin','operator')
├── is_online  BOOLEAN
├── last_seen_at, accepted_at, created_at, invited_at

ai_agent_config  (singleton via UNIQUE INDEX em ((true)))
├── system_prompt TEXT
├── temperature   FLOAT DEFAULT 0.7
├── max_tokens    INT   DEFAULT 1000
├── is_active     BOOLEAN DEFAULT true

contacts
├── id, phone (E.164, UNIQUE), name, email
├── custom_fields JSONB

tags
├── id, name (UNIQUE), color

contact_tags  (N:N contact_id × tag_id)

templates
├── id, name (UNIQUE), category ENUM('marketing','utility','authentication') -- 'service' deprecado (atendimento livre não é template)
├── language DEFAULT 'pt_BR'
├── status ENUM('draft','pending','approved','rejected')
├── meta_template_id, meta_template_status
├── header_type, header_content
├── body, footer
├── buttons   JSONB
├── variables JSONB  (posição → descrição)
├── ai_prompt TEXT   (prompt original do usuário, quando gerado por IA)

campaigns
├── id, name, template_id
├── status ENUM('draft','scheduled','sending','completed','paused','failed')
├── scheduled_at      TIMESTAMPTZ NULL
├── audience_filter   JSONB (tags + custom_fields filters)
├── variable_mapping  JSONB (variável → contact field / CSV column)
├── total_contacts, sent, delivered, read, replied, failed  INT
├── zernio_broadcast_id   (broadcast mais recente que disparou a campanha)

campaign_contacts  (fila de disparo + métricas por contato)
├── id, campaign_id, contact_id
├── status ENUM('pending','sent','delivered','read','replied','failed')
├── error_message
├── sent_at, delivered_at, read_at, replied_at
├── zernio_message_id, zernio_conversation_id, zernio_broadcast_id
├── template_id_override   (per-row, usado por follow-ups)

follow_up_rules
├── trigger_condition ENUM('no_reply')
├── delay_hours INT
├── template_id   (template do follow-up)
├── sequence_order INT
├── is_active BOOLEAN

conversations
├── id, contact_id (UNIQUE)
├── status ENUM('ai_active','human_active','closed')
├── assigned_to UUID, assigned_at
├── ai_paused BOOLEAN DEFAULT false
├── last_message_at, unread_count
├── zernio_conversation_id   (id da conversa 1:1 no Zernio)

messages
├── id, conversation_id
├── direction ENUM('inbound','outbound')
├── sender_type ENUM('contact','ai','operator','system')
├── sender_id UUID (operador, opcional)
├── content_type ENUM('text','image','audio','video','document','template','note')
├── content TEXT, media_url TEXT
├── zernio_message_id, meta_status ENUM('sent','delivered','read','failed')  -- meta_status = status de entrega relayado pelo Zernio
├── is_private_note BOOLEAN DEFAULT false

webhook_events  (idempotência do zernio-webhook)
├── zernio_event_id TEXT PK, event_type, processed_at

knowledge_base
├── id, name, type ENUM('pdf','doc','url')
├── source_url, file_path, file_size_bytes
├── status ENUM('processing','ready','error')

knowledge_chunks
├── id, knowledge_base_id
├── content TEXT, embedding VECTOR(1536)
├── metadata JSONB

notifications
├── id, user_id, type ENUM('new_message','handoff','mention')
├── conversation_id, message_id
├── title, body, is_read
```

### Extensions (schema `public`)

```sql
CREATE EXTENSION IF NOT EXISTS vector;     -- RAG
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- helpers gerais
CREATE EXTENSION IF NOT EXISTS pg_cron;    -- jobs agendados
CREATE EXTENSION IF NOT EXISTS pg_net;     -- HTTP a partir do Postgres
```

### RLS

- Toda tabela de domínio tem RLS habilitado.
- Padrão: `SELECT` aberto a `authenticated`; `INSERT/UPDATE/DELETE` gated por
  `whatsapp_hub.current_user_role()`. Templates / campanhas / knowledge são
  admin-only para escrita; contatos / conversas / mensagens permitem
  operadores + admin.
- `app_settings` e `ai_agent_config` são singletons com escrita admin-only.
- `notifications` filtrada por `user_id = auth.uid()`.

### RPCs notáveis

- `whatsapp_hub.knowledge_search(p_query_embedding vector, p_top_k int)` —
  similarity search (cosine) no corpus, retornando `(id, knowledge_base_id,
  content, similarity)`.
- `whatsapp_hub.current_user_role()` — usado nas policies RLS.

### Credenciais e bootstrap (schema `public`)

Diferente das tabelas de domínio (que vivem em `whatsapp_hub`), o cofre de
credenciais e o estado de bootstrap ficam em `public` por serem infra de
instância, não dados de aplicação. Criadas pela migration
`20260521180500_setup_infra.sql`:

```
public.app_settings              <- SINGLE SOURCE OF TRUTH das credenciais
├── key             text PK       (ex.: zernio_api_key, zernio_account_id, zernio_profile_id, zernio_webhook_secret, zernio_number_info, llm_provider, ...)
├── value_encrypted text          (AES-256-GCM, formato "iv:tag:cipher")
└── updated_at      timestamptz

public._bootstrap_state           <- checkpoints idempotentes do wizard /setup
├── step         text PK          (connection_ok, migrations_done, owner_created, ...)
├── completed_at timestamptz
└── metadata     jsonb            (nunca guarda senha; só user_id/email/count)
```

- **Não confundir** com `whatsapp_hub.app_settings` (o singleton de
  `business_hours` / `out_of_hours_message`). São tabelas distintas, em schemas
  distintos, com propósitos distintos.
- Ambas têm RLS habilitado **sem nenhuma policy** → inacessíveis a `anon` e
  `authenticated`. Só a service role (API Routes Vercel + Edge Functions) lê e
  escreve. O frontend nunca consulta `app_settings` diretamente.
- **Leitura — `getCredential(key)` é o único acessador**, sobre `app_settings`:
  - Node (API Routes): `src/lib/credentials.ts`
    (`encrypt`/`decrypt`/`getCredential`/`setCredential`).
  - Deno (Edge Functions): `_shared/credentials.ts` (decrypt-only + cache 60s).
  - `_shared/tenant-credentials.ts::loadAppCredentials()` é apenas um **wrapper
    tipado** sobre `getCredential` — não é fonte de verdade e não lê env vars.
- **Escrita** só via `api/credentials.ts` (`setCredential`), que valida cada
  valor server-side e exige sessão de owner/admin.
- `CRYPTO_KEY` (env core) decifra os valores; sem ela os dados em
  `app_settings` são irrecuperáveis.

---

## pg_cron jobs

| Job                     | Cadência     | Função                  |
|-------------------------|--------------|-------------------------|
| `wh-dispatch-campaigns` | 30 segundos (só chama com campanha sending/agendada vencida — 20261020090000) | `dispatch-campaign` |
| `check-follow-ups`      | a cada 15min | `check-follow-ups`      |

> 20/10/2026 (`20261020090000_cron_only_when_needed.sql`): `wh-dispatch-campaigns` e `wh-sync-broadcast-status` têm o `WHERE EXISTS` no
> próprio comando do cron — sem campanha, a Edge Function não é chamada (eram ~3.600 chamadas/dia vazias e estouravam o Log Ingestion do
> plano Free). Agendamento novo que chama Edge Function deve nascer assim. `cron-history-cleanup-daily` apaga `cron.job_run_details` > 3 dias.

> O antigo `check-template-status` (polling 5min) foi removido — o status do
> template chega pelo webhook `whatsapp.template.status_updated`.

Os jobs invocam Edge Functions via `pg_net.http_post`. URL do projeto e
service role key vêm de Vault entries (`whatsapp_hub_supabase_url`,
`whatsapp_hub_service_role_key`) seedadas pelo `npm run db:push`.

---

## Funcionalidades

### Templates com IA

1. Operador escolhe categoria (Marketing / Utility / Authentication), descreve
   o objetivo, marca variáveis e tipo de header. ("Service" não é categoria de
   template — atendimento livre é resposta dentro da janela de 24h.)
2. Frontend chama `generate-template`. A função lê o provider de
   `app_settings` (`getCredential('llm_provider')`), monta o prompt e devolve
   o template estruturado.
3. Operador revisa, edita se quiser, e submete. `submit-template` envia ao
   Zernio: `POST /whatsapp/templates` com `{accountId, name,
   category(MARKETING|UTILITY|AUTHENTICATION), language, components}`.
4. O status (`approved` / `rejected`) chega pelo webhook
   `whatsapp.template.status_updated` — sem polling.

### Disparos em massa

1. Selecionar template aprovado.
2. Audiência: tags + filtros custom + upload CSV/XLSX (E.164 + dedup).
3. Mapear variáveis → campos do contato / colunas do CSV.
4. Agendar ou disparar imediatamente.
5. `dispatch-campaign` (cron 30s) lê batch de `campaign_contacts.pending`,
   agrupa por template e cria **Broadcasts** no Zernio (criar → adicionar
   destinatários em lotes de 100 → `send`). Batching, retry e rate-limit ficam
   por conta do Zernio — sem loop de tier/backoff próprio. Grava
   `zernio_broadcast_id` por linha para correlação dos status.
6. `zernio-webhook` ingere statuses (sent / delivered / read / failed) e
   incrementa contadores agregados na campanha.

### Follow-up rules

- Cadeia ordenada por `sequence_order` (1, 2, 3 …).
- `check-follow-ups` (cron 15min) acha `campaign_contacts` cujo status ≠
  `replied` e cujo `sent_at + delay_hours < now()`, e enfileira nova
  mensagem com `template_id_override` apontando ao template do follow-up.
- Resposta do contato em qualquer ponto cancela follow-ups futuros.

### Agente IA + RAG

- Knowledge base aceita PDFs, docs e URLs (até 30MB no total).
- `process-knowledge`: extract → chunk (500 tokens, overlap 50) → embed
  (`text-embedding-3-small`, 1536d) → store em `knowledge_chunks`.
- Mensagem inbound aciona `process-ai-message`:
  1. Gate: conversa não fechada/pausada + `ai_agent_config.is_active` +
     toggle da plataforma (`active_whatsapp`/`active_instagram`) +
     `channels.ai_enabled` do número da conversa (sem `channel_id` = habilitado).
     Se qualquer um falhar, flipa a conversa para `human_active`+`ai_paused`
     (dispara os triggers de handoff) e não responde.
  2. Busca top-5 chunks via `knowledge_search`.
  3. Monta prompt com `system_prompt` (do `ai_agent_config`) + contexto +
     histórico da conversa.
  4. Chama o provider configurado na credencial `llm_provider`.
  5. Envia resposta via Zernio (mensagem 1:1 na inbox, dentro da janela de 24h).
- Handoff: operador clica "Pausar IA" → `conversation.ai_paused = true` →
  triggers do flip false→true: `_on_handoff_autoassign` (round-robin da fila
  `lead_assignment_queue`, só membros `is_online`, apenas se `assigned_to IS
  NULL` e `auto_assign_enabled`) e `_on_handoff_notify` (notifica só o
  responsável; sem responsável, fanout para todos operadores).
- Áudio do contato → `transcribe-audio` baixa o áudio da URL do attachment
  (entregue pelo webhook do Zernio) → Whisper → salva como `content`, mantendo
  `media_url`.

### Inbox

- Layout 3 painéis (lista de conversas, thread, dados do contato).
- Realtime via Supabase Realtime nos canais de `messages` e `conversations`,
  populados pelos webhooks do Zernio (`message.received` + status).
- Mídia do operador: `send-operator-media` publica o arquivo (`hostOutboundMedia`):
  1º Zernio `POST /media/presign` + PUT (documentado; imagem/vídeo/áudio/PDF), 2º Storage
  `whatsapp-hub-media/<org>/enviadas/…` (qualquer tipo; provedor recebe link assinado de 7 dias), 3º `/media/upload-direct`
  (legado, multipart). Máx 25MB; envia com `attachmentUrl`. O upload-direct com corpo binário
  cru passou a falhar com "Invalid multipart form data" em 08/10/2026.
- Notas privadas (`is_private_note = true`) — fundo diferenciado, locais, nunca
  enviadas ao Zernio.
- Atribuição automática, nesta ordem: (1) `channels.assigned_member` do número
  atribui a conversa na chegada (webhook); (2) senão, no handoff, round-robin
  da fila entre operadores com `is_online = true`. Manual nunca é sobrescrito.
- Filtros: status, assigned_to, tags, período.

### Dashboard

- Cards de métricas (mensagens enviadas / entregues / lidas / respondidas,
  com trend %).
- Métricas secundárias: custo por conversa (pricing Meta por categoria + país —
  o Zernio repassa o preço da Meta, zero markup), tempo médio de resposta da IA,
  tempo médio do humano, distribuição de status das conversas.
- Widget de saúde do número (tier / quality / health) via `zernio-number-status`
  (cache de `number-info`).
- Gráficos Recharts: line (volume / dia), bar (taxas por campanha), donut
  (status).

---

## Estrutura de pastas (frontend)

```
src/
├── app/
│   ├── routes/
│   │   ├── setup/            Bootstrap Supabase (URL + anon key → localStorage)
│   │   ├── auth/             Login, signup
│   │   ├── dashboard/
│   │   ├── inbox/
│   │   ├── campaigns/
│   │   ├── templates/
│   │   ├── contacts/
│   │   ├── knowledge/
│   │   ├── follow-ups/
│   │   └── settings/
│   │       ├── SettingsPage.tsx
│   │       └── sections/
│   │           ├── AccountSettings.tsx
│   │           ├── AIAgentSettings.tsx
│   │           ├── BusinessHoursSettings.tsx
│   │           ├── SupabaseSettings.tsx
│   │           └── TeamSettings.tsx
│   ├── layout/               AppLayout, Sidebar, Header
│   ├── router.tsx            RequireSetup → RequireSession → AppLayout
│   └── providers/
│       ├── SupabaseProvider.tsx
│       ├── AuthProvider.tsx
│       └── AppUserProvider.tsx   (consome app_users, expõe role)
├── components/
│   ├── ui/                   primitives shadcn
│   ├── inbox/                ChatBubble, ConversationList, NoteInput, …
│   ├── campaigns/            CampaignWizard, VariableMapper, AudienceSelector
│   ├── templates/            TemplateEditor, TemplatePreview, AIGenerator
│   ├── contacts/             ContactTable, CSVUploader, TagManager
│   └── NotificationsDropdown.tsx
├── hooks/                    useCampaigns, useConversations, useTemplates,
│                             useContacts, useKnowledgeBase, useDashboardMetrics,
│                             useFollowUpRules, useMessages, useNotifications,
│                             useTags, useSupabase
├── lib/                      supabase.ts (dynamic client), phone.ts (E.164)
├── types/                    db, inbox, campaigns, templates, knowledge
└── styles/globals.css        Tailwind v4 + dark glassmorphism tokens
```

## Edge Functions

> **⚠️ DEPLOY — LER ANTES (incidente de 17–23/09/2026).** Várias funções foram
> editadas e deployadas direto no Supabase sem commit. Em 17/09 um deploy geral
> a partir do repo sobrescreveu a `process-ai-message` boa (prompt em camadas:
> Base Global `ai_agent_config.guardrails_prompt` + Modelo ativo
> `ai_agent_profiles`, via `_shared/agent-prompt.ts`) por uma versão que só lia
> o `system_prompt` legado genérico: a AMAIA ficou 6 dias sem treinamento e
> inventou preços e uma chave PIX para clientes reais. Em 23/09 o repo foi
> sincronizado com produção (todas as 28 funções). Regras:
> 1. **Nunca** `supabase functions deploy` sem nome (deploy de todas).
>    Deploye só a função que você alterou.
> 2. Antes de deployar, baixe a versão em produção
>    (`supabase functions download <nome>`) e compare com o repo
>    (`diff --strip-trailing-cr`). Se produção tiver algo que o repo não tem,
>    traga para o repo primeiro.
> 3. Nunca edite função direto no painel do Supabase — sempre commit + deploy.
> 4. Depois de mexer em `process-ai-message`, confira que o botão "Testar"
>    (test-agent-profile) e o atendimento real respondem igual.

```
supabase/functions/
├── _shared/
│   ├── auth.ts               requireCaller, requireAdmin (JWT validation)
│   ├── cors.ts               jsonResponse, preflight
│   ├── llm.ts                multi-provider adapter (OpenAI/Claude/Gemini)
│   ├── supabase-admin.ts     service role client
│   ├── credentials.ts        getCredential()/setCredential() sobre public.app_settings (SSOT)
│   ├── tenant-credentials.ts loadAppCredentials() → wrapper tipado de getCredential
│   └── zernio.ts             client Zernio (inbox, broadcasts, templates, mídia, number-info)
├── zernio-webhook/           ingestão (X-Zernio-Signature) de statuses + inbound; idempotência via webhook_events
├── dispatch-campaign/        consumido por pg_cron 30s — cria Broadcasts no Zernio
├── check-follow-ups/         consumido por pg_cron 15min
├── process-ai-message/       RAG → LLM → resposta via Zernio (inbox 1:1)
├── process-knowledge/        upload → chunk → embed → store
├── transcribe-audio/         baixa áudio da URL do attachment (Zernio) → Whisper
├── generate-template/        prompt → LLM → JSON estruturado de template
├── submit-template/          POST p/ Zernio `/whatsapp/templates`
├── send-operator-message/    operador envia texto / nota privada pela inbox
├── send-operator-media/      operador envia mídia (upload-direct → attachmentUrl)
├── zernio-number-status/     status cacheado do número (tier/quality/health) p/ dashboard
├── simulate-inbound/         dev only — finge mensagem inbound
├── test-zernio-connection/   valida a conexão Zernio (GET /whatsapp/number-info)
└── invite-team-member/       convite nativo do Supabase Auth (inviteUserByEmail + invited_role)
```

---

## Convenções de código

### Geral
- TypeScript strict mode.
- ESLint + Prettier.
- Componentes: PascalCase. Hooks: `useThing.ts`. Edge Functions: kebab-case.
- Comentários: português para regra de negócio; inglês para código técnico.

### Supabase / frontend
- Client criado via `getSupabase()` a partir das envs core injetadas no build
  apos o wizard `/setup`.
- **Sempre** usar `.schema('whatsapp_hub')` no client.
- Tipos manuais em `src/types/`. Não usamos `supabase gen types` no v1.

### Edge Functions
- Toda função pública passa pelos helpers `_shared/auth.ts`. Nunca pular essa
  validação.
- Credenciais de aplicação têm como **fonte de verdade** `public.app_settings`
  e são lidas via `getCredential` (`_shared/credentials.ts`).
  `_shared/tenant-credentials.ts::loadAppCredentials()` é só um wrapper tipado
  sobre ele — nunca lê env vars de aplicação. `Deno.env.get(...)` fica restrito
  a envs core (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRYPTO_KEY`).
- Resposta padrão: `{ data, error, message }` via `jsonResponse`.
- Logging estruturado: `console.log(JSON.stringify({ event, ... }))`.

### Segurança
- HMAC-SHA256 (timing-safe) na validação do webhook Meta.
- Tokens / API keys nunca trafegam pelo frontend — todas as chamadas a
  Meta / OpenAI / Claude / Gemini saem das Edge Functions.

---

## Identidade AMAI Park (29/11/2026) — manual "Conceito de Identidade Visual"
- Paleta oficial: Azul Royal `#0057D6` (marca), Aqua `#00C6E6`, Turquesa `#00B9A6`, Amarelo Sol `#FFC700`, Verde Folha `#27B24A`,
  Vermelho Coral `#FF3B30`, Marrom Madeira `#8B5A2B`, Cinza Rocha `#2E2E34`, Branco. Mascotes: Caco (macaco), Tatá (onça), Teco (arara).
  Elementos: onda, sol, folha, splash, madeira, pedra, mosaico. Palavras: Alegria, Aventura, Família, Natureza.
- CRM: títulos (`.text-display`, `.text-page-title`) em Fredoka; corpo Inter. Escuro = azul-noite (`#06122B` fundo, `#0B1A3A`/`#102349`
  superfícies, texto `#EAF1FF`/`#A9BCE0`/`#8A9DC4`, `--accent-primary` `#5AA2FF`, `--accent-fill` `#1565E0`). Claro = fundo `#F3F7FD`, cartões
  brancos, texto `#0B1F4B`/`#44557A`/`#56688C`, accent/fill `#0057D6`. Texto branco sobre turquesa/verde/amarelo REPROVA contraste —
  nesses fundos use texto azul-marinho. A tabela abaixo é histórico.
- Site público (`/site/:slug`): cores fixas da marca (não seguem o tema).

## Design System — MegaCRM (azul-marinho + azul, atualizado 24/09/2026)

Fonte de verdade: `src/styles/globals.css`. Escuro (azul-marinho) é o padrão das
orgs; claro disponível. Tema = preferência do usuário (botão sol/lua no topo,
`localStorage.megacrm_theme`) ou, sem ela, `organizations.theme_mode`
(Configurações → Identidade Visual). Referência visual: protótipo "MegaCRM"
(Atendimento / Visão geral / Funil) publicado como artifact de design.

| Token | Escuro | Claro | Uso |
|---|---|---|---|
| `--color-bg-primary` | `#0A1120` | `#F3F5F9` | fundo da página |
| `--color-surface` / `-raised` | `#101A2E` / `#152239` | `#FFFFFF` | menu, topo, cards, menus |
| `--color-surface-hover` | `#1A2945` | `#EEF2F8` | hover |
| `--color-border-card` / `-soft` | `#223252` / `#1B2944` | `#DAE1EC` / `#E6EBF2` | bordas |
| `--color-text-primary/secondary/muted` | `#E7EDF8` `#A6B3CC` `#8190AB` | `#0F1B2E` `#475569` `#5B687D` | texto |
| `--accent-primary` | `#5B9BFF` | `#1D4ED8` | **texto/ícone/borda** azul (≥5,2:1) |
| `--accent-fill` / `-hover` | `#2563EB` / `#1D4ED8` | `#1D4ED8` / `#1E40AF` | **fundo** azul com texto branco |
| `--color-accent-secondary` | `#3B82F6` | `#2563EB` | barras/gráficos |
| `--color-accent-subtle` | azul 15% | `#E7EFFD` | item ativo, chips |
| `--color-bubble-out(-text)` | `#1F3B70` | `#1D4ED8` | balão enviado |
| `--color-note-bg/border/text` | âmbar 9% | `#FFF8EA` | nota interna |

Regras:
- Nunca `bg-[var(--accent-primary)]` com texto branco (contraste reprovado): use `--accent-fill`.
- Nunca cor fixa de tema (hex escuro, `bg-white/5`, `rgba(14,154,160,…)` do tema verde-água antigo) — sempre token. Exceção: `/setup`.
- Raio: `--radius-card` 12px, `--radius-control` 10px. Fonte Inter; corpo 14–16px.
- Atendimento (06/10/2026, visual "WhatsApp verde"): lista 340–360px | conversa com papel de parede | painel de cartões 360px (só ≥1440px; abaixo, overlay pelo menu ⋮ → Detalhes). O verde vale só dentro de `.inbox-workspace` (tokens redefinidos em `src/app/routes/inbox/inbox.css`); o resto do CRM segue o azul.

## Controle de acesso (etapa 1 em 07/10/2026)

- Perfis por org: `access_roles` (+ `role_permissions`), catálogo global `permissions`
  (chaves `modulo.acao`, ex. `contacts.delete`), exceções `user_permission_overrides`
  (allow/deny), `teams`. `app_users` ganhou `status`, `access_role_id`, `team_id`,
  `job_title`, `phone`, `must_change_password`.
- Regra: permissão = perfil + allow − deny; super admin e perfil `is_admin` = tudo.
  Camada única no banco: `has_perm(key)`, `perm_scope(module)`, `is_full_admin()`,
  `my_permissions()` (jsonb para o front). Usuário inativo = sem permissão.
- Perfil define o papel legado (`is_admin` → `admin`, senão `operator`) e o trigger
  `_app_users_sync_jwt` espelha no JWT. As policies antigas (`current_user_role()`)
  ainda valem; a troca por `has_perm()` é tabela por tabela (etapa 4).
- Etapa 4 (`20261007160000_access_control_rls.sql`): fim das policies `authenticated_all`
  (USING true — vazavam entre orgs: tasks, api_keys, audit_log, quadros…); escrita das
  áreas de admin por `has_perm()`; leads (`owner_id`), tarefas (`assigned_to`) e agenda
  (`created_by`) com escopo via `owner_in_scope(perm_scope(m), dono)`. Nunca criar policy
  `USING (true)` em tabela de domínio — sempre `in_org(org_id)`.
- Etapa 5 (`20261007170000_access_control_login.sql`): `current_org_active()` também exige
  o usuário ativo (desativado perde os dados na hora, sem esperar o token expirar);
  `AccessGate` (src/app/AccessGate.tsx) mostra "Acesso desativado" ou a troca obrigatória
  de senha (`must_change_password` → `clear_my_password_flag()`); login/logout com IP e
  dispositivo pela Edge Function `log-access` (fallback RPC `log_access_event`).

- Desativados fora dos seletores (12/10/2026, `20261012120000_operators_status.sql`): `list_operators()` devolve `status`. `useOperators()` →
  `operators` = só ativos (use em TODO seletor: nova conversa, atribuir, transferir, compartilhar, responsável, rodízio) e `allOperators` = todos
  (só para mostrar nome de quem fez algo: histórico, autor, relatórios). Trigger `_app_users_offline_when_inactive`: desativado fica
  `is_online=false` — o rodízio (`_on_handoff_autoassign`, só online) para de mandar conversa para ele.
  `20261012140000_operators_banned.sql`: login bloqueado (ban do Auth, jeito antigo de desativar antes de 07/10) também conta como 'inactive'
  na leitura. Chat: erro de `chat_open_dm` aparece com o motivo real (`chatErrorText` em useInternalChat).

## Cadastro por link + aprovação (08/10/2026)

- `signup_links` (token secreto por org, perfil/equipe sugeridos, validade/limite opcionais) —
  RLS só para quem tem `users.create`. Página pública `/cadastro/:token` → Edge Function
  `public-signup` (deploy `--no-verify-jwt`): cria a conta via `auth.admin.createUser` com o
  mesmo metadata do convite (`invited_org_id` + `invited_role:'operator'`), **banida** e com
  `app_users.status = 'pending'`. Nada de perfil/org vem do navegador.
- Aprovação em Usuários e acessos (`manage-team-member` `approve` / `reject`): aprovar define
  perfil+equipe, tira o ban e põe `status='active'`; recusar apaga a linha e a conta.
- `list_operators()` esconde pendentes; `status='pending'` já não passa no `current_org_active()`.
- Tela nova (16/11/2026, `SelfSignupPage.tsx`): visual do parque (céu, palmeiras, piscina — SVG/CSS, cores fixas, não segue o tema),
  campos Nome · E-mail · Celular/WhatsApp (obrigatório) · Senha · Repita. **Sem cargo**: quem decide é o admin no convite (UserDrawer)
  ou na aprovação (`ApproveSignupDialog` grava `app_users.job_title` depois do `approve`).

## Financeiro (08/10/2026) — `20261008140000_finance_module.sql`, rota `/financeiro`

- Grupo com várias empresas NA MESMA org: `fin_companies` (1 padrão, não se exclui). Cadastros:
  `fin_accounts` (banco/caixa, dono = empresa), `fin_chart_accounts` (árvore sintética/analítica,
  tipo revenue/expense + natureza p/ DRE), `fin_cost_centers`, `fin_parties`.
- Lançamento `fin_entries` → `fin_installments` → baixas `fin_settlements` (estorno = linha nova
  negativa com `reversal_of`); `fin_transfers` (estorno = transferência de volta); `fin_period_locks`
  (fechamento por empresa); `fin_charges` (ASAAS); `fin_entry_attachments` (bucket privado
  `whatsapp-hub-finance/<org>/<entry>/…`). Visões `fin_installments_v` (status aberto/vencido/parcial/
  pago/cancelado), `fin_movements_v`, `fin_account_balances_v` (security_invoker).
- Regras no banco: centavos `bigint`; DELETE bloqueado (`_fin_no_delete`); toda escrita de
  lançamento/baixa/transferência/fechamento só por RPC `fin_*` SECURITY DEFINER com `fin_require`
  (permissões `financial.ledger_*`, `financial.transfer`, `.period_close`, `.setup`, `.billing`);
  `fin_audit_log` (antes/depois/quem/quando) em toda tabela; erros em PT via `fin_fail`; "hoje" =
  `fin_today()` (America/Sao_Paulo). Banco da baixa/cobrança tem de ser da empresa do lançamento.
- Editar lançamento (09/10/2026, `20261009150000_fin_edit_amounts.sql`): vencimento das parcelas sem baixa vai em `fin_update_entry` (`due_dates`);
  valor em `fin_update_installment_amounts(p_entry, {id: centavos})` — parcela com baixa ou cobrança aberta não muda; total = soma das parcelas.
  Tela (`EntryFormDialog`): 1 parcela = campos Valor/Vencimento editáveis; 2+ = tabela de parcelas.
- Relatórios: `fin_report_agenda/cashflow/costs/dre`, `fin_entries_summary` (todos com empresa opcional).
- Integrações: `fin_create_entry` aceita `source` purchase/hr/associates (+`source_ref`; hr/associates
  vão para a empresa padrão) e `fin_link_purchase` (concilia nota com conta a pagar existente).
- ASAAS: Edge `fin-asaas` (config, emitir/cancelar/devolver) e `fin-asaas-webhook` (`?org=`, header
  `asaas-access-token`; CONFIRMED/RECEIVED → `fin_charge_paid`, REFUNDED → `fin_charge_refunded`).
  Credenciais por org: `asaas_api_key`, `asaas_env`, `asaas_webhook_token`.
- Plano de contas AMAI Park (`20261008160000_chart_amai_park.sql`): `fin_replace_chart_amai(org)`
  troca o plano (contas antigas COM lançamento vão para 98/99 inativas; o resto é apagado). Aplicado a
  todas as orgs menos "BELA/BELLA CENTER". `fin_seed_org` agora semeia este plano. Grupo 10
  RESULTADOS é só referência (sintético, o DRE calcula); 1.1.7 Cortesias nasce inativa.

## Compras (08/10/2026) — `20261008150000_purchases_module.sql` + `20261008170000_suppliers.sql`, rota `/compras`

- Fluxo: `pur_requisitions(+items)` → `pur_quotations(+items/suppliers/prices)` → `pur_orders(+items,
  revisions)` → `pur_receipts(+items)` → `pur_invoices(+items/dues/links)`. Numeração `pur_next_number`
  (REQ/COT/PED/REC). Base de estoque: `inv_locations`, `inv_items`, `inv_movements`, `inv_balances_v`
  (o módulo Estoque completo ainda vai ser pedido).
- Status/número/aprovação só mudam por RPC `pur_*` (flag de sessão `whatsapp_hub.pur_rpc` libera os
  guards `_pur_header_guard`/`_pur_child_guard`/`_pur_quote_open_guard`/`_pur_invoice_item_guard`/
  `_pur_ref_guard` — este último trava vínculos, contadores e referências de outra org nas edições da tela).
  Rascunho a tela edita direto (RLS por permissão `purchases.*`). Exclusão só de rascunho; nota só antes
  de lançar. Auditoria em `fin_audit_log` (tabelas `pur_%`/`inv_%` visíveis com `purchases.view`).
- Alçadas `pur_approval_bands` (faixa → perfil). Quem pede não aprova; quem monta a cotação não aprova o
  estouro; cotação acima do teto da requisição vira `pending_approval`.
- Recebimento: estoque entra só com a quantidade ACEITA; recusa exige divergência; item com lote exige lote.
  Nota ligada a pedido/recebimento NÃO lança estoque de novo (`pur_invoice_post`).
- Nota → Financeiro: `pur_invoice_fin_create` (conta a pagar com as duplicatas via
  `fin_create_entry_schedule`) ou `pur_invoice_fin_link` (diferença exige aceite). Uma nota = uma conta.
- Fornecedor = `fin_parties` (campos completos no `20261008170000_suppliers.sql`), CNPJ único por org,
  permissão `purchases.suppliers`; lista `pur_suppliers_v`; painel `pur_supplier_dashboard(party)`.
  Aba Fornecedores em Compras e no Financeiro (mesmo componente `purchases/SuppliersTab.tsx`).
- SEFAZ: rota Vercel `api/sefaz.ts` (Node; `node-forge` + `fast-xml-parser`; parser em `src/lib/nfe.ts`).
  Certificado A1 cifrado em `org_settings` (`sefaz_cert_pfx:<empresa>`, `sefaz_cert_pass:<empresa>`).
  NFeDistribuicaoDFe por NSU (cUFAutor 12; 137/656 → espera 1 h em `pur_sefaz_state.next_sync_after`),
  ciência 210210 assinada (XMLDSig C14N/RSA-SHA1) e consChNFe para baixar o XML completo. Gravação das
  notas com a SESSÃO do usuário (Authorization do usuário + apikey service). XML em
  `whatsapp-hub-purchases/<org>/nfe/<chave>.xml`. Sem `SEFAZ_CA_PEM` (cadeia ICP-Brasil) a conexão não
  confere o certificado do servidor da SEFAZ — configurar na Vercel para validação estrita.

- Busca automática na SEFAZ (14/11/2026, `20261114170000_sefaz_auto_sync.sql`): pg_cron `sefaz-auto-sync` (06:40–06:55 e
  12:40–12:55 no Acre, de 5 em 5 min) → `POST /api/sefaz {action:'cron_sync'}` com `x-cron-secret` (Vault `sefaz_cron_secret` = Vercel
  `SEFAZ_CRON_SECRET`, ≥ 32 caracteres, comparação em tempo constante). Roda o mesmo `sync` em contexto de sistema (`ctx.system`: sem
  `requirePerm`, grava com service role e `org_id` explícito no `pur_invoice_import`) para cada empresa com a busca ligada em org ativa.
  Resultado em `pur_sefaz_state.last_status` ("Busca automática HH:MM: …").

## Atendimento: citar, encaminhar, SLA, assinatura (07/10/2026)

- `messages.reply_to_id` / `platform_message_id` ("wamid", do webhook Zernio) /
  `forwarded`. Citação nativa: Zernio `replyTo` (id da Meta), UAZAPI `replyid`.
- Encaminhar mídia: `send-operator-media` com `forward_message_id` (servidor baixa e reenvia).
  O tipo do arquivo é descoberto pelos bytes/extensão (`resolveForwardMime`) — o Zernio recusa
  `application/octet-stream`. Vários de uma vez: modo seleção na thread (ícone ☑ no balão) →
  `ForwardMessageDialog` com `messages[]`, enviadas uma a uma na ordem original (máx. 30 × 5 conversas).
- Editar mensagem (08/10/2026): `edit-operator-message` — texto da equipe, só número UAZAPI
  (`POST /message/edit {id,text}`, id = `messages.zernio_message_id`), até 15 min; grava
  `messages.edited_at` ("editada" no balão). Zernio/Meta e Instagram não editam pela API.
- SLA: `app_settings.sla_warn_minutes/sla_late_minutes` (Configurações → Atendimento);
  `ConversationWithContact.waitingSince`. Assinatura: `app_users.sign_messages`.

## Notas de migração e variáveis não-triviais

- `tenant_members` foi renomeada para `app_users` na Fase 4 da migração SaaS
  → OSS. O enum `whatsapp_hub.tenant_role` manteve o nome por inércia, mas
  hoje só aceita `'admin' | 'operator'`.
- A fonte de verdade das credenciais de aplicação é `public.app_settings`
  (KV criptografado), acessada por `getCredential`/`setCredential`.
  `_shared/tenant-credentials.ts` mantém o nome histórico, mas hoje é só um
  wrapper tipado sobre `getCredential` — não lê env vars nem é fonte própria.
- `campaign_contacts.template_id_override` é per-row e existe para que o
  dispatcher use um template diferente do template-pai da campanha em
  follow-ups.
- `raw_user_meta_data.invited_role` no convite é o canal pelo qual
  `handle_new_user` aceita um valor pré-definido de role. Sem ele, a regra
  default (1º usuário = admin, demais = operator) decide.
- A Vault entry `whatsapp_hub_encryption_key` ainda existe por motivos
  históricos (a migração `20260422120012` a cria), mas nenhum código atual
  consome `encrypt_secret`/`decrypt_secret`.
- **Migração Meta Cloud API → Zernio.** Toda a comunicação WhatsApp passou a
  sair pelo client `_shared/zernio.ts` (Deno) e `src/lib/zernio.ts` (Node, só no
  setup). Mudanças não óbvias:
  - `messages.meta_message_id`/`campaign_contacts.meta_message_id` renomeados
    para `zernio_message_id`. `meta_status` foi **mantido** (é o status de
    entrega genérico, agora relayado pelo Zernio) para não tocar tipos do
    frontend.
  - Colunas novas: `conversations.zernio_conversation_id`,
    `campaign_contacts.zernio_conversation_id/zernio_broadcast_id`,
    `campaigns.zernio_broadcast_id`. Tabela `webhook_events` (idempotência).
  - Disparo em massa usa **Broadcasts** do Zernio (não o loop por-contato na
    Meta); o motor de follow-up próprio (pg_cron) foi mantido — não migrou para
    Sequences do Zernio.
  - Convites são 100% Supabase Auth nativo (`invite-team-member` →
    `inviteUserByEmail`); o Resend, a tabela `invites` e o link com token foram
    removidos.
  - O `meta_tier` (enum + credencial) saiu; o tier vem de `number-info`,
    cacheado na credencial `zernio_number_info`.
  - Vários shapes de payload do Zernio (webhook inbound/status, `upload-direct`,
    corpo do send message, endpoint de registro de webhook) estão marcados
    `ASSUMIDO` no código — confirmar contra a API real no 1º teste de integração.
## Formatos BR (08/10/2026) — `src/lib/format.ts`
- Exibição: `formatPhone` (= `formatPhoneDisplay`, "(68) 99942-8493"), `formatDoc` (CPF/CNPJ), `formatCEP`; datas com
  `fmtDate`/`fmtDateTime` (finance/data). Digitação: `maskPhoneBR` (campos que guardam só dígitos),
  `maskPhoneInput` (campos que guardam +55 via `normalizePhone`), `maskDoc`, `maskCNPJ`, `maskCEP`. Banco guarda só dígitos/E.164.
- Fornecedor: `purchases/SupplierForm.tsx` consulta a BrasilAPI no navegador (`/api/cnpj/v1/{cnpj}`, `/api/cep/v1/{cep}`) e grava
  situação, abertura, CNAE, porte, natureza, Simples/MEI, capital, matriz/filial e o JSON completo em `fin_parties.cnpj_data`
  (`20261008180000_suppliers_cnpj.sql`).

## Configurações (08/10/2026) — rota `/configuracoes/:section/:item`
- Centro administrativo único (`routes/settings/SettingsPage.tsx`): Conta · Equipe e acessos · Comunicação e integrações ·
  Automação e IA · Empresas / Organizações · Sistema. Cada item reaproveita a tela antiga (AccountSettings, AccessSettings com
  `initialTab`, TeamSettings, ChannelsSettings, ApiKeysSettings, Branding, QuickReplies, Attendance, Birthday, Products, AuditLogPage,
  AdminPage). Menu principal ficou só com áreas operacionais + Configurações.
- Rotas antigas redirecionam: `/settings(/profile)?tab=…` (mapa `LEGACY_TAB`), `/integracoes`, `/logs-auditoria`, `/admin` (super admin).
- Empresas = `fin_companies` da org (não confundir com `organizations`, que é o tenant): `/configuracoes/empresas/:id?aba=geral|fiscal|
  financeiro|compras|certificados|integracoes|usuarios`. Gravação só por `fin_company_update(p_id, p)` (campos por grupo: geral/fiscal/
  financeiro → `financial.setup`; compras → `purchases.setup`; refs da mesma org/empresa). `fin_company_users` + `fin_company_user_set` +
  `my_default_company()` (`20261008190000_company_settings.sql`). Certificado A1 agora fica na aba Certificados (Compras só consome).
- Consulta CNPJ/CEP: `src/lib/cnpj-lookup.ts` (BrasilAPI → CNPJ.ws → CNPJá; CEP BrasilAPI → ViaCEP), tudo no formato da BrasilAPI.
- Tabelas: `src/components/ui/GridTable.tsx` — `useGrid(chave, colunas, linhas)` + `<DataGrid>` (arrastar título = mover coluna, borda = largura,
  clique = ordenar; salvo no navegador por tabela; `GridReset`, `gridExportRows` + `lib/table-export.ts` p/ Excel/PDF). Usado em Contas a
  pagar/receber, Notas de entrada, Requisições, Cotações, Pedidos, Recebimentos, Fornecedores, Itens, Transferências, Pessoas, Contatos,
  Usuários, Agenda (lista) e Funil (lista). Relatório Imprimir/PDF no modelo profissional: `openReport()` em `lib/table-export.ts`
  (logo da empresa/org, dados do período, indicadores, status em selo, total, rodapé "Página X de Y" via `@page`). Notas de entrada: botões $ e estoque abrem conciliações separadas (`pur_invoice_post` com só
  `p_finance` ou só `p_stock`).

## Tarefas e quadros (08/10/2026) — rota `/quadros` (`/tasks` redireciona para `?modo=caixa`)
- Uma área só, estilo Trello: abas no TOPO (19/10/2026; antes barra flutuante embaixo) Tarefas (TasksPage, tabela `tasks`) · Quadros · Agenda (link);
  a última aba usada fica no navegador (`megacrm_boards_mode`). O antigo Planejador virou a camada "Cartões dos quadros" da Agenda
  (`VisitsPage`, prazos de `board_cards.due_date`, mesmos quadros visíveis da tela de Quadros); `?modo=planejador` redireciona para `/agenda`
  e a Agenda abre cartão com `/quadros?quadro=<board>&cartao=<card>`. Menu: item "Tarefas e quadros" (`anyPerm` boards.view/tasks.view).
- Quadro: fundo por `boards.color` (chaves de `BOARD_BG`), listas/cartões com tokens `.board-canvas` (globals.css), arrastar cartão entre e
  dentro das listas (posição antes do cartão alvo), menu do quadro (renomear, fundo, itens arquivados com restaurar, arquivar).
- "Mudar de quadros": abrir, criar, restaurar arquivados e **Juntar quadros em um só** (cada quadro vira uma lista do quadro novo; move
  `board_cards.list_id` e `board_labels.board_id`; os antigos ficam arquivados vazios — nada é apagado).
- Cartão (`CardModal`): duas colunas como o Trello (detalhes à esquerda, "Comentários e atividade" à direita).
- Tela inicial = **Todos os quadros** (`routes/boards/AllBoardsView.tsx`): cada quadro é uma coluna com todos os cartões dele
  (etiqueta com o nome da lista quando não é a primeira); arrastar para outra coluna leva à lista de mesmo nome (ou à primeira);
  título da coluna arrasta para reordenar (`boards.position` renumerado 1000, 2000…). `useBoardContent` aceita 1 id ou vários.
- Busca das listas (09/10/2026): `src/lib/search.ts` — `searchMatch(q, campos, centavos)`: texto sem acento/maiúscula, números (CNPJ, chave,
  nº) com ou sem pontuação, e valor (`898` = começo dos reais; `898,85` = exato). Usado em Contas a pagar/receber e Notas de entrada (lá a
  busca é na tela sobre as notas do período — não mais `.or()` no PostgREST).
- Listas com cabeçalho fixo (09/10/2026): `<DataGrid fill>` = a tabela ocupa o resto da altura e só as linhas rolam; `<thead>` e `<tfoot>` são
  sticky. A aba precisa da raiz `flex h-full min-h-0 flex-col gap-4 [&>*]:shrink-0` (sem o `shrink-0` blocos com overflow-hidden — ex. cards —
  encolhem até sumir). Usado em Contas a pagar/receber e em todas as listas de Compras. Mínimo da lista 260 px (tela baixa: a página rola).
- Posições: `card_checklists.position` é **integer** — nunca `Date.now()`; usar maior posição + 1000.
- `DataGrid` cabe na largura da tela (larguras viram proporções, com mínimo por coluna) e tem menu "Colunas" (mostrar/esconder, arrastar,
  ↑↓, ordenar, padrão) em todas as listas de Financeiro e Compras. Arrastar título para a direita entra depois da coluna alvo.
- Fornecedor/cliente nas listas = nome fantasia em MAIÚSCULAS (`partyDisplay` em finance/data.ts) + coluna opcional "Razão social".
- Contas a pagar/receber: status com caixinhas (`StatusMulti`), padrão ao entrar = aberto + vencido + parcial (vencidos de meses
  anteriores entram junto); atalhos "A pagar", "Só pagas", "Todas".

## Notificações WhatsApp (08/10/2026) — `20261008200000_wa_notifications.sql`
- Avisos internos saem por UM número UAZAPI (sem janela de 24 h): `wa_notify_settings` (1 linha por org, `channel_id`) +
  `wa_notify_recipients` (nome, `phone` = dígitos com DDI ou JID `…@g.us`, `topics`, `is_active`). Leitura: membros da org;
  escrita: `settings.channels`. Tela: Configurações → Comunicação e integrações → Notificações WhatsApp (teste por destinatário).
- Edge Function `send-wa-notification` (`financial.ledger_view` ou `settings.channels`): `{recipient_ids, text?, images_base64?}` —
  PNGs vão para `whatsapp-hub-media/<org>/notificacoes/` e saem por `/send/media` (legenda na 1ª). Não grava no Atendimento.
- Contas a pagar/receber → WhatsApp: `SendBillsDialog` desenha o resumo em PNG no navegador (`lib/wa-summary-image.ts`):
  12 contas por imagem (60 = 5 imagens; >5 imagens vão em lotes de 5, resumo só no 1º), cabeçalho + 4 indicadores só na 1ª,
  "Continuação · Página X de Y" nas outras, legenda só na última. Ordem `sortBills`: vencida → aberta → parcial → paga, vencimento
  crescente. Modo `billsMode`: normal ≤12, compacto 13–40, super compacto >40 (2ª linha só com documento — `docRef`).
  Fornecedor `abbreviateParty` (tira LTDA/ME…, abrevia EMPRESA→EMP. etc.), descrição `shortDesc` (45 + "…"). Texto
  `buildBillsText` ≤ 1.500 caracteres (com imagens só o resumo). Só apresentação: nada soma/remove/altera conta.
  Alternativas: conversa do Atendimento (`SendTextToConversations`) ou o WhatsApp do próprio usuário (texto ≤ 1.500).

## E-mail (09/10/2026) — `20261009100000_mail_accounts.sql`, rota `/email`
- Caixas IMAP/SMTP (padrão Hostinger: imap.hostinger.com:993 / smtp.hostinger.com:465) POR USUÁRIO: `mail_accounts` (dono = owner_id),
  `mail_account_members` (liberar para colega, `can_send`), `mail_account_secrets` (senha AES-GCM/CRYPTO_KEY, sem policy = só service role).
  Admin NÃO vê caixa alheia sem ser liberado (`mail_can_use`). Bucket privado `whatsapp-hub-mail` p/ anexos > 3 MB (link de 10 min).
- Servidor: `src/server/mail.ts` (imapflow + mailparser + nodemailer, versões fixas) chamado por `api/sefaz.ts` quando `action` começa com
  `mail_` — o front chama `/api/mail` (rewrite no vercel.json → mesma função; limite de 12 funções do Hobby). Nada de e-mail vai para o banco:
  cada ação abre a caixa e fecha. Envio grava cópia em "Enviados" (APPEND) e marca o original como respondido. Limite Vercel ~4,5 MB por
  pedido/resposta: anexos de envio até 3 MB no total.
- Tela: pastas · lista (busca IMAP, não lidos, estrela, páginas de 40) · leitura em iframe sandbox (sem script; imagens de fora bloqueadas até
  "Mostrar imagens"). Boleto no texto (`lib/boleto.ts`: linha digitável 47/48 dígitos, fator de vencimento com a virada de 22/02/2025) →
  "Lançar conta a pagar" (`EntryFormDialog` com `prefill`, PDF anexado, fornecedor por e-mail/CNPJ/domínio); XML de NF-e → `import_xml`.

- Aviso de e-mail novo (12/10/2026): `routes/email/mailWatch.ts` (`<MailWatcher/>` no `AppLayout`) chama `mail_check` a cada 2 min (e ao voltar
  para a aba): IMAP `STATUS INBOX` (não lidos + UIDNEXT) e envelopes das novas (uid ≥ último visto, guardado no navegador
  `megacrm_mail_uidnext:<conta>`; 1ª vez só marca o ponto de partida). Novo = toast com "Abrir" + `Notification` do navegador se a aba estiver em
  segundo plano. Contador no menu "E-mail" (`useMailUnseen`); a tela de E-mail recarrega com `useMailVersion` e pede conferência ao ler/mover
  (`requestMailCheck`, máx. 1 a cada 15 s). Só funciona com o CRM aberto (sem servidor vigiando a caixa).

## Tela branca e lentidão (09/10/2026) — `20261009120000_inbox_summary.sql`
- **Toda tela lazy usa `lazyRetry`** (`src/lib/lazyRetry.ts`), nunca `lazy` direto: arquivo antigo depois de deploy → recarrega 1x (guarda de 20 s em sessionStorage), depois mostra aviso.
- **`AppErrorBoundary`** em volta do app (`App.tsx`) e de cada página (`AppLayout`, `key={pathname}`): erro de tela vira aviso com Recarregar/Início, menu e topo continuam. `main.tsx` trata `vite:preloadError`.
- **`<Suspense>` da página fica dentro do layout** (`AppLayout`) com `<PageLoading/>` (barra no topo + esqueleto) — não substitui mais a tela inteira.
- **`supabase.ts`**: `fetch` com timeout de 30 s só em `/rest/v1/` (sem signal próprio). Uploads/realtime/functions não passam pelo timeout.
- **Lista do Atendimento**: prévia/24 h/"esperando desde" vêm da RPC `inbox_message_summary(uuid[])` (1 linha por conversa, SECURITY INVOKER). Sem a RPC, `useConversations` cai no jeito antigo (baixar mensagens).
- **Realtime sempre com debounce** (tarefas 800 ms, popover 1 s, contador do menu 1,5 s). Contador do menu = `usePendingTasksCount()` (count `head:true`), não baixa tarefas.
- **`vite.config.ts`**: `vendor-react` e `vendor-supabase` separados (ficam em cache entre deploys). Código do CRM no `index-*.js` ≈ 88 KB gzip (antes 214 KB tudo junto).
- **RLS rápido (10/10/2026, `20261010090000_rls_fast.sql`)**: policy NUNCA chama função SECURITY DEFINER por linha. Use
  `org_id = (SELECT current_org_id()) AND (SELECT current_org_active())` e `(SELECT has_perm('x'))` — vira InitPlan (1x por consulta).
  `in_org(org_id)`/`has_perm()` sem `(SELECT …)` recalculavam a permissão em cada linha: lista de contas 29 s → 0,07 s (15 mil parcelas).
  A migração reescreve todas as policies do schema com ALTER POLICY (idempotente). Policy nova já deve nascer nesse formato.
- Teste de tela com Playwright: usar `serviceWorkers: 'block'` no contexto — o `public/sw.js` (cache-first em `/assets/`) responde antes do `page.route`.
- Altura das telas (12/10/2026): tela de altura cheia usa a altura do `<main>` (`h-full min-h-0` ou `-m-3 h-[calc(100%+1.5rem)]` como Quadros/E-mail),
  NUNCA `100vh` — o Chat Interno usava `calc(100vh-…)` e cortava a caixa de mensagem. Barras de botões/abas: `flex-wrap max-w-full` (celular 390 px).
  Varredura Playwright: 62 telas × 1366/1280/1536/1920/390 sem rolagem lateral e sem corte nas telas de altura cheia.
- Online agora (12/10/2026): `src/hooks/usePresence.ts` — Presence do Supabase Realtime no canal `presence:<org_id>` (chave = user_id), montado no
  `AppLayout` (`<PresenceTracker/>`). Bolinha verde/cinza no `Avatar` com a prop `online` (sem a prop = sem bolinha). Usado no Chat Interno
  (lista, cabeçalho "Online agora", participantes, Nova conversa com online primeiro). Não grava no banco e NÃO é o `app_users.is_online`
  (esse é o "disponível para o rodízio").

## Várias organizações com o mesmo usuário (13/10/2026) — `20261013100000_multi_org_members.sql`
- `app_users` = 1 linha POR ORGANIZAÇÃO (perfil, equipe, status, assinatura e `is_online` de cada org). A org em uso é a claim `org_id`
  do JWT. **Toda query de app_users por `user_id` tem de filtrar `org_id`** (o RLS deixa a pessoa ver as próprias linhas de todas as orgs).
- `current_org_active()` agora exige linha ATIVA do usuário na org (antes bastava não ter linha inativa). Super admin e service role passam.
- `my_orgs()` (orgs ativas do usuário) · `switch_my_org(org)` (muda a claim org_id + role; o front chama `refreshSession` e recarrega) ·
  `org_add_member(email, perfil, equipe?, cargo?, telefone?)` (`users.create`; dá acesso a esta org para quem JÁ tem conta — o convite por
  e-mail recusa e-mail cadastrado, então `UserDrawer`/`TeamSettings` caem nele sozinhos: `src/lib/orgMembers.ts`).
- Trigger `_app_users_follow_claim`: desativado/removido da org em uso → token passa para outra org ativa; ativado numa org com o token
  apontando para org sem acesso → passa para esta. `manage-team-member` desativa/recusa SÓ na org de quem age; o ban do login e o
  apagar a conta (`delete-team-member`, recusar cadastro) só acontecem se a pessoa não tiver outra org.
- Desativados do jeito antigo (só ban, status 'active') viraram `inactive` nesta migração.
- Seletor: `OrgSwitcher` mostra o menu para quem tem 2+ orgs; a tela "Acesso desativado" (`AccessGate`) oferece "Entrar em <outra org>".
- Caixas de e-mail, notificações, chat e presença são por org: a caixa ligada numa org não aparece na outra.
- A migração troca trechos no texto ATUAL das funções (`pg_temp._patch`): se produção divergir, ela para com "trecho não encontrado".

## Permissões do E-mail, editor de permissões e DANFE (13/10/2026)
- `20261013110000_email_permissions.sql`: `email.view/send/connect/share` (módulo `email`). Todos os perfis existentes receberam as 4
  (ninguém perdeu acesso); org nova: trigger `zz_org_seed_email_perms` (roda depois de `trg_org_seed_access_roles`). Liberar caixa
  (`mail_account_members` INSERT/UPDATE) exige `email.share` (policies RESTRICTIVE). Servidor: `requireMailPerm` em `src/server/mail.ts`
  (`mail_send` → send, criar caixa → connect, resto → view). Front: `useEmailPerms()` (`routes/email/useEmailPerm.ts`) — se o catálogo
  ainda não tem `email.*` (SQL não rodado), tudo segue liberado; menu, rota, "Escrever/Responder", "Ligar e-mail", "Liberar" e o aviso de
  e-mail novo respeitam a permissão.
- Permissões individuais (`access/OverridesEditor.tsx`): busca, Liberar tudo / Bloquear tudo / Tudo igual ao perfil (no que está filtrado),
  Padrão/Liberar/Bloquear por módulo, módulos recolhíveis com contador "x/y".
- Lista de Usuários: menu "⋯" em portal (`createPortal`, posição fixa, abre para cima sem espaço) — dentro da tabela era cortado.
  `DataGrid`: coluna que bate no mínimo tira o espaço das outras (antes a tabela passava da largura e ganhava rolagem lateral).
- Notas de entrada → "Baixar PDF": `src/lib/danfe.ts` monta o DANFE (A4) do XML guardado (link assinado do Storage) e abre a página de
  imprimir/"Salvar como PDF". Código de barras Code 128-C próprio (`code128cSvg`), conferido contra o JsBarcode. Só aparece com XML.
- Troca de organização rápida (13/10/2026, `20261013120000_fast_org_switch.sql`): super admin troca por `admin_switch_org(p_org | p_back)`
  no banco (antes `/api/admin/switch-org` + `/api/admin/orgs`: funções da Vercel quase sem uso = cold start a cada troca, + 2 chamadas ao
  Auth). Lista do seletor vem direto de `organizations` (RLS libera o super admin). Sem a função no banco, `adminSwitchOrg` cai na rota
  antiga. Depois de trocar, `reloadHere()` recarrega NA MESMA tela (antes ia para `/` → Visão geral, a mais pesada); `/contacts/<id>` vai para
  `/contacts`. Vale também para `switch_my_org` e o "Voltar" do modo suporte.

## Conversas separadas por responsável (13/10/2026) — `20261013130000_inbox_ownership.sql`
- Dono da conversa = `conversations.assigned_to` (preenchido pelo número do vendedor — `channels.assigned_member` — ou pelo rodízio).
  Sem responsável = fila: todo mundo vê até alguém assumir. Com responsável: só ele, a equipe dele (escopo "equipe") e quem vê todas.
- "Ver todas": `inbox.view_all` (por pessoa em Permissões individuais ou no perfil) OU escopo "Todas" do perfil OU admin/super admin.
  `inbox_scope()` = escopo efetivo ('all'/'team'/'own'); "Bloquear" `inbox.view_all` na pessoa vence o "Todas" do perfil.
  `my_permissions().scopes.inbox` já vem com `inbox_scope()`. Na migração, perfis que tinham escopo "Todas" ganharam `inbox.view_all`.
- RLS RESTRICTIVE (soma às regras da org): `conversations_owner_scope_sel/upd/del` e `messages_owner_scope` (mensagem só de conversa
  visível). Equipe: `inbox_team_ids()` (usar `IN (SELECT unnest(...))`, nunca `= ANY((SELECT ...))` — compara uuid com uuid[]).
- Transferir para OUTRA pessoa pela tabela é recusado (a linha sai da vista de quem altera) → `inbox_set_assignee(conversa, para)`
  (precisa enxergar a conversa; para outro exige `inbox.transfer` e destino ativo). `useConversations.setAssigned` usa a função
  (sem ela, cai no update antigo). "Iniciar conversa" com contato de outro: `inbox_contact_owner(contato)` diz com quem está.
- Aviso de mensagem nova (`_on_inbound_notify`): com responsável → só ele; sem → todos os ATIVOS (`_fanout_notification` agora filtra
  `status='active'`). Antes ia para todos com o texto da mensagem.
- Responder não muda o dono (18/11/2026): `send-operator-message`/`-media`/`-template` só põem `assigned_to = quem respondeu` quando a
  conversa está na FILA (sem responsável). Antes, quem vê todas (ex.: admin) respondia e a conversa saía do Alfredo/Luciana. Trocar de
  responsável só pelo Transferir/Assumir (`inbox_set_assignee`).
- Pendente: `send-operator-message`/`send-operator-media` usam service role e não conferem o dono (só a permissão) — a tela não expõe o id
  de conversa alheia, mas o ideal é conferir também lá.
- Abas do Atendimento (16/10/2026, `InboxQuickBar.tsx` → `QuickChips`): mostra as abas que cabem na largura (medição invisível + ResizeObserver)
  e o resto num "Mais ▾" (menu em portal). A aba escolhida fica sempre à vista. Antes a faixa rolava para o lado com a barra escondida e,
  com mouse, Grupos/Favoritas ficavam inalcançáveis.


## Busca da inbox em todas as conversas + @ do Instagram (16/10/2026) — `20261016100000_inbox_search_instagram.sql`
- Busca (`InboxPage` → `useInboxRemoteList`): com 2+ letras (debounce 300 ms) chama `inbox_search(p_q, p_limit, p_offset)` — SECURITY
  INVOKER (vale o RLS da org e o de responsável), qualquer status, casa por nome, `instagram_username` (com ou sem @), telefone (só
  dígitos, 3+) e texto de mensagem (trecho em `snippet`). Índices pg_trgm (schema `extensions`) em messages.content, contacts.name e
  contacts.instagram_username. Sem a função no banco → volta para a busca antiga na lista carregada (`matchesBusca`).
- Aba "Concluídas": `status='closed'` e `archived=false`, mais recentes primeiro, 30 por página ("Carregar mais"); o contador vem do
  `count: exact`. "Tudo" e as outras abas não mudaram. Linhas do servidor passam por `hydrateConversations` (mesma montagem da lista
  principal) e, se a conversa já estiver carregada, a versão da lista principal vence (status/não lidas atualizados).
- Selo de status `closed` = "Concluída" (verde, `--inbox-done-text`).
- Instagram: `contacts.name` = nome de exibição, `contacts.instagram_username` = o @. O payload do Zernio só traz `sender.name` /
  `participantName` (chega como o @); o nome de exibição vem de `GET /accounts/{accountId}/follow-status/{IGSID}` (`getInstagramProfile`,
  username + name), consultado no máx. 1x/semana por contato (`instagram_profile_checked_at`). Regras em `_shared/instagram-identity.ts`:
  nome só é trocado se vazio ou igual ao @/id (nome editado pela equipe fica); sem perfil, só copia o nome para o @ quando é
  "claramente um @" (minúsculas/dígitos/._ e com ponto, _ ou dígito). Banco sem as colunas → caminho antigo (Legacy).
- UI: `instagramHandle()` (`src/lib/instagram.ts`) mostra "@usuário" em cinza embaixo do nome (lista, cabeçalho, painel, ficha).
- Backfill: edge function `instagram-profile-backfill` (POST `{apply, cursor}`, 100 por página, `settings.edit`), dry-run por padrão.
  Tela: Configurações → Canais → "Nomes dos contatos do Instagram" (Ver o que muda → Aplicar).
- `webhook_events.payload`: payload bruto só de `message.*` do Instagram (tabela sem policy). `messages.external_url`: link instagram.com
  do post/story quando vier no payload → botão "Abrir no Instagram" no balão (o aviso de conteúdo que a Meta não libera continua igual).

## Notas de entrada: botões $ e estoque (17/10/2026)
- $ (`InvoiceFinanceEntry` em `purchases/InvoicesTab.tsx`): nota sem conta → abre o MESMO `EntryFormDialog` do Financeiro ("Nova conta a
  pagar") preenchido pela nota (`EntryPrefill`: companyId travado com `lockCompany`, fornecedor, "NF-e nº/série — fornecedor", total, emissão,
  competência, parcelas = duplicatas quando somam o total, conta padrão do fornecedor, chave nas observações) + `topSlot` com a nota e
  "vincular a uma que já existe" (`pur_invoice_fin_candidates`). Ao lançar: `pur_invoice_fin_link` (aceite de diferença se o valor mudou) +
  `pur_invoice_post` só Financeiro. Nota já com conta → `EntryDetailDialog` da conta. Sem `financial.ledger_create`/`ledger_view` → tela antiga
  (`FinanceReconcileDialog`).
- Estoque (`purchases/StockReconcileDialog.tsx`): tabela com seleção, busca, ações em lote (sugestão mais parecida / cadastrar como itens
  novos / desvincular), status Vinculado/Pendente/Lançado, menu ⋮ (portal); painel do item selecionado com busca no estoque, sugestões por
  semelhança (`similarity`: GTIN, palavras/abreviações, NCM), fator, lote/validade e "Cadastrar novo item"; rodapé vinculado × pendente em
  valor. Local de entrada do topo vale para as linhas sem local (gravado ao salvar). Salvar = `pur_invoice_post` só estoque.
- (17/10/2026) Conciliação de itens: "Novo local" cadastra `inv_locations` na própria tela (empresa da nota; exige `inventory.setup`) e já
  aplica. Sugestões de itens só aparecem para linha PENDENTE; linha vinculada mostra só "Trocar o item do estoque".
  Memória por fornecedor (`20261017100000_invoice_item_memory.sql`): trigger BEFORE INSERT `_pur_invoice_item_memory` em
  `pur_invoice_items` liga a linha ao item usado da última vez pelo MESMO fornecedor (código de barras → código do produto → descrição) e
  copia o fator. Notas já importadas: a tela faz o mesmo ao abrir (selo "como na última compra").
- (17/10/2026) Sugestões rápidas do `EntryFormDialog` = contas do plano (nome exato da conta, título "código — nome"): as mais usadas nos
  últimos 300 lançamentos do tipo + contas-chave (`SUGGESTION_CODES`) que existirem; clicar escolhe a conta e só preenche a descrição se vazia.

## Retenção de mídia (17/10/2026) — `20261017120000_media_retention.sql` + edge `media-retention-purge`
- Por org em `app_settings`: `media_retention_enabled` (padrão false), `purge_on_close_after_hours` (24), `purge_inactive_after_days` (30).
  Regras (`media_retention_candidates(org, limite)`, só LEITURA, service_role): conversa `closed` há mais de X horas (`closed_at`) OU mídia
  com mais de Y dias (por ARQUIVO, mesmo em conversa ativa); nunca contato com a tag `guardar-midia` (criada em toda org + trigger
  `zz_org_seed_media_tag`); nunca `avatars/` nem arquivo usado em `contacts.profile_pic_url`; arquivo usado por várias mensagens só sai se
  TODAS estiverem no prazo. Reabrir (tela ou `_reopen_closed_conversation`) tira o `closed` → a regra das horas deixa de valer.
- Órfãos: `media_retention_orphans(org)` — arquivo da org sem mensagem ativa nem foto de contato, com mais de 1 dia (upload de "enviadas"
  acontece antes da mensagem existir).
- Edge: cron de hora em hora (`media-retention-purge-hourly`, minuto 17) só nas orgs ligadas; tela (`settings.edit`) só a própria org,
  `dry_run` padrão true; apagar exige `confirm:true` e retenção ligada. Apaga SEMPRE com `storage.from(...).remove()` em lotes de 100
  (nunca DELETE em storage.objects), marca `messages.media_purged_at`, registra `audit_log` (`media.retention_purge`). Lógica em
  `media-retention-purge/logic.ts` (testada com cliente falso).
- Tela: Configurações → Automação e IA → Atendimento/SLA → "Retenção de mídia" (prazos, ligar/desligar, Simular, Apagar agora).
  Conversa ⋮: "Baixar mídias da conversa (.zip)" (`src/lib/mediaRetention.ts`, zip no navegador com `fflate` 0.8.2, nível 0) e
  "Guardar mídia deste contato" (liga/desliga a tag). Chat: `media_purged_at` → "📎 Mídia removida pela política de retenção" (legenda
  continua) e sem "Encaminhar". Arquivos: some da lista.

## Mídia privada (17/10/2026) — `20261017140000_private_media.sql` (fase 1) + bucket `public=false` (fase 2)
- O bucket `whatsapp-hub-media` (fotos/áudios/documentos do Atendimento, fotos de contato, imagens de aviso) deixa de ser público (LGPD).
  O banco CONTINUA guardando a URL "pública" (`messages.media_url`, `contacts.profile_pic_url`) só como identificador do arquivo
  (retenção, `_media_path`, busca). Nunca usar essa URL direto para mostrar/baixar.
- Front: `src/lib/signedMedia.ts` — `useMediaUrl(url)` (img/video/audio; assina em lote com `createSignedUrls`, 1 h, cache 50 min),
  `signMediaUrl(url)` (fetch, zip), `openMedia(url)` (abrir em outra aba, assina no clique). URL de fora do bucket volta igual; se
  assinar falhar, volta a URL original. Já ligado em: `MessageThread` (mídia), `Avatar` (toda foto de contato), Arquivos, zip da conversa.
- Policy `whatsapp_hub_media_read_member` (storage.objects, SELECT, authenticated): pasta da org do token + org/usuário ativos +
  (`avatars/` OU existe mensagem que o usuário enxerga com esse arquivo — passa pelo RLS de responsável).
- Servidor: `_shared/media-storage.ts` — `fetchMediaBytes` (nosso bucket pelo Storage com service role, resto por fetch) e
  `signedMediaUrl`. `send-operator-media` manda link assinado (7 dias) ao Zernio/UAZAPI e grava a URL "pública";
  `send-wa-notification` assina 1 dia; `transcribe-audio`/`process-ai-message` baixam pelo Storage. Código novo que precise de um
  arquivo do bucket TEM de usar esses helpers.
- Tarefas Diárias no topo (19/10/2026, `components/header/DailyTasksPopover.tsx`): abas Hoje (feitas/total) · Próximas (pendentes até 30 dias,
  agrupadas por dia — marcar = adiantar) · Atrasadas (pendentes vencidas, até 90 dias). "Minhas" (eu + sem responsável) ou "Toda a equipe"
  (`megacrm_daily_tasks_scope`). Bolinha = SÓ as minhas pendentes de hoje + atrasadas.

## Tarefas de todas as empresas (19/10/2026) — `20261019120000_tasks_all_orgs.sql`, `src/lib/tasksAllOrgs.ts`
- Quem tem 2+ organizações (my_orgs + a org em uso) vê em Tarefas (select "Empresa") e no Tarefas Diárias (chip "Todas as empresas") as
  tarefas de todas juntas, com etiqueta da empresa. Escolha guardada em `megacrm_tasks_company_scope`. NADA é duplicado (cada tarefa no seu org_id).
- Banco (SECURITY DEFINER, policies de tasks intactas): `tasks_all_orgs(from?, to?)`, `task_xorg_set_done(task, done, next_due)` (a próxima
  repetição é calculada no front com `nextFutureOccurrence` e criada na MESMA org), `task_xorg_save(id|null, org, p)` (edição só mexe nos campos
  enviados), `task_xorg_members(org)`. Regras por org: `_xorg_can(org, perm)` = membro ativo + `effective_permissions`; ver = `tasks.view` e
  (minha/criada por mim/sem responsável ou escopo "Todas"/admin daquela org; "Equipe" conta como só minhas); responsável tem de ser membro ativo
  da org. Apagar tarefa de OUTRA empresa não é oferecido. Super admin em suporte: só as orgs onde é membro + a em uso.
- `TaskFormDialog` aceita `companies` + `orgId`: com 2+ empresas mostra "Empresa" ao criar; tarefa de outra org salva por `task_xorg_save`.
- Typecheck do front: `npx tsc --noEmit -p tsconfig.app.json` (o `-p .` não checa nada — tsconfig raiz só tem references).

## Ponto — fase 1 (05/11/2026) — `20261105100000_ponto_base.sql`, rota `/ponto`, edge `controlid-push`
- Relógio facial Control iD **iDFace** como coletor (Portaria 671, art. 75 p.ú.). O CRM guarda no formato do REP-P (Anexo IX):
  `ponto_marks` (batida = AFD tipo 7: NSR, CPF, marcação e gravação com fuso, coletor, online/offline, SHA-256) e `ponto_records`
  (tipos 4 relógio e 5 funcionário; 2/6 reservados). NSR por EMPRESA (`fin_companies` = estabelecimento/CNPJ) em `ponto_nsr`, único
  contador para todos os tipos, com lock de linha (`_ponto_next_nsr`). Batidas e registros são IMUTÁVEIS (trigger `_ponto_immutable`,
  nem a service role altera/apaga) — correção vira ajuste (fase 2). Funcionário com batida não se apaga (só "Desligar").
- `ponto_employees` (CPF único por org, `device_user_id` = id do usuário no aparelho, sequência a partir de 1000; foto no bucket privado
  `whatsapp-hub-ponto/<org>/funcionarios/…`, JPEG ≤ 1 MB). Trigger `_ponto_employee_after`: registro tipo 5 (I/A/E) e fila
  `ponto_device_cmds` para os aparelhos da MESMA empresa (user_upsert / user_photo / user_delete).
- Aparelho (`ponto_devices`) em modo **Push**: `push_remote_address = …/functions/v1/controlid-push/<push_token>` (token na URL =
  autenticação; deploy `--no-verify-jwt`), período 30 s. A função busca `access_logs` (id > `last_log_id`) a cada 30 s e entre uma
  busca e outra entrega a fila (cadastros juntos em 1 `create_objects` — o iDFace 7.x NÃO tem `create_or_modify_objects`; lote com alguém que
  já existe é dividido 1 por 1 e o que existe vira `modify_objects`; fotos de 4 em 4 em `user_set_image_list`,
  `set_system_time` com a hora local do aparelho). Evento 7 + user_id → `ponto_register_mark` (só service_role, idempotente por
  `(device_id, device_log_id)`). Todo log vai para `ponto_device_logs` (diagnóstico). Sem resultado em 3 min → reenvia (5 tentativas).
- ASSUMIDO até o 1º teste com o aparelho: caminho `/push` e `/result` depois do token, filtro `where` do load_objects, fuso do campo
  `time` (decide por lote: UTC ou hora local, o que der mais perto de agora).
- Permissões `ponto.view` (batidas/funcionários), `ponto.manage` (cadastros, aparelhos, diagnóstico), `ponto.adjust` e `ponto.export`
  (fases 2 e 3). Valor legal (REP-P): exige registro do programa no INPI, certificado ICP-Brasil e atestado técnico (fase 3, AFD/AEJ).

## Recadastramento de associados (11/11/2026) — `20261111200000_recadastramento.sql`, rotas `/recadastro/:token` e `/recadastramentos`
- Página PÚBLICA `/recadastro/<token>` (sem login): o associado do AMAI 10 / AMAI Infinity informa titular, dependentes e manda as fotos
  dos documentos. Tudo passa pela Edge Function `recadastro-public` (sem JWT): `info` → `submit` (cria o envio `status='enviando'` + segredo de
  upload com hash em `recad_upload_keys`, 6 h) → `upload` (1 arquivo por chamada, base64; tipo conferido pelos bytes; ≤ 8 MB; 60 por envio) →
  `finish` (confere: foto do passaporte/comprovante, RG/CNH do titular e de cada dependente, certidão de casamento/união se houver cônjuge,
  sogro ou sogra; liga ao contato pelo WhatsApp; `status='novo'`). Limite 5 envios por IP a cada 30 min. Fotos são reduzidas no navegador
  (≤ 1800 px JPEG) antes de subir.
- Regras: AMAI 10 = 1 a 10 pessoas CONTANDO o titular (`people_count`); Infinity = pai, mãe, sogro, sogra, cônjuge e filhos (1 de cada,
  exceto filhos). Conferidas na função e na tela.
- Tabelas `recad_links` (token por org; "Gerar novo" desativa o antigo), `recad_submissions` (protocolo `recad_protocol_seq`),
  `recad_people`, `recad_files` (bucket PRIVADO `whatsapp-hub-recadastro/<org>/<envio>/…`). Permissões `recad.view` / `recad.manage`.
  A equipe só muda `status` (novo → em_analise → pendente → conferido → lancado, ou recusado) e `team_notes` (trigger `_recad_sub_guard`).
  `20261112170000_recad_conferido.sql`: "lancado" SÓ a partir de "conferido" (a extensão nunca lança envio que ninguém conferiu);
  `checked_at/by` e `launched_at/by` preenchidos pelo banco. Tela: abas "A conferir" · "Para lançar" (conferido) · "Lançados";
  botões `data-pocket-action="conferir"` / `"marcar-lancado"`; itens da lista com `data-pocket-item` + `data-pocket-status`.
- Formulário (12/11/2026): 5 etapas (Passaporte → Titular → Documentos → Dependentes → Conferência), "Tirar foto" (capture) separado de
  "Escolher arquivo", miniaturas com excluir, data em 3 caixas (dia/mês/ano), aviso de que tudo passa por conferência interna e só depois
  chega o login/senha do Portal. Link curto `/atualizar` = redirect no `vercel.json` para o token da AMAI (trocou o token → atualizar lá).
- Tela `/recadastramentos`: lista com filtros, detalhe com botões de copiar e `data-pocket="campo"` em cada valor (para copiar para o
  Pocket com a extensão do navegador), miniaturas dos documentos (link assinado 1 h), "Copiar tudo", link do formulário.
- AMAIA (modelo ativo, seção 7): manda `{link_recadastro}` (variável em `ai_agent_config.variables`); só sem conseguir usar o link segue o
  caminho pelo chat (foto → dados → dependentes → documentos → resumo).

- Central de Recadastramento (13/11/2026, `20261113090000_recad_central.sql`): `/recadastramentos` em 3 colunas (container query: ≥1040 px
  lista | cadastro | pendências; ≥760 px lista + cadastro; abaixo, um ou outro). Arquivos: `RecadastramentosPage.tsx` (lista, contadores,
  tempo real), `RecadDetail.tsx` (cadastro, documentos com visualizador, pendências, WhatsApp, observações, histórico), `recadShared.tsx`.
  Tabelas `recad_issues` (pendência aberta/resolvida, exclusão LÓGICA `deleted_at`; texto não se edita), `recad_notes` (observação: só
  inclusão), `recad_events` (histórico gravado pelos triggers; a tela só grava `whatsapp_aberto`). Autor/org sempre do banco
  (`_recad_child_fill`). Pendência aberta (nova ou reaberta) põe Novo/Em análise/Conferido em "pendente" (rótulo "Aguardando associado");
  `_recad_sub_guard` recusa conferido/lancado com pendência aberta (vale para a extensão do Pocket também) e deixa a equipe corrigir
  `holder_phone`. `team_notes` antigo virou a 1ª observação (campo mantido). WhatsApp: `wa.me` com mensagem editável só das pendências
  abertas (`buildWhatsMessage`) — nunca envia sozinho, nunca leva observação interna/CPF/documento.
- Formulário (13/11/2026): retorno "em até 5 dias úteis após o envio"; passaporte = até 2 fotos (frente e verso, juntadas numa imagem só
  no navegador, `joinFrontBack`) ou 1 PDF. `recadastro-public`: além de 5/IP/30 min, 3 envios por CPF em 24 h, 300 por link por hora,
  60 MB por envio, passaporte ≤ 2 arquivos, documento por pessoa/certidão ≤ 6.
- Arquivos do formulário (23/11/2026): cada foto/PDF é LIDO NA HORA em que é escolhido (`prepareFile`: foto reduzida a ≤ 1800 px JPEG,
  PDF copiado para a memória) — nunca guardar só a referência do `<input type=file>` para ler no "Enviar": no celular ela expira
  (app em segundo plano, câmera, iCloud/Google Fotos) e dava NotReadableError ("The requested file could not be read…"). Se mesmo
  assim falhar a leitura no envio, a tela pede para apagar e anexar de novo e o próximo Enviar cria um envio novo (o que ficou em
  'enviando' não conta para o bloqueio de CPF).

- Sem documento nenhum (14/11/2026, `20261114180000_recad_no_proof.sql`): caixa "Não tenho passaporte, contrato, título nem comprovante"
  no formulário → foto do passaporte/contrato opcional, `recad_submissions.no_proof = true` (travado no `_recad_sub_guard`) e a função
  cria a pendência "Associado informou que não tem…" (trava Conferido/Lançado até a equipe/jurídico decidir). AMAIA (seção 7-0A e
  `lembrete_final`): manda o link com essa orientação, nunca confirma nada; processo/Procon/contrato → [JURIDICO].

- Equipe completa o cadastro (16/11/2026, `20261116120000_recad_team_edit.sql`): com `recad.manage`, a Central anexa documentos em cada
  ponto ("Anexar arquivo" → Storage `<org>/<envio>/equipe-<uuid>.<ext>`, policy de INSERT só nesse formato; `recad_files.uploaded_by`;
  o trigger confere caminho, dono e que o arquivo existe), edita dados do titular/passaporte ("Editar dados"; travados: org, link, protocolo,
  consentimento, IP, navegador, criação, no_proof), inclui/corrige dependentes e tira do "Incompleto" ("Concluir envio"; `completed_at` pelo
  banco). Nada se apaga. Histórico: `dados_editados`, `dependente_incluido/editado`, `documento_equipe`. Nos triggers SECURITY DEFINER o
  teste de "é a equipe" é `auth.uid() IS NOT NULL` (lá `current_user` é o dono, nunca 'authenticated').

- Tela nova (16/11/2026): centro com abas Resumo · Titular · Dependentes · Documentos (as abas fechadas ficam no DOM com `hidden`, então
  os `data-pocket` continuam lá para a extensão — ler por `textContent`); direita "Ações e pendências" (status, WhatsApp, conferir/lançar,
  pendências com caixinha, atalhos, observações, últimas 4 ações do histórico). O centro é `@container` (grades por largura do centro); a
  raiz da página é `@container/page` (o voltar do celular usa `@min-[760px]/page:hidden`). "Baixar todos" = zip no navegador (`fflate`).
  Lista: filtros Todos · A conferir · Aguardando retorno · Com pendência · Prontos · Lançados · Recusados · Incompletos (padrão: Todos).

- Excluir documento (16/11/2026, `20261116150000_recad_file_delete.sql`): lixeira em cada miniatura da aba Documentos (`recad.manage`).
  Exclusão LÓGICA: `recad_files.deleted_at/deleted_by` (só essa coluna pode mudar, 1 vez; o banco põe now() e auth.uid()); o arquivo fica no
  Storage, a tela filtra `deleted_at is null` e o histórico grava `documento_excluido`.

- Bloqueio de repetição (18/11/2026): `recadastro-public` recusa novo envio de CPF que já tem recadastramento enviado (status novo, em_analise,
  pendente, conferido ou lançado; recusado e incompleto não contam) — `check_cpf` na etapa do Titular (só sim/não, antes dos documentos) e de
  novo no `submit` (`code: 'duplicate'`, 409). Tela "Você já fez o recadastramento" com "Digitei o CPF errado". Central: filtro "Repetidos"
  (agrupa por CPF, mais antigo primeiro) e selo "Enviou Nx" nos envios antigos do mesmo CPF.

- Confirmação aos prontos (18/11/2026): botão "Enviar confirmação" na Central → `RecadConfirmDialog` (texto editável com `{nome}`, número
  UAZAPI, intervalo ~10/15/25 s ±30 %, pausar/continuar; a tela precisa ficar aberta). Edge `recad-confirm` (recad.manage): 1 envio por chamada,
  só conferido/lançado, recusa repetir (evento `confirmacao_enviada` em recad_events; `force` ignora), copia no Atendimento se já houver
  conversa (o webhook UAZAPI ignora o que a API manda). Lista: selo "Avisado" e filtro "Prontos sem aviso". Índice de filtro sempre pelo
  rótulo (`FI_PRONTOS`): com filtro novo o cartão "Prontos para lançar" mostrava o número dos Repetidos.

## E-mail do sistema (16/11/2026) — `_shared/system-mail.ts`, `public/email/*.html`
- Remetente `naoresponda@amaipark.com` = APELIDO (alias) da caixa `diretoria@amaipark.com`: o login SMTP é a diretoria, o remetente é o
  naoresponda (`system_smtp_from`; no GoTrue `SMTP_USER`=diretoria, `SMTP_ADMIN_EMAIL`=naoresponda). Hostinger, smtp.hostinger.com:465 SSL. Duas pontas:
  1. **Login (GoTrue)**: convite, esqueci senha, confirmação → `.env` da VPS (`SMTP_*`) + no compose do auth
     `GOTRUE_MAILER_SUBJECTS_*` (português) e `GOTRUE_MAILER_TEMPLATES_*` = `https://crm.amaipark.com/email/<convite|senha|confirmar|link|troca>.html`
     (Go template, `{{ .ConfirmationURL }}`; gerados com `brandMail`). Sem SMTP o convite falha com "Error sending invite email" e nada é criado.
  2. **Avisos das Edge Functions**: `sendSystemMail(orgId, {to, subject, html, text})` — cliente SMTP próprio (TLS direto, AUTH LOGIN),
     credenciais cifradas em `public.org_settings` (`system_smtp_user/pass/host/port/from_name`; usa a da org ou, sem ela, a primeira que
     houver). Nunca derruba quem chama. `brandMail()` = layout com logo/botão/rodapé "não responda".
     Usado em `public-signup` (cadastro recebido + aviso aos admins ativos, link só da credencial `app_url`) e `manage-team-member` approve
     (acesso liberado). Configuração: script `emailcrm.py` na VPS (nunca `email.py`: esconde a biblioteca `email` do Python) (pede a senha com getpass, testa, guarda cifrada, ajusta auth, copia funções).

## Celular / PWA (16/11/2026)
- Abaixo de 768 px (`useIsMobile`, `src/hooks/useIsMobile.ts`) o `Header` vira `MobileTop`: faixa da marca (logo + "ORG CRM" + curva
  azul/verde) · faixa de suporte em cartão (`SupportBanner variant="card"`) · botões quadrados (`MOBILE_BTN` em `layout/mobileChrome.ts`):
  menu, Tarefas, Lembretes (ícone de despertador), Avisos, Nova venda, Criar. Monta SÓ uma das versões (celular OU computador) para não
  dobrar carregamentos. O topo grava a altura em `--mh`; painéis dos botões (`mobile` prop) abrem `fixed` logo abaixo, largura da tela.
- Menu do celular (`MobileNav`): marca, busca (evento `OPEN_SEARCH_EVENT`), grupos com ícone em bloco, rodapé com troca de org
  (`OrgSwitcher inDrawer`), usuário, tema e sair (no celular o tema e o sair saíram do topo).
- Altura: `AppLayout` usa `h-dvh` (não `h-screen`: no iPhone escondia a caixa de mensagem); área segura: topo no `MobileTop`
  (`env(safe-area-inset-top)`), inferior no `<main>`. `theme-color` acompanha o tema (AppUserProvider). Manifest azul.
- Atendimento no celular: conversas em cartões (`inbox.css` @max 767px), título com ícone e subtítulo, etiqueta do número = nome
  do canal ("Amai Park") antes do telefone, cabeçalho da conversa compacto (nome em 2 linhas), caixa de mensagem com textarea
  `min-width:0` (antes o botão Enviar saía da tela). Iniciais do `Avatar` com cor pelo nome (claro/escuro via `[[data-theme=dark]_&]` —
  o `dark:` do Tailwind aqui segue o sistema, não o tema do CRM).
- Teste de tela: `pw_mob.js` (scratchpad) simula sessão e dados do Atendimento em 390/360/768/1366.

## Jurídico (12/11/2026) — `20261112180000_juridico.sql`
- Marcador `[JURIDICO]` na resposta da AMAIA (seção 7-B do modelo ativo: todo caso de inadimplência) = handoff para o jurídico:
  `process-ai-message::routeToLegal` põe a conversa com `app_settings.juridico_member` (se ativo; senão rodízio) no MESMO update do
  handoff, etiqueta "Jurídico" no contato e aviso por UAZAPI aos `wa_notify_recipients` com o assunto `juridico`. Tudo best-effort.
  `test-agent-profile` devolve `simulated_actions.legal`. Tela: Configurações → Notificações WhatsApp (responsável do jurídico + assuntos
  Financeiro/Jurídico por destinatário).

## Monitoramento (12/11/2026) — `20261112190000_monitoring.sql`, rota `/monitoramento`, edge `monitor-alerts`
- `monitor_overview()` (tela, `dashboard.view`) = `_monitor_data(org)` + alertas: envio por número em 24 h (enviadas/entregues/lidas/
  falhas/presas em "enviado" +30 min — só oficial: o UAZAPI não devolve entrega), motivos de falha, clientes esperando (+10 min),
  AMAIA por canal, custo da IA (ai_usage_log), gasto estimado do WhatsApp no mês (modelos por categoria × preço INFORMADO pela empresa em
  `app_settings.wa_price_*_cents`, limite `wa_budget_month_cents`), última mensagem de cliente recebida, cron com erro.
- `monitor_check(org)` (service role) = lista de alertas; edge `monitor-alerts` (cron `monitor-alerts-15min`, só se houver destinatário
  com o assunto `monitoramento`) manda por UAZAPI, 1x a cada 2 h por tipo (`monitor_alert_log`). Liga/desliga: `monitor_alerts_enabled`.

## Servidor próprio (VPS) — desde 11/11/2026
- Supabase self-hosted em `/opt/amai-crm-supabase` (projeto docker `amai-crm`), API pública `https://api-crm.amaipark.com` (Caddy publica só
  `/auth|rest|storage|realtime|functions/v1` e `/graphql/v1`). O Supabase da nuvem (`hneqnopjvvwquyqogwdu`) ficou só como cópia antiga.
- Edge Functions: o código vai em `/opt/amai-crm-supabase/volumes/functions/<nome>/` (o roteador `main` chama pela pasta); depois
  `docker restart amai-crm-functions`. `supabase functions deploy` NÃO vale mais para produção.
- Migrações: rodar no banco da VPS com `psql -U supabase_admin` + `set role postgres` (donos = postgres, como na nuvem).
- Vercel: `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` apontam para a VPS (o build usa `SUPABASE_*`, não `VITE_*`).

## Sócios e Planos (29/11/2026) — `20261129100000_socios.sql` + `20261129120000_socios_lista.sql` + `20261129140000_socios_completo.sql`
Rotas `/socios` (lista), `/socios/novo` e `/socios/:id` (cadastro com abas), `/planos` (catálogo) e `/planos/:id` (editor + aditivo). Regras no PROMPT MESTRE do módulo.
- Tabelas: `soc_plans` (versionado: `version`/`root_id`, estado comercial rascunho|ativo|inativo|legado|arquivado, regras ESTRUTURADAS — vigência,
  manutenção, renovação, transferência, regra de dependentes, `paying_people_max`, `child_free_age`, cedente/CNPJ, marco de início; desconhecido =
  'a_validar', nunca inventado), `soc_plan_prices` (lote × pessoas × vigência; preço de plano publicado não se altera — encerra `valid_to` e inclui
  outro — na tela, botão **Alterar valores** = `soc_plan_price_change(plano, vale_de, itens, nota)`, tudo numa transação, `20261203140000`), `soc_plan_documents` / `soc_member_documents` (bucket privado `whatsapp-hub-socios/<org>/<planos|socios>/<id>/…`, SHA-256, exclusão
  lógica), `soc_addenda` (minuta_revisao → aprovado_juridico → publicado_aceite | revogado; cláusulas pendentes liberadas uma a uma),
  `soc_addendum_acceptances` (aceite individual com forma, data, evidência, versão/hash, dependentes validados), `soc_plan_events` e `soc_events`
  (histórico com antes/depois e motivo — GUC `whatsapp_hub.soc_reason`), `soc_members`, `soc_dependents` (status ativo|retirado com motivo, `doc_status`;
  sem DELETE), `soc_installments` (aquisição; escrita exige `socios.finance`).
- **Situações separadas**: `contract_status`, `registration_status`, `facial_status` (informado pela equipe; sem integração Control iD), `addendum_status`,
  `has_agreement`; financeiro e acesso CALCULADOS (`_soc_rows`); `pocket_status` = espelho do Pocket (só importação). Contrato, plano e aditivo do sócio
  só mudam por função com motivo (`soc_member_set_contract`, `soc_member_change_plan`, `soc_member_addendum`) — os guards usam a GUC `whatsapp_hub.soc_rpc`.
  Transferido só se `transfer_rule='sim'`. Sócio novo nasce rascunho/aguardando. Limite de pagantes no banco (`_soc_dep_rules`; sem data = pagante).
- Planos: plano novo pela tela nasce rascunho; `soc_plan_set_status` publica só com regras validadas, cedente, nada "a validar" em vigência/
  manutenção/transferência e preço vigente; regra de plano publicado não muda (`soc_plan_duplicate` cria versão nova). `rules_status='validado'` e
  aprovação/publicação/revogação de aditivo exigem `socios.addendum_approve` (ninguém tem por padrão, só admin). Publicar aditivo põe os sócios da
  família em "disponível"; nenhuma cobrança de manutenção é gerada (só simulação em `socRules.ts`: titular + dependente × validados; exigível no mês
  seguinte à abertura real da 1ª fase `phase1_opened_on`; sem retroatividade). Seeds: PRIME ANUAL (ativo, preços do 1º lote migrados "conferir com a
  diretoria"), AMAI 10/Infinity/Vitalício legados, aditivo Infinity como MINUTA (3.5, 6.1, 7.1 pendentes).
- **CPF protegido**: `authenticated` não lê `soc_members.holder_cpf` (privilégio por coluna) — sempre listar colunas (`MEMBER_COLS`/`MEMBER_SELECT`).
  Completo só com `socios.cpf` via `soc_member_cpf` (fica no histórico). Permissões: `socios.view/manage/cpf/export/finance/plans/addendum_approve`.
- Concorrência: telas gravam com `.eq('updated_at', …)`; sem linha de volta = "outra pessoa alterou".
- Canais de venda (`20261129160000_planos_canais.sql`): `soc_plans.sale_channels` (site, bilheteria, totem, atendimento) + `site_order`; trigger
  `_soc_plan_channels` zera os canais de plano que não é "ativo" (legado continua existindo para os sócios, mas não vende em canal nenhum).
  Vitrine do site: `soc_public_plans(org)` (só ativo + canal site + preço vigente; SEM grant para anon — o site chama pelo servidor).
- Menu: grupo "Parque" (Sócios, Planos e passaportes, Recadastramento) — onde entram bilheteria, quiosques, totens e site.
- Barra no modelo do Pocket (30/11/2026, `socios/ActionBar.tsx`): Ações ▾ · + Novo · Editar · (Planos: Arquivar) + Filtro avançado
  (Campo · Condição · Valor) + legenda de situação + botões editar/ver e bolinha de situação em cada linha. Sócios: as Ações valem para os
  MARCADOS (sem marcados, o aberto no resumo) — contrato pendente/ativar/inativar/transferir/rescindir passam um a um por
  `soc_member_set_contract` com o motivo (`BatchContractDialog` mostra quem o banco recusou); baixa manual e contrato abrem a aba do sócio.
  O filtro avançado de Sócios vira os filtros do servidor (`soc_members_page`); o de Planos filtra na tela. Sem "Excluir" de sócio (não se
  apaga); Resetar senha/Link de pagamento/Inadimplente manual do Pocket ficam de fora até existirem (portal, cobrança, financeiro calculado).
- Telas: lista (`SociosPage` + `SociosListParts`), cadastro (`MemberEditorPage` + `MemberTabs`, `formParts`), planos (`planos/PlanosPage`,
  `planos/PlanEditorPage`). Painéis laterais decidem pela LARGURA DA ÁREA (ResizeObserver/ref), não da janela. Testes: `pw_soc2.js` (lista),
  `pw_full.js` (telas 2–4) e `rules.test.mjs` (regras) no scratchpad; SQL testado em Postgres local com stubs.

## Site e vendas de passaportes (30/11/2026) — `20261130090000_site_vendas.sql`, rotas `/site/:slug/*` (pública) e `/parque/site`
- Layout no modelo dos sites de parque do Pocket (pedido do Gabriel, 30/11): barra escura + menu em pílula aqua, faixa azul com título amarelo
  contornado e onda, atalhos, carrossel de atrações, cards "Eu quero!", redes sociais (`site_settings.social`, só links https), rodapé em colunas,
  botão flutuante de WhatsApp. Compra em 3 PASSOS (`/comprar` → passaporte; `/comprar/:planId` começa no 2 → quantidade com +/−; 3 → carrinho,
  Nome/E-mail/CPF/Telefone/CEP/Cidade/Estado, CEP preenche cidade/UF, dependentes opcionais, aceite, "Pagamento via PIX"). Pedido guarda CEP/cidade/UF
  e o sócio criado recebe o endereço. Sem cupom e sem botão de cartão até existirem de verdade.
- Site público (sem login, `routes/site/SitePublic.tsx`): início (capa, atrações com fotos, passaportes, quem somos, dúvidas), `comprar/:planId`,
  `pedido/:code` (Pix + acompanha a cada 5 s), `minhas-compras` (CPF + e-mail). `/site` redireciona para `/site/amai`. Cores fixas do manual.
  Fotos padrão em `public/site/img/<nome>.jpg` (+ `-p.jpg` menor); a equipe troca em Parque → Site (bucket PÚBLICO `whatsapp-hub-site/<org>/…`,
  só INSERT com `site.manage`; trocar = subir outra).
- Edge `site-public` (sem JWT): `site` / `checkout` / `status` / `my_orders`. Org pelo apelido (`site_settings.public_slug`, site ligado). Vitrine =
  `soc_public_plans(org)` (ativo + canal site + preço vigente; por pessoas vale o lote mais alto). Contrato = último `soc_plan_documents` 'contrato'
  (link assinado 1 h). Checkout confere preço, CPF, pagantes (titular + dependentes acima de `child_free_age`) ≤ pessoas, aceite; limites 5/IP/30 min,
  3 aguardando/CPF/24 h, 300/site/h; mesmo CPF+preço aguardando = devolve o mesmo pedido. ASAAS: cliente por CPF, Pix vence amanhã (Acre),
  `externalReference = 'site:<pedido>'`. Vencido → `expirado` e a cobrança é apagada no ASAAS.
- `fin-asaas-webhook`: externalReference `site:` → `site_order_paid` (idempotente; pagamento SEMPRE registrado; sócio novo origem 'site',
  "aguardando documentos"/"pendente de análise", dependentes que não passam nas regras vão para o histórico; erro vira `error_message`).
  Estorno/contestação só marcam o pedido. Permissões `site.view` / `site.manage` (dadas a quem tem `socios.manage`).
- Domínio amaipark.com ainda não aponta para o site.

## Site: cartão Getnet + desconto no Pix (03/12/2026) — `20261203090000_site_cartao_getnet.sql`
- Layout do site no modelo de amaipark.com/amai-prime: barra (Central de Atendimento / Entrar = Minhas compras / Comprar agora), capa com
  camada turquesa + nome do 1º plano + chips + cartão do passaporte (`public/site/cartao/frente.jpg`), aviso laranja (`notice`), simulador
  "Quantas pessoas" (`Simulator`: Só você / Você + N, lote, preço) + forma de pagamento → `comprar/:planId?p=<pessoas>&m=pix|card`.
  Compra em 3 passos: Escolha o plano → Seus dados (endereço com rua/número; obrigatórios no cartão) → Confira e pague. `retorno` = volta da
  Getnet → último pedido da aba (`lastOrder()` em sessionStorage).
- `site_settings`: `card_enabled`, `card_max_installments` (só o que o site MOSTRA; parcelas reais = configuração da Getnet), `pix_discount_pct`
  (0–30; servidor calcula `pixPrice`, o site mostra igual), `company_doc` (rodapé). `site_orders`: `payment_method` pix|card, `list_cents` (tabela),
  `amount_cents` = cobrado, `getnet_intents[]`, `getnet_redirect_url`, `getnet_intent_at`, `getnet_payment_id`, `card_installments`, holder_street/
  number/district/complement (vão para o sócio em `site_order_paid`).
- Getnet Web Checkout (`_shared/getnet.ts`): token `POST {api}/authentication/oauth2/access_token` (client_credentials) → `POST
  /dpy/web-checkout/v1/payment-intent` (centavos; product_type 'service'; billing_address exige rua+número; order_id `<code>-<tentativa>`;
  expira 1 h) → o cliente vai para `redirect_url` (tela da Getnet; cartão não passa pelo CRM). Hosts: homolog `api.pre.globalgetnet.com`,
  produção `api.globalgetnet.com`. `site-public` `card_pay` reabre/gera o link (reaproveita < 50 min sem erro).
- `getnet-webhook` (sem JWT, `?org=`): Basic auth (getnet_webhook_user/pass, comparação em tempo constante) → acha o pedido por
  `getnet_intents` → CONFERE `GET /payment-intent/{id}` (status paid + registro Authorized; valor ≥ pedido) → `site_order_paid`. Corpo dizendo
  "Authorized" sozinho não baixa. Negado = `error_message` (pedido segue aguardando; cliente tenta outro cartão). Falha na Getnet = 500 (reenvia).
- `getnet-admin` (financial.setup) + tela Configurações → Integrações → Getnet (`GetnetSettings.tsx`): testa o token antes de salvar, gera
  usuário/senha do aviso e faz `PUT /technical-configurations` (success/error → `/site/<slug>/retorno`, domains, cores, notification). Se a
  Getnet recusar, mostra URL/usuário/senha para cadastrar no portal. `business` = lê bandeiras/parcelas (só leitura).
- Instalação na VPS: `getnet-vps.txt` (simula; `--aplicar`), confere hash da site-public de produção antes de trocar.

## Sócios ↔ Pocket na transição (30/11/2026)
- Importação do Pocket (script `pocketimp.py` na VPS, fora do repo): planilha "Exportar" de Associados + situação (bolinha) lida da tela.
  Sócio novo = origin 'pocket', `external_ref = 'pocket:<Título>'`, `pocket_status`; quem já existia (mesmo CPF) só tem os campos VAZIOS completados.
  Repetir não duplica. O Exportar do Pocket não traz telefone/endereço/nascimento/dependentes — isso vem do recadastramento.
- `titulo` (nº do passaporte) = Título do Pocket (`20261130160000_socios_numero.sql`). Lista ordena por nº DECRESCENTE por padrão
  (`soc_members_page` sort `numero_desc`, igual ao Pocket); títulos das colunas Nº/Titular/Contrato/Próx. venc. ordenam ao clicar.
- Campos do Pocket no cadastro (`20261130140000_socios_pocket_campos.sql`): `holder_phone2`, `process_number`, `payment_day`,
  `maintenance_frequency`, `maintenance_cents`, `payment_method_note`. `MEMBER_SELECT` = `MEMBER_COLS` (uma lista só: coluna fora da lista
  carrega vazia e o salvar apagaria o valor).
- Aba "Pocket" do sócio (`PocketTab.tsx`, `20261130200000_socios_lancar_pocket.sql`): campos com `data-pocket` (mesmos nomes da Central de
  Recadastramento + titulo, titular_rg/telefone/cep/endereco/numero/bairro/complemento/cidade/uf, pessoas, data_inicio, data_renovacao,
  dia_pagamento, frequencia, manutencao, nr_processo, forma_pagamento; dependentes em `data-pocket-dependente`) e botão
  `data-pocket-action="marcar-lancado"` → `soc_member_pocket_launched(p_member, p_undo)` (`pocket_launched_at/by`, só pela função, histórico).
- Ligação recadastramento → sócio pelo CPF: script `socpocket.py` (SQL `recad_link.sql` no scratchpad): 1 envio por CPF (lançado > conferido >
  pendente > em análise > novo), só completa campos vazios, dependentes só se o sócio não tem nenhum; erro num sócio não para os outros.
- Carteirinha (`cardsHtml`): arte oficial em `public/site/cartao/frente.jpg|verso.jpg` (verso com QR e código apagados), 1 face por página
  85,6×54 mm; código = nº do passaporte (dependentes nº-1, nº-2…); QR com `qrcode-generator` 1.4.4.
- Lista na transição (`20261130240000_socios_pocket_lista.sql`): bolinha = situação do Pocket enquanto o contrato no CRM não é vigente;
  chips "Ativos no Pocket" e "Não lançados no Pocket" (sem marcação, ignorando rescindido/transferido/inativo); filtros `pocket` e `launched`;
  Ações → "Marcar como lançado no Pocket" para os marcados; "✓ Pocket" embaixo do nº.

## Cobrança das parcelas dos sócios (30/11/2026) — `20261130260000_socios_cobranca.sql`, edge `soc-cobranca`
- `soc_charges` (1 em aberto por parcela, índice `soc_charges_one_open`); a tela só LÊ (socios.view); grava só a edge (service role).
- `soc-cobranca` (`socios.finance`): `create {installment_id, billing_type PIX|BOLETO}` → cliente ASAAS pelo CPF do titular (procura antes de
  criar; guarda `soc_members.asaas_customer_id`), vencimento passado vira hoje (Acre), boleto ≥ R$ 5, `externalReference = 'soc:<cobrança>'`;
  `cancel {charge_id}` (DELETE no ASAAS). Mesma conta ASAAS do Financeiro (credenciais da org).
- `fin-asaas-webhook`: `soc:` → `soc_charge_paid` (parcela 'paga' com a data do pagamento, idempotente) / `soc_charge_refunded` (volta a 'aberta').
  Eventos `cobranca_emitida/cancelada/paga/estornada` no histórico.
- Tela (`memberCharges.tsx`, aba Parcelas): botões Pix/Boleto por parcela aberta; com cobrança em aberto: Copiar Pix, Copiar link, Abrir,
  WhatsApp (wa.me com texto pronto — não envia sozinho) e Cancelar; "Paga"/cancelar manual somem enquanto há cobrança em aberto.

## Extensão "AMAI — Sócio do CRM para o Pocket" (01/12/2026) — `tools/extensao-pocket/`
- Chrome MV3, instalada à mão (Modo do desenvolvedor → Carregar sem compactação). `crm.js`: na aba Pocket do sócio (`[data-pocket-socio]`) botão
  "Copiar para o Pocket" lê os `data-pocket` (exige "Mostrar CPF") e guarda em `chrome.storage.local` (30 min). `pocket.js`: com o "Novo cadastro"
  de Associados aberto, "Preencher com o sócio do CRM" preenche pelos `name` do Pocket (NOME_ASSOCIADO, CPF, DATA_NASCIMENTO, RG, ENDERECO,
  NUMERO, BAIRRO, COMPLEMENTO, CIDADE, UF, CEP, TELEFONE, WHATSAPP, EMAIL, DATA_INICIO_PLANO, DIA_PAGAMENTO, DATA_RENOVACAO, NR_PROCESSO,
  VALOR_MANUTENCAO, OBS_PLANO = "Forma Pagamento", FREQUENCIA select), apaga o dado guardado e NUNCA salva. Plano (busca PLANO_COD) e
  dependentes ficam com a equipe; o Título (ID) é gerado pelo Pocket e anotado no CRM.

## Login novo e desconexão após 8 h sem uso (01/12/2026)
- `routes/auth/LoginPage.tsx`: arte oficial "Sistema AMAI Park" (`public/login/arte.jpg` / `arte-p.jpg`, recortada da arte enviada, SEM o
  cartão desenhado) + cartão azul-noite com o logo (`/site/logo.png`), e-mail/senha, "Esqueceu sua senha?", Instalar app (Android =
  `beforeinstallprompt`; iOS = instrução do Safari; some quando já está instalado) e "Notificações ativas" só se `Notification.permission`
  = granted. Cores fixas da marca. Login só por e-mail (equipe não tem CPF cadastrado).
- `src/lib/idleLogout.ts` + `AuthProvider`: `megacrm_last_active` marcado a cada minuto com a aba visível; ao abrir com mais de 8 h sem
  marca (ou voltar a aba depois de 8 h escondida) → `signOut` e o login mostra o aviso (`megacrm_logout_reason` no sessionStorage).
  No servidor: `GOTRUE_SESSIONS_INACTIVITY_TIMEOUT=8h` no serviço auth do docker-compose (script `sessao8h.py`).

## Agente de IA numa aba só (01/12/2026) — `routes/ai-agent/AgentWorkspace.tsx`
- As abas "Agente" + "Modelos" viraram a aba **Agente** (`?tab=profiles` abre ela): Status (agente/WhatsApp/Instagram, temperatura, máx. tokens) ·
  Regras fixas (Base Global, `ai_agent_config.guardrails_prompt`) · Fase ativa (`ai_agent_profiles` is_active — texto editável, Trocar fase =
  RPC `activate_agent_profile` com motivo e confirmação, Duplicar = rascunho, Gerenciar fases = lista antiga `AIAgentProfiles`) · Variáveis
  (`checkVars`: repetida/sem chave bloqueiam o salvar; "não usada"; variável usada no texto sem existir = aviso vermelho) · Prompt final e
  "Testar a AMAIA" ao lado (Edge `test-agent-profile`, usa o que está SALVO) · Configurações avançadas (chave OpenAI, modelo, fuso, funil).
- Um Salvar só (barra no rodapé) grava `ai_agent_config` e, se mudou, o texto da fase ativa. `AIAgentSettings.tsx` ficou sem uso (não apagado).
- Variável sem valor vai "crua" ({chave}) para a IA (`applyVariables` mantém o placeholder) — por isso a tela avisa.
- Troca de prompts por script (revisão do relatório 01/12): `amaia.py` na VPS — simula; `--aplicar` guarda cópia em `/root/amaia_backup_*.json`,
  troca a Base Global, cria o modelo novo (cópia do ativo com o texto novo; o antigo fica rascunho), ajusta `secao_vendas`/`regra_criancas`/
  `lembrete_final` e grava `ai_agent_profile_activations`; `--voltar <arquivo>` desfaz.

## Recadastramento pela equipe + arquivos seguros (02/12/2026) — `20261202100000_recad_equipe_seguranca.sql`
- Quem não consegue usar o link: a AMAIA transfere ([HANDOFF]) e a atendente clica **Novo pela equipe** na Central (`RecadTeamCreate.tsx`) →
  `recad_team_create(p)` (recad.manage; exige `authorized:true` = o associado autorizou; CPF com dígito verificador; e-mail/WhatsApp conforme o
  acesso ao portal; mesmo bloqueio de CPF repetido do formulário). Nasce "Incompleto" com `created_by` (travado para a tela) e `user_agent='equipe'`,
  evento `criado_equipe`; a equipe anexa documentos, inclui dependentes e clica "Concluir envio". Não passa pelo limite de 5 envios/IP do formulário.
- Segurança (depois do ataque ao sistema anterior por foto com script, 01/12): arquivo enviado de fora nunca roda no nosso servidor (Storage =
  objeto, sem PHP; formulário confere o tipo pelos bytes). Buckets públicos sem tipos que rodam script: logos sem SVG; mídias do agente só
  imagem/vídeo/áudio/PDF. Logo de empresa só PNG/JPG. `openMedia` abre na aba só imagem/vídeo/áudio/PDF — qualquer outro arquivo do Atendimento
  (ex.: .html/.svg mandado por cliente) baixa (`?download=`).
- Situação do CRM vence a do Pocket (02/12/2026, `20261202120000_socios_situacao_crm.sql`): bolinha do Pocket só com contrato em aberto
  (rascunho/aguardando); encerrado/rescindido/transferido no CRM saem de "Pendentes" e "Não lançados no Pocket"; divergência nova
  "CRM: encerrado · Pocket: ativo (atualizar o Pocket)" e "CRM: vigente · Pocket: inativo".

## Site e vendas — CMS e painel novo (02/12/2026) — `20261203120000_site_cms.sql`, edge `site-admin`
- Site público = cópia fiel de amaipark.com/amai-prime (`routes/site/public/*`: `PrimePage` com o painel "Quantas pessoas" 1..máx,
  `CheckoutPages` Dados → Confira (documentos + declarações + aceite) → Pedido/Pix/Getnet, `InfoPages`, `SiteChrome`). Fontes próprias em
  `public/site/fonts/` (Baloo 2 / Plus Jakarta / Caveat), tudo escopado em `.amai-site` (`site.css`). Rascunho do checkout em sessionStorage
  (`amai_site_checkout`). Rastreamento (GA4/Pixel) só carrega depois do aceite (`amai_site_consent`).
- **Preço, lote, vigência, contrato e regras vêm SÓ de Planos e passaportes** (`soc_public_plans` via `site-public`). Texto do site usa tokens
  `{plano} {vigencia} {VIGENCIA} {max_pessoas} {idade_gratis} {lote}`; token sem valor esconde o trecho. NUNCA escrever "36 meses"/preço no texto:
  o AMAI PRIME é 12 meses e isso vem do plano. `*x*` = destaque amarelo.
- `site_content` (1 por org): `draft` + `published` + `published_version`; `site_content_history` (cada publicação), `site_media` (biblioteca,
  bucket público `whatsapp-hub-site/<org>/midia/…`, trigger confere a pasta da org; remover = `deleted_at`), `site_audit` (trilha).
  Escrita do conteúdo SÓ por RPC (`site.manage`, `_site_cms_guard`): `site_content_save_draft(conteudo, base)` (concorrência otimista pelo
  `draft_updated_at`), `site_content_publish(nota)`, `site_content_restore(versão)` (volta para o RASCUNHO), `site_content_discard()`.
  O site público lê `published`; `?previa=1` lê o `draft` (RLS, precisa estar logado com `site.view`).
- `site_settings` ganhou `sales_enabled` (chave geral das vendas), `featured_plan_id`, `ga4_id`, `meta_pixel_id`; `site_orders` ganhou `lote` e
  `accepted_docs` (montado no servidor: versão do plano/contrato/conteúdo/privacidade + texto aceito + data).
- Painel `/parque/site` (`SiteAdminPage` + `admin/*Tab.tsx`): Visão geral (KPIs, páginas, publicação, integrações) · Páginas e conteúdo ·
  Aparência e mídia · Checkout · Pedidos (filtros, CSV, gaveta com "Conferir no ASAAS/Getnet" = `site-admin` `reconcile`) · Configurações.
  Prévia em iframe 1440/390, Publicar com nota, Histórico com restaurar. Boleto aparece como "Não integrado". Regimento entra oculto.
- Testes: `pw_site3.js` (site 1440/390), `pw_admin3.js` (painel) com `site_mock.js` no scratchpad.

- Visual novo (04/12/2026, telas do Gabriel): cabeçalho "Site e Vendas" com pílula Ver loja | domínio (`shopUrl`: site_domain ou /site/slug),
  abas em botões (Visão geral · Páginas e Conteúdo · Banners e Mídia · **Produtos** · Pedidos · Checkout · Configurações). Visão geral: capa com a foto
  do hero publicado, Status da Loja (site/checkout com chave, pagamento integrado via site-admin overview, https), KPIs de 30 dias × 30 anteriores
  (mesma janela do gráfico: dias do Acre), gráfico de faturamento por dia (SVG, dica ao passar), Acesso rápido, Produtos em destaque (planos do site com
  menor preço vigente), Conteúdo do site, Pedidos recentes. Produtos (`ProductsTab.tsx`) = planos de `soc_plans_overview` por família, vendas/faturamento
  de 7 dias, exportar; editar/criar vai para Planos e passaportes (sem cadastro paralelo). Cupons, campanhas, variações/kits, entrega e boleto das telas
  do Gabriel NÃO existem no banco — não mostrar número inventado. Tabela dentro de overflow-x-auto com `sr-only`: o wrapper precisa de `relative`
  (senão o span absoluto estica a página no celular). Teste: `pw/pw_site.js`.
## Portal do Associado + carnê no site (02/12/2026) — `20261203160000_portal_associado.sql`, edge `portal-associado`
- **Carnê**: pedido do site com `site_orders.carne_installments` (N) e `carne_entry_pct`; `payment_method` continua 'pix'|'card' = como a
  ENTRADA é paga (todo o caminho Pix/Getnet/avisos igual). `amount_cents` = entrada (sem desconto do Pix), `list_cents` = total. Na baixa,
  `site_order_paid` → `_site_carne_installments`: parcela "Entrada" paga + N "Parcela k/N" abertas (`soc_installments.label`), vencimento no
  mesmo dia dos meses seguintes (Postgres ajusta fim de mês); `site_carne_split` = mesma conta do site (`carneSplit`). Liga em Site e vendas →
  Checkout (`site_settings.carne_enabled/carne_entry_pct/carne_installments`).
- **Portal** `/site/:slug/portal/*` (`routes/site/portal/PortalApp.tsx`, cara do portal antigo: Início · Agendamento · Integrantes ·
  Estacionamento · Pagamentos · Documentos). O associado NÃO tem conta no Supabase Auth: tudo pela edge `portal-associado` (service role,
  sempre o sócio da sessão). Tabelas `portal_accounts/sessions/otps/devices/events` sem acesso para anon/authenticated.
  Login: CPF + senha (PBKDF2-SHA256 310 mil) + código de 6 números no WhatsApp OFICIAL (modelo de Autenticação `site_settings.portal_otp_template`,
  criado pelo CRM em Portal do associado → Configurações; sem ele/sem telefone → e-mail) em aparelho novo; "aparelho confiável" 30 dias.
  Resposta igual para CPF que não existe; 5 senhas erradas = 15 min; limites por IP/CPF em `portal_events`; código 10 min/5 tentativas;
  sessão 12 h, cai com 30 min parado; tokens só como SHA-256. O `zernio-webhook` troca o texto do código por "🔒 … (oculto)" no Atendimento.
- Pagamentos do portal: gera boleto/Pix da parcela pelo ASAAS (mesma regra do `soc-cobranca`, `externalReference soc:`). Agendamento
  (`soc_visits`, regras em site_settings `visit_*`), estacionamento (`soc_parking_passes`, QR `AMAIEST:<12>`, a equipe confere com
  `soc_parking_check` — câmera ou código; sem cancela), foto do rosto (`soc_face_photos`, bucket privado de sócios; a equipe aprova/recusa
  com `soc_face_review`; aprovar NÃO cadastra no aparelho facial).
- CRM: Parque → **Portal do associado** (`/parque/portal`, `admin/PortalPage.tsx`) e aba **Portal** no sócio (`MemberPortalTab`:
  `portal_member_status`, `portal_member_admin` reset_password/disable/enable/unlock — a equipe nunca vê nem define senha).
- Site: contrato aparece PREENCHIDO com os dados do comprador antes do aceite (modelo vigente `soc_doc_templates` → `renderDocHtml` num iframe
  `sandbox=""`); dados pessoais do checkout só na MEMÓRIA da página (sessionStorage guarda só plano/pessoas/forma); cartão Getnet abre DENTRO
  do site (iframe com o `redirect_url`; `/retorno` dentro do quadro avisa a página por postMessage). Getnet `business-configurations` 404 =
  parcelas/bandeiras ainda não cadastradas na Getnet (pedir ao suporte; formato BR não documentado).
- Campos de dinheiro guardados como texto usam `maskMoney` (`lib/money.ts`): formata enquanto digita.

## Cartão no site (ASAAS), sócio ativo com número e documentos oficiais (03/12/2026)
- `site_settings.card_provider` ('asaas' padrão | 'getnet'). ASAAS = formulário NO SITE na página do pedido (`AsaasCardForm`, igual ao site
  antigo do Pocket: nome, CPF do cartão, parcelas 1x–12x, número, mês, ano, CVV) → `site-public` `card_charge` (dados do cartão só em
  memória até o ASAAS, nunca gravados/logados; Luhn/validade conferidos; `site_orders.card_attempts` ≤ 6; `remoteIp` = IP do cliente;
  parcelado = `installmentCount` + `totalValue`). CONFIRMED → `site_order_paid` na hora. Webhook/"Conferir": cobrança CREDIT_CARD usa o
  valor do PEDIDO (cada parcela chega como uma cobrança).
- `site_order_paid` (`20261203180000`): sócio do site nasce `vigente` com `titulo` = maior nº da org + 1 (`_soc_next_titulo`, trava por
  org); lista "Nº (maior primeiro)" põe sem número no topo. Na transição o Pocket gera o Título dele — conferir ao lançar lá.
- Boas-vindas: `_shared/soc-welcome.ts` (e-mail com nº + portal; 1x por pedido via `site_orders.welcome_sent_at`); Sócios → Ações →
  "Reenviar boas-vindas (e-mail)" (`site-admin` `member_welcome`, socios.manage).
- Documentos no layout oficial (`renderDocHtml`/`renderPolicyHtml` em `socios/docTemplates.tsx`): blocos capitulo, rotulo, ficha, meta,
  lista, direita, anexo, quebra + `**negrito**`; rodapé "Página X de Y" por margem de página. Aditamento Infinity v21 = rascunho do aditivo
  (`20261203200000`); Política de Privacidade v4.1 no rascunho do site (marcação "## seção", "- item", "> linha", "= centralizado").
- Portal: tela de entrada com a arte oficial (`public/portal/arte.jpg`).

## Catracas de sócios (03/12/2026) — `20261203460000_catracas_socios.sql`, edge `controlid-push`
- Mesmo iDFace/Push do Ponto: `ponto_devices.purpose` 'ponto' | 'catraca' (não muda depois de usado) + chave `gate_sync` por catraca (desligada =
  o CRM não mexe no aparelho). Funcionário só vai para aparelho de ponto; passagem de catraca nunca vira batida (`soc_gate_passages`).
- Número da pessoa no aparelho = `soc_gate_ids` (titular e cada dependente), sequência a partir de **100**, O MESMO em todas as catracas — quem numera
  é o CRM, nunca o aparelho (no Pocket cada catraca numerava sozinha e a mesma pessoa ficava com IDs diferentes). Catraca vinda do Pocket: limpar
  os usuários antigos antes.
- Quem entra (`_soc_gate_desired`): contrato vigente + sem parcela vencida aberta (ou acordo) + foto do rosto aprovada. `soc_gate_reconcile`
  (edge, fila vazia, máx. 1x/2 min) compara com `soc_gate_state` e enfileira gate_users + gate_groups (grupo `gate_group_id`, padrão 1 — ASSUMIDO)
  + gate_photo (bucket dos sócios, reduzida a 720 px) ou gate_delete. Foto aceita no titular → `facial_status = 'cadastrado'`.
- Tela: Ponto → Aparelhos (cartão da catraca: Enviar sócios, Reenviar sócios, Tirar todos, contadores e últimas passagens — `soc_gate_status`).
- Agendamento (`20261203480000_catracas_agendamento.sql`): com `site_settings.visit_enabled`, cada pessoa recebe na catraca uma JANELA
  (`users.begin_time/end_time`) = dia da próxima visita marcada em que ela está na lista (`soc_visits.people[].id` = 'titular' ou id do dependente);
  sem visita = janela vencida (01/01/2000) — fica cadastrada com o rosto, mas não passa. Remarcar/cancelar = `gate_modify` (modify_objects) na próxima
  conferência; o rosto não é reenviado. Janela 00:00 (contado como UTC) até 23:59:59 + 5 h: cobre o dia do Acre com o aparelho em hora local ou UTC.
- Na hora (`20261203500000_catracas_na_hora.sql`): trigger `zz_soc_gate_poke` em soc_visits/soc_face_photos/soc_installments/soc_members/soc_dependents
  zera `gate_synced_at` das catracas da org → a conferência roda na próxima consulta do aparelho (~30 s) em vez de esperar 2 min.
- Boas-vindas no WhatsApp `amai_boas_vindas_v3`+: 3 variáveis (nome, plano, nº) + botão URL fixo do portal (a v2, com o link numa variável, foi
  recusada); `soc-welcome` manda 3 parâmetros quando o nome termina em `_v3` ou maior.
- Mensagens da tela (`20261203520000_catracas_mensagens.sql`): `soc_gate_set_messages(device, auth, deny, unknown)` → `set_configuration`
  identifier.custom_*_message (+enable_*), guardadas em `ponto_devices.gate_messages`. Uma mensagem por tipo (o aparelho não sabe o motivo).
- QR Code (`20261203540000_catracas_qrcode.sql`): catraca SEMPRE em modo QR alfanumérico (Day Use vai entrar por QR). `site_settings.gate_qr_enabled` = QR do SÓCIO (padrão desligado; Portal do associado →
  "Entrada por QR Code"). Ligado: `soc_gate_ids.qr_value` ("AMAI"+24 hex) por pessoa, catraca em modo alfanumérico (face_id.qrcode_legacy_mode_enabled
  "0", 1x → `gate_qr_mode_at`) e objeto `qrcodes` {id = nº da pessoa, value, user_id}; quem não tem foto também vai (entra só por QR). Desligado:
  a conferência apaga os qrcodes (`gate_qr_del`). Portal: `portal-associado` `entry_qr` (QR + "Liberado/Vale no dia/Marque uma visita") no Início.
- Portal no celular: menu 3×2 com ícone em cima (nome inteiro); `html { text-size-adjust: 100% }` — navegador do Outlook/WhatsApp não aumenta o texto.
- Parcelas do sócio (aba Parcelas): lápis = alterar valor/vencimento/nome no portal (`label`) de parcela em aberto; "Refazer parcelas em aberto" =
  cancela as abertas sem cobrança Pix/boleto em aberto (ficam no histórico) e lança as novas ("Parcela k/N") no lugar, com entrada % opcional.
- Tela da catraca (`20261203560000_catracas_nome_curto.sql`): o iDFace desenha nome e mensagem no mesmo quadro — vai só o PRIMEIRO NOME
  (até 12 letras) e mensagens curtas ("Autorizado" / "Não autorizado" / "Não identificado"; tela limita a 20 letras). Mesmo assim o nome
  ficava POR CIMA da mensagem → `20261203580000_catracas_sem_nome.sql`: `general.hide_name_on_identification="1"` (vai com o ajuste de QR, 1x por catraca).

## Visualizador de documentos e carregamento das telas (03/12/2026)
- `components/doc-viewer/DocViewer.tsx`: imagem (zoom roda/pinça/botões, arrastar, girar) e PDF (pdf.js 4.10.38, `isEvalSupported:false`,
  canvas + camada de texto selecionável, Ctrl+roda = zoom). Sem baixar, sem outra aba, sem clique direito. `viewDocs(files)` abre o visualizador
  global (`DocViewerHost` no AppLayout); `openSocFile` (sócios/planos) e a Central de Recadastramento usam ele. "Baixar todos" (zip) do
  recadastramento saiu a pedido (documento só se vê dentro do CRM).
- Navegação sem esqueleto cinza: `BrowserRouter future.v7_startTransition` + `<Suspense>` FORA do `AppErrorBoundary key={pathname}` (a tela
  anterior fica até a nova chegar) + `preloadScreens()` (baixa os arquivos de todas as telas `lazyRetry` com o navegador parado, 2,5 s depois de abrir).
- `useScreenState(chave, inicial)` (`lib/screenCache.ts`): estado que sobrevive a sair e voltar da tela (filtros, página e linhas) — a lista aparece
  na hora e atualiza por trás. Usado em Sócios, Planos, Recadastramentos, Contas a pagar/receber (chave por tipo), Compras (notas, requisições,
  cotações, pedidos, recebimentos, fornecedores) e Contatos (`useContacts`); lista nova deve usar no lugar de `useState` para linhas/filtros.
- Boas-vindas: o resultado diz por que o WhatsApp não foi (sem celular / modelo não aprovado com o status / erro do envio) — aviso amarelo na tela.
- QR do sócio de USO ÚNICO (`20261203600000_catracas_qr_uso_unico.sql`): não existe QR "parado". Portal → "Gerar QR" (`entry_qr_issue` →
  `soc_gate_qr_issue`): só no DIA da visita em que a pessoa está (ou qualquer dia com agendamento desligado), vale até 23:59 (`qr_expires_at`);
  gerar de novo troca o código. Passou na catraca (evento 7 depois de gerar) → `soc_gate_qr_used` apaga (sai das catracas em ~30 s).
  O iDFace só lê QR com `identifier.qrcode_identification_enabled="1"` (faltava: era por isso que o QR não abria) — vai 1x junto do modo QR.
- Estacionamento no iDFace (`20261203620000_estacionamento_leitor_facial.sql`): `ponto_devices.purpose='estacionamento'` (Aparelhos → Uso
  "Estacionamento (QR do ticket)"). Modo Push como as catracas: usuário fixo id 1 "ESTACIONAMENTO" + `qrcodes` {id = código, value = código}
  para cada ticket PAGO de HOJE (`park_gate_reconcile`, estado em `park_gate_state`). Passou com o QR → `controlid-push` chama `park_ticket_use`
  (ticket 'usado') e o QR sai na conferência seguinte. Pagou → trigger `zz_park_gate_poke` (~30 s). `park_gate_status/resync` na tela (ParkPanel).
  O leitor em modo online (`parking-gate`) continua valendo para iDAccess.
- Foto recusada sai da catraca (04/12/2026, `20261204150000_catracas_foto_recusada.sql`): com o QR do sócio ligado, quem perde a foto
  aprovada continua liberado (só QR), mas o rosto antigo ficava no aparelho. Passo 1b do `soc_gate_reconcile`: apaga o usuário
  (destroy_objects) e recria sem rosto na mesma conciliação. Achado com o mesmo rosto em 2 cadastros (nº 100 e 101): a catraca escolhe
  um deles e nega se aquele não tem agendamento. Diagnóstico de uma pessoa: `tools/catracas.py --pessoa NOME` (VPS, só lê).
- Intervalo entre entradas (04/12/2026, `20261204160000_catracas_intervalo.sql`): passou (evento 7, rosto ou QR) em QUALQUER catraca →
  bloqueado em TODAS por `site_settings.gate_cooldown_min` (padrão 3, 0 = desligado; Portal do associado → "Intervalo entre entradas").
  A conciliação fecha a janela (begin/end = 946684800, não depende do fuso do aparelho); trigger `zz_soc_gate_poke` em soc_gate_passages
  cutuca as catracas (~10 s); reabre na conferência periódica (≤ 2 min depois do fim). Sem catraca de saída: quem vai ao carro volta depois.
- Sem brecha (`20261203640000_qr_uso_unico_sem_brecha.sql`): quem já passou HOJE (rosto ou QR, `soc_gate_passages` evento 7) não gera outro QR
  (1 entrada por pessoa por dia; agendou N pessoas = até N QRs). `soc_gate_qr_used` e o trigger `zz_park_gate_drop` já põem o "apagar QR" na
  fila de todos os aparelhos; o `controlid-push` entrega `gate_qr_del`/`park_qr_del` NA FRENTE de tudo e, em catraca/estacionamento, lê as
  passagens a cada 6 s (`GATE_LOGS_EVERY_MS`) com o aparelho consultando a cada 3 s (`push_request_period` "3"). Janela de reuso ≈ 10 s.
- Portal no celular: `.amai-portal .grid > *, li, main { min-width: 0 }` (site.css) — sem isso nome comprido empurrava o cartão para fora da tela.
- Zernio (03/12/2026): `POST /inbox/conversations` não cria mais conversa vazia ("Message, attachment, or template is required"). Conversa
  nova no WhatsApp = `createInboxConversation({..., templateName, templateLanguage, templateParams, templateButtonParams})` — a criação JÁ ENVIA
  o modelo (não chamar `sendInboxTemplate` depois). Já ajustado em `wa-template.ts` (boas-vindas/lembretes), OTP do portal e
  `send-operator-template`, dispatch-campaign, check-follow-ups, send-birthday-messages, repurchase-dispatch, funnel-automation
  (`templateCreateFields(nome, idioma, components)` converte os components da Meta). Texto livre (visit-messaging, inbox-delivery) cria com
  `message` (a criação já envia; não reenviar). Mídia sem conversa aberta = erro claro ("inicie com um modelo aprovado").
- Portal no celular em modelo de app (03/12/2026, `PortalApp.tsx`, abaixo de 640 px): Início com herói (foto do parque, logo, "Olá, Nome! 👋", sino →
  Pagamentos com bolinha se houver parcela vencida, perfil → folha "Mais"), cartão do plano (Título, Válido até + Ativo, Pessoas), botão verde
  "Agendar Visita", 6 atalhos (Estacionamento/Suporte "Em breve" se desligado/sem WhatsApp) e faixa do plano; outras páginas com barra azul no topo;
  barra fixa embaixo (Início · Agenda · Integrantes · Pagamentos · Mais). Computador continua como era (`Shell bareMobile`).
- Documentos oficiais (03/12/2026, `20261203660000_documentos_oficiais_pdf.sql`): `soc_official_docs` (org, key, version, sha256, PDF em bytea; só
  service role) com os PDFs do jurídico: `politica` (v4), `aditivo_infinity` (v21), `contrato_prime` (v2.2, modelo em branco de referência).
  Portal: Prime = Contrato (preenchido, `renderDocHtml` no layout do PDF v2.2: logo à esquerda, "AMAI PARK LTDA — Programa…", título em 3 linhas,
  rodapé com os dados da empresa e "pág. X de Y") + Regimento + Política; AMAI 10 e Infinity (contrato físico) = só Regimento + Política.
  Política abre o PDF oficial no `DocViewer` (pdf.js, sem baixar/imprimir). Infinity: `me.addendum_pending` → `AddendumGate` (pop-up que não fecha,
  "Li e aceito" + Aceitar ou Sair) → `addendum_accept` grava `soc_addendum_acceptances` (aceite_eletronico, IP/navegador, v21, sha256) e
  `addendum_status='aceito'`; depois o termo some do portal (a data fica no CRM). Logo nova dos documentos: `public/docs/logo.png` (+ `marca-dagua.png`).
- Domínio do portal (03/12/2026): escolhido em Parque → Portal do associado → Acesso ao portal (`site_settings.portal_domain`); Site e vendas →
  Domínio e status só tem o domínio do site. `site-public` devolve `portal_domain`; com ele preenchido, `/portal` em outro host *.amaipark.com
  (crm, loja) redireciona para `https://<portal_domain>/portal…` mantendo o `#equipe=` do "entrar como associado".
- Portal no computador (03/12/2026, ≥ 640 px): menu azul à esquerda (`DesktopSide`: só ícones até 1024 px, com nomes acima), topo com foto do parque,
  sino e menu do usuário (`DesktopTop`: trocar passaporte, integrantes, documentos, sair); Início = `DesktopHome` (cartão do plano com a arte do
  cartão — arara Teco —, atalhos com "Agendar Visita" verde, Próximas Visitas pela ação `visits`, Últimos Pagamentos pela `payments`) + faixa do plano.
  Celular continua no modelo de app. Teste: `pw_portal8.js` (390/768/1366/1920).
- Portal no computador, cabeçalho novo (04/12/2026): a barra azul da esquerda saiu; `DesktopBar` = barra branca fixa no topo (logo + menu
  Início/Agendamentos/Integrantes/Pagamentos/Documentos/Estacionamento/Suporte, sino, menu do sócio) e `DesktopTop` = faixa com a foto
  ("Portal do Associado AMAI PARK"). O menu do sócio abria por trás do conteúdo (estava dentro de `overflow-hidden`). Sino (`NotifBell`,
  computador e celular) abre AVISOS: parcela vencida, parcela vencendo em 7 dias, próxima visita, contrato não ativo — antes só levava
  para Pagamentos. Esc fecha. Site: o efeito de rolar para o `#hash` depende também do `location.key` (clicar "Garantir meu AMAI PRIME"
  com o endereço já em #simular não fazia nada). Testes: `pw/pw_portal9.js`, `pw/pw_simular.js`.
- Portal no computador, topo FIXO (04/12/2026, pedido do Gabriel): saudação + cartão do plano + atalhos (`DesktopHeader`, renderizado no
  `Account` acima das `Routes`) aparecem em TODAS as telas; clicar num atalho só troca o conteúdo de baixo (atalho da tela aberta marcado,
  `aria-current`). Os atalhos navegam com `state.keepScroll` e o efeito de rolagem do `SitePublic` respeita isso (a tela não pula para o
  topo). `DesktopTop` tem a mesma altura em todas as telas. `DesktopHome` virou só os quadros do Início (visitas + pagamentos).
  Celular segue no modelo de app (barra embaixo). Teste: `pw/pw_portal10.js`.
- Barra do topo do portal no computador (04/12/2026): SEM o menu de texto (as telas trocam pelos atalhos do topo fixo); logo = Início;
  ícone de suporte (WhatsApp, `supportHref`) ao lado do sino; menu do sócio só com o passaporte (trocar) e Sair. Teste: `pw/pw_portal11.js`.

## Taxa de manutenção dos sócios (03/12/2026) — `20261203680000_manutencao_socios.sql`, Parque → Portal do associado → Manutenção
- `soc_maint_config` (1 por org; leitura socios.view, gravação só `soc_maint_config_save(p)` com socios.finance): ligada/desligada (nasce
  DESLIGADA), início (padrão 02/2027 — janeiro isento), dia do aviso (1) e do vencimento (5), tabela do Infinity `[{from, cents, phase2?}]`
  (159,90 → 229,90 em 02/2028 → 299,90 em 02/2029 só com `phase2_opened_on`, vale do mês seguinte à abertura; 2030+ = equipe inclui a linha),
  `amai10_person_cents` (× `people_count`; vazio = não cobra). Prime/outros: nada.
- `soc_maint_generate(org, mês, dry)` → parcelas `kind='manutencao'`, `ref_month`, label "Manutenção MM/AAAA", só contrato vigente; índice único
  (member_id, ref_month) — nunca duplica e parcela cancelada não volta. Cron `soc-maint-daily` 05:05 Acre (`soc_maint_run`) gera o mês corrente.
  Equipe gera/simula o mês atual ou o próximo na tela. "Refazer parcelas em aberto" ignora as de manutenção.
- Aviso: `portal-lembretes` manda `aviso` (soc_reminders) para manutenção que vence em (vencimento − aviso) dias e `d0` no dia; sem o `d3`.
  Parcela de manutenção vencida conta como inadimplência (catraca) igual às outras.

## PDV — Bilheteria, Quiosques e Estacionamento (03/12/2026) — `20261203700000_pdv.sql`, rota `/pdv` (Parque → PDV / Caixa)
- Tabelas `pdv_settings` (1/org: lotação do Day Use, dias à frente, TEF, rodapé, numeração), `pdv_points` (bilheteria|quiosque|estacionamento),
  `pdv_products` (produto|day_use|estacionamento|recarga; `point_kinds` = onde vende; ativo exige preço > 0, menos recarga), `pdv_sessions`
  (caixa: 1 aberto por ponto, fundo, contado × esperado, `summary`), `pdv_cash_moves` (sangria/suprimento), `pdv_sales` + `pdv_sale_items` +
  `pdv_payments` (dinheiro|pix|maquininha_debito|maquininha_credito|cartao_parque|tef_debito|tef_credito; TEF exige NSU), `pdv_cards` (cartão RFID:
  código de 10 caracteres A-Z0-9 do leitor-teclado, saldo ≥ 0) + `pdv_card_moves` (extrato), `pdv_tickets` (Day Use / estacionamento: código
  de 15 números, valido|usado|cancelado), `pdv_gate_state`. RLS só leitura (pdv.view ou pdv.sell); TODA escrita por função `pdv_*` com
  `_pdv_require` (pdv.sell vende/abre/fecha; pdv.manage cadastra, cancela venda, ajusta/bloqueia cartão). Permissões dadas a quem tem socios.manage.
- `pdv_sale_create(sessão, {items, payments, discount_cents, customer_name})`: preço do banco, ponto × produto, lotação do Day Use (trava
  `pdv_settings` FOR UPDATE — também serializa o nº da venda), soma dos pagamentos = total, troco só no dinheiro, recarga cria o cartão e não se
  paga com o próprio saldo. Cancelar: só com o caixa aberto, sem ingresso usado, estorna cartão (carga só se o saldo cobre).
- Catraca/estacionamento: `pdv_gate_reconcile(device)` (chamado pelo controlid-push depois do soc/park reconcile, com a fila vazia) — catraca
  ganha o usuário fixo **2 "DAY USE"** (`ponto_devices.pdv_dayuse_user_at`) dono dos QRs de Day Use do dia; estacionamento usa o usuário 1 do
  park. Passou (evento 7) → `pdv_ticket_use` ('usado'); trigger `zz_pdv_ticket_gate` põe o "apagar QR" urgente em todos os aparelhos e cutuca a
  conferência. No estacionamento, código que não é do portal (`park_ticket_use` = "QR não encontrado") tenta o ticket de balcão.
  Equipe confere na mão: `pdv_ticket_check`. Cron `pdv-gate-midnight` 00:03 Acre.
- Tela (`routes/pdv/`): `PdvCaixa` (escolher ponto — lembrado no navegador —, abrir caixa, grade de produtos, carrinho, data da visita, recarga
  com leitor, pagamento dividido, troco, TEF pelo agente local, comprovante com QR para imprimir, sangria/suprimento, consultar cartão, conferir QR,
  fechar caixa com contagem) e `PdvPage` (Vendas e caixas do dia, Cartões, Cadastros, Configurações). TEF: `docs/TEF-agente.md` (agente em
  127.0.0.1:7171, token de pareamento por computador em localStorage, `/v1/status|payment|cancel`; venda que não grava estorna o TEF sozinha).
  Teste: `pw_pdv.js` (1440/390).
- Tela nova dos aparelhos (03/12/2026, `routes/ponto/Devices.tsx`, Configurações → Comunicação e integrações → Aparelhos Control iD; o
  `PontoPage` só reexporta `DevicesSettings`): 4 indicadores (ativos, offline +3 min, com fila, entradas de hoje × ontem pelos `ponto_device_logs`
  evento 7), busca + filtros (status, empresa, tipo, ordenar) e uma linha por aparelho que abre o detalhe (desenho do aparelho, dados, "Enviar
  sócios"/"Liberar tickets", Reenviar, Ajustar hora, **Testar conexão** = espera o aparelho consultar o CRM de novo, resumo, Logs recentes =
  consultas + comandos + passagens, Informações e configuração = Push/PowerShell/mensagens/tirar todos). Status: Ativo · Atenção (erro em 6 h ou
  fila parada +10 min) · Offline · Desativado · Aguardando 1ª conexão. Layout por container query (`@[1180px]`/`@[1000px]`). Teste: `pw_devices.js`.
- Impressão térmica (03/12/2026, `routes/pdv/receipts.ts`, `20261203720000_pdv_impressao.sql`): Elgin i9 80 mm (58 mm por computador em
  PDV → Configurações; `megacrm_pdv_paper`, `megacrm_pdv_autoprint`). iframe escondido com `@page {size: 80mm auto; margin: 0}` (sem o
  cabeçalho do navegador); cada ingresso/ticket/recarga/via TEF numa página (corte por página no driver). Comprovantes: venda ("DOCUMENTO SEM
  VALOR FISCAL", código de autenticação = 16 primeiros do id), ingresso Day Use / ticket estacionamento (data em caixa, QR, uso único), recarga
  (cartão mascarado), vias TEF, fechamento/parcial do caixa e sangria/suprimento (2 vias, linhas de assinatura), cancelamento (assinatura do
  cliente). `pdv_print_mark` registra cada impressão (`pdv_print_log`); da 2ª em diante sai "2ª VIA — REIMPRESSÃO n". Textos legais por tipo em
  `pdv_settings.terms_*` (padrão sugerido, revisar com o jurídico); cabeçalho = `pdv_receipt_header()` (empresa padrão + nomes dos operadores).
  Nunca prometer o que a lei não deixa (ex.: "não nos responsabilizamos por objetos no veículo" é nula — Súmula 130 STJ).
- Agente TEF Getcard/Scope (troca de arquivos C:\TEF_DIAL): `tools/tef-agent/agent.js` — ver docs/TEF-agente.md. PDV confirma (CNF) depois de
  gravar a venda; aviso de TEF pendente ao abrir o caixa.
- Peso, estoque e produto por quiosque (`20261203740000_pdv_peso_estoque.sql`): `sold_by_weight` (preço/kg; venda manda `weight_g`; total =
  round(preço × g / 1000)), `track_stock`/`stock_qty` + `pdv_stock_moves` (venda baixa, cancelamento devolve, `pdv_stock_adjust` entrada/ajuste;
  pode ficar negativo — a tela avisa), `point_ids` (NULL = todos os pontos do tipo). Quiosques **AMAI MIX** (sorvete a kg, 11 picolés AMAI,
  capinha, protetor) e **AMAI CENTER** (espetinhos, burgers, bebidas Coca-Cola com estoque de 03/12) em `20261203760000_pdv_cardapio_teste.sql`
  — preços de TESTE; "Quiosque 1" desativado se nunca abriu caixa.
- Código do portal (03/12/2026): o prazo de "Reenviar código" vem do servidor (`resend_at` = criação do código + 5 min; dentro dele o
  `portal-associado` devolve o MESMO código) — voltar à tela de vendas e entrar de novo não zera a contagem. "Não chegou no WhatsApp? Enviar
  por e-mail" = ação `code_email {ticket}` (5/IP/h, só se o sócio tem e-mail). Nome sob o logo em MAIÚSCULAS.
- Notas de entrada — ciência automática (03/12/2026): a SEFAZ só manda RESUMO (resNFe) até o destinatário dar ciência (evento 210210,
  neutro). O `sync` (manual e cron) dá ciência em lote (20 por envEvento, até 100 por busca) nos resumos sem `manifested_at`; o XML completo
  vem num NSU novo na próxima busca. Faixa amarela em Notas de entrada tem "Dar ciência em N" (`manifest_all {company_id?}`).
- Impressão direta (03/12/2026, agente do caixa v1.1.0): PDV → Configurações → Impressora DESTE computador → "Direto na impressora" =
  `escpos.ts` converte o HTML dos comprovantes em ESC/POS e manda ao agente (`/v1/print`, RAW no spooler). Impressora escolhida fica no
  `config.json` do agente (por computador, não por usuário). Falhou → aviso + impressão pelo navegador. Ver docs/TEF-agente.md.
- Manutenção AMAI 10 = R$ 59,90/pessoa, ligada (`20261203780000`); encarregado LGPD = GABRIEL MOURA DE MORAES · contato@amaipark.com
  (texto do site + PDF oficial da política 'v4.1' com o nome/e-mail preenchidos por cima dos campos [NOME/E-MAIL DO ENCARREGADO]).
- Totem de autoatendimento (03/12/2026, `20261203800000_pdv_totem.sql`, rota `/totem`, edge `pdv-totem`): ponto `kind='totem'` com
  `totem_sources` (pontos de origem: bilheteria/estacionamento/quiosques — PDV → Cadastros → "Vende de…"). Vende Day Use (data até 7 dias),
  estacionamento, recarga (leitor RFID) e comida dos quiosques (sem produto por peso); CPF obrigatório; paga TEF (agente) ou Pix (QR na tela:
  `pdv-totem` pix_create/pix_status/pix_cancel no ASAAS, `pdv_totem_pix` só service role; `pdv_sale_create` no totem aceita só TEF ou Pix
  'pago' do mesmo caixa/valor, uma vez). `pdv_sale_items.pickup_point_id` → comprovante "RETIRE NO <quiosque>" + página de comanda por
  quiosque. Totem abre o próprio caixa com fundo 0; escolha do totem por computador (`megacrm_totem_point`); menu da equipe = segurar o logo 2 s;
  volta ao início após 90 s parado. Pix pago sem venda (totem reiniciou) termina sozinho ao abrir. Teste: `pw_totem.js` (1080×1920/1920×1080, TEF=1).
- Perfil Totem (03/12/2026, `20261203820000_perfil_totem.sql`): permissão `pdv.kiosk` + perfil de sistema "Totem" (pdv.sell + pdv.kiosk). Quem tem
  pdv.kiosk e não é admin cai direto em `/totem` (`AppLayout` redireciona); no totem "Sair" = trocar de usuário. Usuários dos totens:
  `tools/totem_usuarios.py` na VPS (`--de 1 --ate 28 --aplicar`; senha digitada na hora com getpass, nunca em arquivo; cria pelo Auth admin com
  `invited_org_id`, põe perfil Totem, `display_name` "Totem NN"; quem já existe não tem a senha trocada).
- Telas novas do PDV (03/12/2026, layout do Gabriel; `20261203840000_pdv_telas.sql`; peças em `pdvUi.tsx`: ProductThumb, Chip, KpiTile, Panel, Menu):
  * Caixa: busca por nome/código (Enter com código exato adiciona), abas de categoria com ícone/contagem, cartões com foto ("+ Adicionar"),
    painel Venda (Em andamento, Cód., −/+, ×, Cliente = nome ou CPF válido → `customer_doc`, Subtotal/Desconto/Total, Cobrar verde).
    Atalhos: Ler cartão (`pdv_card_read`, registra a consulta no ponto), Conferir QR, Recarga do cartão, Sangria/suprimento, Fechar caixa.
  * Produto: `code` (≤20, maiúsculo) e `image_url` (bucket PÚBLICO `whatsapp-hub-pdv/<org>/produtos/`, só jpeg/png/webp 3 MB, upload só
    pdv.manage; a tela reduz para 600 px WEBP) gravados por `pdv_product_extra_save` (recusa foto fora da pasta da org). Foto aparece no totem.
  * Vendas e caixas: filtros Data/Ponto/Status/Forma (inclui "Misto")/busca (nº, cliente, CPF, valor), KPIs, Caixas do dia (operador via
    list_operators), Totais por ponto, tabela com Pagamento (pdv_payments do dia), 👁 e ⋯ (Reimprimir, Cancelar), Exportar Excel/PDF, 25/página.
  * Cartões = Central de Cartões: `pdv_card_read`, Recarregar (vai ao Caixa com o cartão via sessionStorage `megacrm_pdv_recarga_card`),
    Bloquear/Desbloquear, Segunda via (`pdv_card_admin` 'segunda_via': cartão novo recebe titular e saldo, antigo bloqueado), Transferir saldo
    ('transferir'; moves `transf_saida`/`transf_entrada`), Ajuste, dados (nome/telefone). Extrato paginado (10) com filtro de tipo, origem
    (sessão→ponto) e operador. `pdv_card_events` (só leitura) + `pdv_cards_day` (consultas, recargas, bloqueios, entradas Day Use, última leitura).
  * Configurações: Status da estação (TEF, impressora, navegador, sincronização), abas que rolam até os cartões, Testar impressão/Salvar no topo,
    atalhos .bat do caixa e do totem. Teste: `pw_telas.js` (1440/390; mede overflow).
  * Produtos e cadastros (04/12/2026, `PdvCatalog.tsx`, modelo do Gabriel): KPIs (produtos, pontos ativos, tipos de venda, catracas integradas =
    `ponto_devices` purpose catraca/estacionamento ativos, online < 3 min), Novo produto; pontos à esquerda FILTRAM a lista (`sellsAt`: point_ids,
    senão point_kinds; totem = o que os pontos de totem_sources vendem), ⋯ do ponto (editar nome / totem_sources, ativar/desativar), PointDialog;
    produtos com busca, Categoria, Situação (ativo/inativo/sem estoque), Mais filtros (tipo, só com estoque), ordenação Produto/Preço/Situação,
    ✎ e ⋯ (Editar, Duplicar = ProductDialog copyFrom sem código/foto/estoque, Ativar/Desativar), 50 por vez; celular vira cartões.
    Importar/Exportar planilha no MESMO formato (Nome, Código, Categoria, Tipo, Ponto de venda, Preço, Por kg, Estoque, Situação): casa por
    código, senão nome → atualiza; resto vira produto novo (precisa preço e ponto); nada é apagado. Aba nova **Catracas e acessos** = DevicesSettings
    (perm ponto.manage). Cabeçalho da página muda por aba (HEAD). Teste: `pw/pw_cat.js`.

## Pente fino de segurança (04/12/2026)
- Login: `fecharcadastro.py` fechou o cadastro público do Auth (DISABLE_SIGNUP=true, telefone desligado). Conta nova só com convite
  registrado PELO SERVIDOR: `auth_invites` + `auth_invite_register(email, org, papel, origem)` (só service role), chamado antes de
  `inviteUserByEmail`/`createUser` em invite-team-member, manage-team-member, public-signup, api/admin/orgs e tools/totem_usuarios.py.
  `handle_new_user` consome o convite (mesmo e-mail/org/papel, 1 h, uso único) — metadata do cadastro sozinho não vale mais
  (`20261204100000_convite_no_servidor.sql`). Código novo que cria usuário TEM de registrar o convite antes.
- Sem login nada do CRM (`20261204110000_anon_sem_acesso.sql`): anon sem USAGE no whatsapp_hub e sem EXECUTE nas funções; EXECUTE
  explícito para authenticated/service_role onde já existia. NUNCA devolver o USAGE do whatsapp_hub ao anon (função nova nasce com
  EXECUTE para PUBLIC). Bucket público whatsapp-hub-agent-media só imagem/vídeo/áudio/PDF. `SignupPage` trata a recusa como "fechado".
- Login com código (`20261204120000_login_codigo.sql`, edge `staff-mfa`, `src/app/MfaGate.tsx`, Configurações → Equipe e acessos →
  Login com código): `organizations.staff_mfa_required` (nasce desligado; para ligar, a própria sessão tem de estar confirmada).
  Sessão = claim `session_id` do token; confirmada em `staff_mfa_sessions` (código 6 números por WhatsApp oficial — modelo
  `site_settings.portal_otp_template` — ou e-mail; 10 min, 5 tentativas; "lembrar este computador" = `staff_mfa_devices`, 30 dias,
  só SHA-256 no banco). TRAVA NO BANCO: `current_org_id()` = NULL e `is_super_admin()` = false enquanto `_mfa_ok()` for falso
  (`_mfa_session_ok(user, sessão, org, super)`): RLS, has_perm e RPCs recusam tudo. Isentos: perfil com `pdv.kiosk`, service role, cron.
  Edge Functions: `requireCaller` confere (`{allowMfaPending:true}` só em staff-mfa e log-access); improve-message/test-agent-profile
  conferem à mão; Vercel: `mfaSessionOk` em `src/lib/admin-auth.ts` (requireAdmin/SuperAdmin, sefaz, zernio-media). Função NOVA que
  valida usuário por conta própria tem de chamar `mfaSessionOk`. Front: `MfaGate` dentro do `RequireSession` (recarrega a página ao
  confirmar; sessionStorage `megacrm_mfa_ok:<sid>`; aparelho em localStorage `megacrm_mfa_device`). Login com captcha Turnstile
  (chave pública pela ação `config`); o Auth só passa a EXIGIR o captcha depois do script `loginseguro.py`. Teste: `pw_mfa.js`.
- Perfil de sistema "Administrativo" (`20261204130000`): atendimento (todas as conversas), contatos sem excluir/exportar, contas a
  pagar/receber ver/lançar/editar (sem baixa/estorno/transferência/cadastros), tarefas/agenda/lembretes, chat, e-mail, arquivos;
  sócios e recadastramento só leitura. Escolhido à mão em Usuários.
- Script `tools/seguranca_check.py` (VPS, só lê): login, usuários/admins, RLS, anon, buckets, portas, firewall, SSH, backups.
- Central de atividades (04/12/2026, `20261204140000_central_atividades.sql`, Configurações → Equipe e acessos → Atividades da equipe =
  `TeamActivity.tsx`, perm audit.view): `ActivityTracker` (src/lib/activityTracker.tsx, no AppLayout; fora do /totem) manda telas (nome pelo
  caminho) e cliques (só NOME de botão/link/aba/menu — nunca o que foi digitado) em lotes de até 40 / 15 s para `activity_track` (o banco põe
  pessoa, org e IP via `_req_ip`); `activity_feed` junta tudo com IP (login/saída do log-access com aparelho, login com código, acesso por rede,
  financeiro, sócios, recadastramento, PDV, site); `activity_summary` por pessoa. Limpeza automática de telas/cliques com +180 dias.
  Diagnóstico de migrações não aplicadas: `tools/migcheck.py <pasta> [AAAAMMDD]` (VPS: `/root/migcheck.py /root/repo_migs`). Teste: `pw/pw_ativ.js`.
- Migrar sócio para o Infinity (04/12/2026, `20261204180000_infinity_troca_plano.sql`): `soc_member_change_plan` põe o aditivo em 'aceito'
  (já tem aceite ativo) ou 'disponivel' (existe aditivo do Infinity não revogado); sair do Infinity = 'nao_aplicavel'. O PORTAL decide pela
  família do plano (Infinity/AMAI 10: só Regimento + Política; Infinity: pop-up do aditivo até aceitar) — no "modo equipe" o pop-up NÃO aparece
  (`addendum_pending: !m.staff && …`) e o `me` só é lido ao abrir o portal (recarregar depois de trocar o plano). Diagnóstico de um sócio:
  `tools/portal_socio.py <nº>` (VPS, só lê).
- Pop-up do aditivo no portal (04/12/2026, modelos do Gabriel; `AddendumGate` em PortalApp.tsx): cartão com logo, desenho do documento,
  "Aditivo Contratual" (computador, com Plano/Válido até/Pessoas) ou "Termo de Aditamento Contratual" (celular), "Visualizar termo completo",
  caixa "Li e concordo…" e "Aceitar e continuar" (verde; azul-claro desabilitado). SEM Sair e sem fechar (Esc não fecha). O termo abre por
  cima, na mesma página (`.addendum-view`): só o desenho das páginas (`ProtectedPdf` do DocViewer, SEM camada de texto = não seleciona/copia),
  −/+ de zoom, "Voltar para o aceite"; sem clique direito/copiar/arrastar, Ctrl+S/P/C/A bloqueados, `@media print` esconde. Teste: `pw/pw_aditivo.js`.
- Acesso por rede + usuários só pelo dono (04/12/2026, `20261204170000_acesso_rede_usuarios.sql`, tela Configurações → Equipe e acessos →
  Acesso por rede = `StaffNetworkSettings.tsx`, ações `net_*` da `staff-mfa`, só super admin): `organizations.staff_net_lock` (nasce desligado;
  ligar exige login com código ligado + ≥1 rede, e quem liga não pode ficar trancado) + `staff_net_allow` (IPs/faixas ≥ /24 do parque). Passa:
  IP da rede, IP interno do docker (Edge Function chamando o banco com o token do usuário) ou sessão confirmada num aparelho
  `staff_mfa_devices.remote_ok` (`staff_mfa_sessions.device_id`; aparelho liberado renova os 30 dias a cada uso). Trava no banco: `_mfa_ok()` lê o IP
  de `request.headers` (`_req_ip`: 1º do X-Forwarded-For — o Caddy troca o que vem de fora; sem cabeçalho = Realtime = passa); Edge Functions:
  `requireCaller` → `_staff_access_state(user, sessão, org, super, ip)` ('ok'|'mfa'|'rede', 403 `NET_BLOCKED`); Vercel: `mfaSessionOk(…, clientIpOf(req))`
  e `asUser` de sefaz/e-mail manda `x-crm-relay` (= SEFAZ_CRON_SECRET = Vault `sefaz_cron_secret`) + `x-crm-client-ip`. `MfaGate` confere o status em
  TODA abertura (mesmo com a sessão já confirmada) e mostra "Acesso só na rede do parque"; fora da rede nem o código é enviado. Tentativas =
  `staff_mfa_events` kind `fora_da_rede`. Emergência: `python3 /root/tudo46.py --destravar`.
  Usuários: `effective_permissions` nunca devolve `users.*` (só o super admin passa em has_perm/callerCan); save/duplicate/delete_access_role e
  set_user_overrides exigem super admin; policies RESTRICTIVE `*_so_dono_*` (escrita em access_roles, role_permissions, teams,
  user_permission_overrides, signup_links); invite/delete-team-member exigem super admin; front: `can('users.*')` = `isSuperAdmin`. Teste: `pw/pw_rede.js`.
- Planos: editar e reativar (04/12/2026, `20261204190000_planos_editar_reativar.sql`): fim de preço que AINDA NÃO CHEGOU muda (tela: "Mudar fim",
  encurtar até ontem ou "Voltar a valer sem fim"; fim passado fica travado); "Alterar valores" pega todo preço vigente e o novo nasce SEM FIM
  (antes herdava o fim do antigo). Arquivado volta com **Desarquivar** (→ fora de venda, `soc_plan_set_status` só aceita arquivado → inativo) e
  depois publica. Regra de contrato de plano não-rascunho só trava com sócio OU pedido do site vinculado (`_soc_plan_bi`); sem ninguém, edita.
- Portal: UM aparelho por vez (04/12/2026, `portal-associado` `newSession`): entrar derruba as outras sessões da mesma pessoa (todos os
  passaportes do mesmo CPF; sessão da equipe "ver como o associado" não conta). O aparelho derrubado recebe 401 "Você entrou em outro
  aparelho…" e o login mostra o aviso. Evento `sessao_derrubada` em portal_events.
- CRM não é mais app instalável (04/12/2026): sem `manifest.webmanifest` e sem "Instalar app" no login. O único manifest é
  `public/portal.webmanifest`, posto pelo script do `index.html` SÓ em associado.amaipark.com (+ tags do iPhone). SW `amai-crm-v2`.
- Portal no computador, Início (04/12/2026, modelos do Gabriel): sem a faixa com foto (o nome "Portal do Associado" vai na barra, ao
  lado do logo); cartão do plano sem o "Plano" repetido e com a foto do parque ao lado; quadros Próxima visita + Integrantes |
  Pagamentos (último pago + próximas, "Pagar agora") | Meus documentos (abre aqui mesmo — `useDocOpener`, o mesmo da tela Documentos).
  Faixa "Aproveite ao máximo" só no celular. PDF (política oficial) abre no MESMO quadro dos outros documentos (`ProtectedPdf`, −/+), não
  mais no visualizador de tela cheia. Testes: `pw/pw_portal12.js`, `pw/pw_portal13.js`.
- Catracas: UMA entrada por dia (04/12/2026, `20261204200000_catracas_uma_entrada_dia.sql`): `site_settings.gate_once_per_day` (ligado no AMAI)
  → quem passou HOJE (rosto/QR, dia do Acre) fica com a janela fechada em todas as catracas até a meia-noite; sai e volta = pulseira.
  Chave em Portal do associado → Intervalo entre entradas. Bloqueio chega ~10 s depois da passagem (nesse intervalo o aparelho ainda libera).
- Comprovantes (04/12/2026, `20261204210000_pdv_textos_comprovantes.sql`): textos novos (venda, Day Use, estacionamento, recarga e
  `terms_food` da comanda), rodapé fixo `TERMS_FOOTER` (Regimento Interno: www.amaipark.com / Guarde este comprovante.), cabeçalho em 3
  linhas de letra pequena, logo `public/pdv/logo-termica.png` (preto e branco, feita para a térmica), ticket/ingresso com QR `.qrbig`
  (módulo 16 no ESC/POS ≈ 42 mm) e data em 1 linha. Impressão pelo navegador: `fitPages` dá a cada comprovante a altura dele.
  Token do agente: `useTefToken` (um só para TEF e impressora, gravado ao digitar). Portal → Estacionamento: QRs pagos num cartão só com seletor.
- PDV caixa (04/12/2026, `20261204220000_pdv_cancelar_supervisor.sql`): venda concluída = aviso (toast) + impressão sozinha; com troco, só a
  caixa "Entregue o troco". Botão **Vendas do caixa** (`SessionSalesDialog`, vendas da sessão aberta: reimprimir/cancelar). `SaleDialog.tsx`
  (compartilhado com Vendas e caixas). Cancelar: pdv.manage direto; `pdv_settings.cancel_pin_enabled` = operador cancela com o PIN de um
  supervisor (`pdv_sale_cancel_pin` → `{ok,error}`, 5 erros travam 15 min, hash bcrypt em `pdv_supervisor_pins`, `pdv_sales.cancel_authorized_by`);
  `cancel_max_minutes` = prazo (0 = caixa aberto). PIN: PDV → Configurações → Cancelamento → "Meu PIN de supervisor" (`pdv_pin_set/status`).
- Agente do caixa (04/12/2026): TEF, impressora, token, status e atalhos saíram do PDV → Configurações e foram para Configurações →
  Comunicação e integrações → **Agente do caixa** (`pdv/AgentSettings.tsx`, rota `/configuracoes/integracoes/agente-caixa`, pdv.sell/manage) com
  download `public/agente/agente-caixa-amai.zip` (gerado de `tools/tef-agent`; atualizar o zip ao mudar o agente — `AGENT_VERSION`).
- Leitores do estacionamento .20/.22/.24/.26 = `ponto_devices` "Estacionamento NN" (cadastrados por `tools/catracas.py --aplicar`; .ps1 com
  `-Somente`, `-Aplicar -Standalone`, `-VoltarOnline`). Vinham em modo ONLINE do Pocket; .20 já em standalone/Push do CRM (04/12). Mensagem de
  QR desconhecido = "QR inválido/já usado". QR de estacionamento só vai para os leitores e o de Day Use/sócio só para as catracas.

### Portal: "Atualização do plano" + agendamento novo (04/12/2026)
- Tela ÚNICA no 1º acesso (`site/portal/PlanUpdate.tsx` → `PlanUpdateScreen`; o assistente em etapas saiu a pedido): aparece com
  `me.profile_pending` (falta nascimento ou endereço — `profileMissing`) OU `me.addendum_pending` (Infinity sem aceite). Nome/CPF sempre
  travados; nascimento/endereço travados quando já existem — `profile_save` só grava o que FALTA (endereço de quem comprou no Pix).
  Infinity: card "Termo de aditamento do plano" (Ver documento completo = PDF protegido), "Li e concordo com a atualização do meu plano" e a
  caixa "Assinatura eletrônica" (nome em letra cursiva AmaiScript, data/hora, IP visto pelo servidor, código = id do aceite devolvido por
  `acceptAddendum`). `soc_members.portal_profile_done_at` = quando concluiu. Equipe (modo staff) não vê nem grava.
- Agendamento: calendário (verde/cinza/vermelho), `visits.rules.full_days` = dias lotados por `visit_daily_capacity`. Integrantes começam
  SEMPRE desligados.
- Site → Seus dados (04/12/2026): `CheckoutShell` com `step` = foto do parque no topo (logo grande só no celular, barra branca escondida no
  celular nas etapas `comprar/dados|confira`), etapas numa pílula; campos com ícone (`IconField`); `CheckoutFooter` (logo · frase · endereço ·
  telefone) no lugar do rodapé completo nessas etapas.
- PDV → Montar cardápio (04/12/2026, `20261204240000_pdv_cardapio_ponto.sql`, `PointMenuDialog` em PdvCatalog.tsx): no ⋯ do ponto ou no botão
  "Montar cardápio · <ponto>" (com o ponto selecionado). Itens por categoria com caixinha (marcar a categoria inteira), trocar categoria do item,
  "Criar categoria", "Novo item em <ponto>" / "+ item" na categoria. Grava com `pdv_point_menu_set(ponto, produtos[])`: quiosque/bilheteria/
  estacionamento mexe em `point_ids/point_kinds` de cada produto (NULL vira lista explícita dos pontos de antes; tirar do último = `'{}'` = não
  vende em lugar nenhum — o front trata `point_ids == null` como "todos do tipo" e `[]` como nenhum). Totem: `pdv_points.totem_products`
  (NULL = tudo dos pontos de origem) + `totem_sources` recalculado pelos itens; `_pdv_totem_source` respeita a lista. Item marcado que estava
  inativo é ativado. Teste: `pw/pw_menu.js`.
- Cabe numa tela do celular (04/12/2026): Seus dados (site) e Atualização do plano (portal) foram compactados para caber sem rolar
  (~600–720 px de altura útil): no celular ícone dentro do campo, campos de 40–44 px, letra 16 px nos campos (iPhone não dá zoom), Celular +
  Nascimento / CPF + Nascimento lado a lado (abaixo de 375 px empilha). Teste: `pw/pw_dados2.js`, `pw/pw_plan2.js` (392×720).
- Aditivo preenchido (04/12/2026, `portal-associado/fill-addendum.ts`): `addendum_doc` devolve o PDF v21 com os dados do associado na 1ª
  página (contrato/firmado/passaporte, nome, CPF completo, nascimento, RG, endereço, telefone, e-mail) — `pdf-lib` (import dinâmico; se
  falhar, sai o PDF em branco). Posições valem só para o sha256 do v21; outro arquivo sai em branco. Representante do CEDENTE fica em branco.
- Autorização do supervisor por CARTÃO RFID ou PIN (05/12/2026, `20261205010000_pdv_autorizacao_supervisor.sql`, `pdv/SupervisorAuth.tsx`):
  cancelar venda (operador sem pdv.manage) e dar DESCONTO (`pdv_settings.discount_needs_supervisor`, padrão ligado) pedem o supervisor, que
  encosta o cartão dele (campo escondido recebe o que o leitor "digita"; o código nunca aparece) ou escolhe o nome + PIN.
  `pdv_sup_authorize(ação, valor, supervisor, pin, cartão)` → vale de uso único (`pdv_sup_auths`, 15 min, ligado ao operador/ação/valor);
  `pdv_sale_cancel_auth(venda, motivo, vale)`; desconto: `pdv_sale_create` exige `p.discount_auth` do MESMO valor e grava
  `discount_authorized_by/discount_auth_method` (trigger `zz_pdv_sale_disc_auth`). Cartão = `pdv_supervisor_cards` (só SHA-256 org+código;
  cartão de cliente não serve; cartão errado 5x = operador 15 min sem tentar por cartão). Supervisor cadastra o PRÓPRIO cartão em PDV →
  Configurações → Supervisor. Teste: `pw/pw_supauth.js`.
- Fechamento de caixa CEGO (05/12/2026, `20261205020000_pdv_fechamento_cego.sql`, `CloseDialog` em PdvCaixa.tsx): o operador conta a
  gaveta sem ver o esperado (resumo só depois de fechar; "Imprimir parcial" só para pdv.manage). Diferença acima de
  `pdv_settings.close_diff_limit_cents` (padrão R$ 10) → `pdv_session_close(…, p_auth)` devolve `{ok:false, mismatch, needs_note,
  needs_supervisor}` SEM o valor para quem só vende; pede o motivo e o supervisor (vale 'fechamento'). Depois do 1º "não bate"
  (`pdv_sessions.close_mismatch_at`), qualquer nova tentativa de quem só vende exige o supervisor (não dá para chutar valores).
  Grava `diff_authorized_by/diff_auth_method`. Teste: `pw/pw_fech.js`.
- Processos do dia a dia do PDV (05/12/2026, `20261205040000_pdv_processos_dia25.sql`, telas em `routes/pdv/PdvProcessos.tsx`): supervisor
  fecha caixa de outra pessoa (`pdv_session_force_close`, Vendas e caixas → "Fechar caixa"; aviso de caixa aberto há mais de
  `pdv_settings.session_max_hours`); gaveta cheia = `pdv_cash_alert` (só sim/não, limite `cash_alert_cents`) → faixa "faça uma sangria";
  devolver saldo do cartão (`pdv_card_refund`, dinheiro = movimento 'devolucao' que sai do esperado da gaveta; Pix = `pdv_card_refunds` a pagar,
  `pdv_card_refund_paid`); remarcar ingresso (`pdv_ticket_reschedule`, mesmo QR, `pdv_ticket_events`; trigger da catraca agora também em
  visit_date); entrada liberada na mão (`pdv_manual_entry`, conta na lotação do Day Use); pedidos do quiosque (aba Pedidos: `pdv_orders`,
  `pdv_order_deliver`, `pdv_points.kds_counter` inclui as vendas do balcão); `block_no_stock` recusa venda que deixaria estoque negativo e
  esconde do totem. Ações novas do supervisor: devolucao, remarcar, entrada (`_pdv_sup_or_mgr`: quem gerencia passa direto).
- Fechamento de caixa (05/12/2026): relatório único para conferência (`closingReport` em receipts.ts, tela `ClosingView`) — dinheiro esperado ×
  contado, recebido por forma, cancelamentos, descontos, recargas, ingressos e movimentos; SEM "total vendido". Impressão de 1 comprovante só põe a
  altura também no `@page` padrão (driver que ignorava a página nomeada cortava o relatório em várias "vias").
- Site (05/12/2026): voltar das etapas vai para `${base}/#simular` (com base vazia em loja.amaipark.com, `#simular` ficava na mesma página);
  documentos do checkout sem "Próximo" (troca pelas abas Regimento → Privacidade → Contrato); quadro de assinatura eletrônica
  (`site/public/Signature.tsx`, o mesmo da Atualização do plano) aparece ao marcar o aceite no "Confira e pague".
- Atualização do plano com assinatura eletrônica (05/12/2026, roteiro do Gabriel; `20261205050000_portal_assinatura_eletronica.sql`,
  `portal-associado` + `sign-addendum.ts`, tela `site/portal/PlanUpdate.tsx`): tela única (cabe em 390×720) com nome, CPF (travados),
  nascimento, RG/órgão, endereço com complemento (`soc_members.address_complement`), celular e e-mail — falta = aberto; "Corrigir" abre o resto.
  Infinity: "Visualizar documento completo" (`addendum_doc` com `holder` = dados da TELA, devolve sha256), declaração desmarcada (texto fixo
  `ACCEPT_TEXT`, igual no servidor), "Confirmar e assinar eletronicamente" → `sign_start` (valida, manda código de uso único `portal_otps`
  purpose 'assinatura' ao contato JÁ validado, devolve presented_sha256) → `sign_confirm` (confere código e que o PDF montado tem o MESMO sha;
  grava o cadastro; `signAddendum` põe quadro no espaço do CESSIONÁRIO(A) da pág. 6 do v21 + data + carimbo no rodapé de todas as páginas +
  página "Relatório de evidências"; sobe em `whatsapp-hub-socios/<org>/socios/<id>/atualizacao-plano-assinada-<acc>.pdf` (sem upsert),
  `soc_member_documents` kind aditivo_assinado, `soc_addendum_acceptances` com signature_code/sign_ip/sign_user_agent/sign_auth/accept_text/
  passport/presented_sha256/signed_sha256 — travados pelo trigger `zz_soc_acceptance_sig_lock`). Modo equipe recusado em sign_*/profile_save/
  addendum_decline. `addendum_accept` (pop-up sem código) desativado (410). "Não quero aderir agora" = `addendum_decline` (addendum_status
  'recusado'; o portal não pede mais; Documentos mostra "Atualização do plano" para aderir depois). Documentos mostra a via assinada
  (`doc_url` kind 'aditivo', só se o SHA-256 do arquivo bater). CRM: aba Aceites mostra a trilha. Teste: `pw/pw_plan3.js`.
- Pocket abandonado (05/12/2026, Gabriel): saíram da tela a aba Pocket do sócio (PocketTab), os chips "Ativos/Não lançados no Pocket" e
  "Divergência", a ação "Marcar como lançado no Pocket", os filtros Situação/Lançado no Pocket, a bolinha pelo Pocket (situação = só o contrato
  no CRM), a aba Integrações do plano (instruções para o Pocket) e a extensão `tools/extensao-pocket`. As colunas (`pocket_status`,
  `pocket_launched_at`, `divergence`) continuam no banco, sem uso na tela. Recadastramento: "Lançado no cadastro" (no CRM).
- Aditivo do Infinity v21 aprovado/publicado (status `publicado_aceite`, cláusulas liberadas) e o modelo do aditivo `vigente` (05/12/2026) — os
  sócios do Infinity NÃO foram mudados em massa para "disponível" (só o status do aditivo).

### 05/12/2026 — Confira e assine (site) redesenhado + portal travado sem a assinatura
- Site `ConfiraPage` (CheckoutPages.tsx): celular = tela única 100dvh (barra azul "Compra segura", etapas "3 de 3", titular em 2 colunas, plano+preço+% OFF+forma num cartão, documentos/declarações em janelas, aceites desmarcados, `Signature compact`, botão amarelo fixo embaixo; só o miolo rola em tela pequena). Tablet: uma coluna com botão grudado embaixo. ≥1024: duas colunas. O rodapé do funil some no celular só nessa tela (SitePublic). Payload do checkout igual (accept_terms). O aceite da biometria vira 2ª caixinha quando `checkout.accept_text` traz "incluindo o uso de biometria…" (`splitAccept`); botão só habilita com as duas marcadas.
- Portal: SEM "Não quero aderir agora". `me.addendum_pending` não olha mais 'recusado'; `addendum_decline` → 410; trava no servidor antes de 'payments': Infinity com aditivo sem assinatura recebe 423 em tudo (menos passports/switch_passport; modo equipe livre). Front: 423 reabre a tela. Atualização do plano ganhou 2 colunas no computador. Teste: scratchpad/pw/pw_confira.js e pw_plan4.js.
- Botão da Atualização do plano (05/12/2026): não fica mais `disabled` quando falta dado — fica cinza, mostra "Falta: …" junto do botão
  (amarelo após marcar a declaração, vermelho após clicar) e o clique leva ao 1º campo vazio. Teste: `pw/pw_plan5.js`.
- RG OPCIONAL no portal (05/12/2026, Gabriel: "tem locais que agora é só CPF"): `profileMissing` não conta mais o RG (não gera
  `profile_pending`), `validateHolder` só confere o RG se ele vier preenchido (≥ 4 letras/números) e grava NULL quando vazio; sem RG o órgão
  emissor é descartado. Tela: "RG (se tiver)" / "Órgão emissor (se tiver)", travado mostra "Não informado". No PDF a linha do RG fica em branco.
- Simulador do site redesenhado (05/12/2026, modelos do Gabriel; `PrimePage` → `Contratacao`): ABRE EM 4 PESSOAS (`BEST_PEOPLE`, estratégia
  de venda; sem preço p/ 4 cai no menor) com o selo "Melhor custo-benefício" nessa opção. Computador: painel azul com pílulas brancas (escolhida =
  azul com borda amarela, "(N pessoas)" e ✓), cartão branco: Plano selecionado + "Continuar com N pessoas" | Pix · Cartão / Carnê · "Por que é o
  melhor custo-benefício?". Celular: cartões 3×2 (escolhida laranja), resumo com "12x de" | Total, formas (Cartão, Pix, Carnê) e o botão.
  Rascunho com outra quantidade (voltou da etapa 2) continua valendo. Teste: `pw/pw_sim2.js`.
- Celular escuro (05/12/2026, 2º modelo do Gabriel): capa com cartão "Recomendado" (`HeroOffer`: 4 pessoas, parcela, total, "Equivale a R$ x por
  pessoa/mês" = preço ÷ pessoas ÷ meses da vigência) e botão laranja; simulador em fundo azul-escuro em 2 passos (`mStep`): quantas pessoas
  (cartões escuros, escolhido laranja, selo "Recomendado", resumo com parcela | por pessoa/mês, "Continuar com N pessoas") → forma de pagamento
  (Plano selecionado com parcela | Total anual, opções escuras, "Continuar para meus dados", "Trocar a quantidade"). Computador não mudou. Teste: `pw/pw_sim3.js`.
