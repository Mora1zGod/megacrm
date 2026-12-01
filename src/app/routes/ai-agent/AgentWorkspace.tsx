// Aba "Agente" unificada (01/12/2026): Status · Regras fixas (Base Global) · Fase ativa (modelo) · Variáveis · Prompt final,
// com o "Testar a AMAIA" ao lado. Substitui as abas antigas "Agente" + "Modelos" — por trás continua igual:
//   prompt = ai_agent_config.guardrails_prompt + ai_agent_profiles (is_active) + ai_agent_config.variables  (_shared/agent-prompt.ts)
// Um botão Salvar só (barra no rodapé). Trocar a fase ativa usa a RPC activate_agent_profile (grava o histórico de ativações).
// O teste e o "prompt final" usam o que está SALVO (Edge Function test-agent-profile).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle, ArrowLeftRight, Bot, ChevronDown, Copy, Eye, Info, Layers, Loader2, Maximize2, MessageCircle, Plus, Save, Send,
  Settings2, ShieldCheck, Trash2, User, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { getSupabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useAuth } from '@/app/providers/AuthProvider';
import { useAppUser } from '@/app/providers/AppUserProvider';
import { AIAgentProfiles } from '../settings/sections/AIAgentProfiles';

const GPT_MODELS = ['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.4', 'gpt-5.4-pro', 'gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-4.1-mini', 'gpt-4.1', 'gpt-4.1-nano', 'gpt-4o', 'gpt-4o-mini'];
const TIMEZONES = ['America/Sao_Paulo', 'America/Fortaleza', 'America/Manaus', 'America/Rio_Branco', 'America/Bahia', 'UTC'];
// preenchidas pelo sistema na hora de responder (process-ai-message)
export const AUTO_VARS = ['nome_do_contato', 'agora', 'dentro_do_horario', 'horario_atendimento', 'mensagem_fora_horario', 'midias_disponiveis'];
// usadas pelo próprio sistema, mesmo sem aparecer no texto
const SYSTEM_VARS: Record<string, string> = { lembrete_final: 'vai no fim de toda conversa (vazia = desligado)' };

interface Config {
  id: string | null; guardrails: string; temperature: number; maxTokens: number; isActive: boolean; whatsapp: boolean; instagram: boolean;
  autoMove: boolean; model: string; timezone: string; vars: { key: string; value: string }[];
}
interface Profile { id: string; name: string; description: string | null; body: string; status: string; is_active: boolean; updated_at: string }
interface Turn { role: 'user' | 'assistant'; content: string; at: string; actions?: { handoff: boolean; media: string[]; legal?: boolean } }

export const normKey = (k: string) => k.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
const refsIn = (text: string) => new Set([...text.matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1].toLowerCase()));
const hhmm = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// Checagem das variáveis (exportada para teste): repetidas, chave vazia com valor, não usadas e usadas sem existir.
export function checkVars(rows: { key: string; value: string }[], texts: string[]) {
  const used = new Set<string>(); texts.forEach((t) => refsIn(t).forEach((k) => used.add(k)));
  const count = new Map<string, number>();
  rows.forEach((r) => { const k = normKey(r.key); if (k) count.set(k, (count.get(k) ?? 0) + 1); });
  const perRow = rows.map((r) => {
    const k = normKey(r.key);
    if (!k) return r.value.trim() ? 'sem_chave' : null;
    if ((count.get(k) ?? 0) > 1) return 'repetida';
    if (!used.has(k) && !SYSTEM_VARS[k]) return 'nao_usada';
    return null;
  });
  const defined = new Set(rows.map((r) => normKey(r.key)).filter(Boolean));
  const missing = [...used].filter((k) => !defined.has(k) && !AUTO_VARS.includes(k)).sort();
  const blocking = perRow.some((x) => x === 'repetida' || x === 'sem_chave');
  return { perRow, missing, blocking };
}

const box = 'rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]';
const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60';
const editorCls = 'w-full resize-y rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-bg-primary)] px-3 py-2.5 font-mono text-[13px] leading-relaxed text-[var(--color-text-primary)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60';

function Section({ title, subtitle, icon, actions, children, id }: { title: string; subtitle?: React.ReactNode; icon?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={`${box} min-w-0 p-4`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--color-text-primary)]">{icon && <span className="text-[var(--accent-primary)]">{icon}</span>}{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
function Toggle({ on, onChange, label, icon, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; icon?: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className="inline-flex items-center gap-2.5 text-sm text-[var(--color-text-primary)] disabled:opacity-60">
      <span className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', on ? 'bg-[var(--accent-fill)]' : 'bg-[var(--color-border-card)]')}>
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', on ? 'left-[22px]' : 'left-0.5')} />
      </span>
      {icon}{label}
    </button>
  );
}
function Pill({ tone, children }: { tone: 'ok' | 'warn' | 'muted'; children: React.ReactNode }) {
  const cls = { ok: 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]', warn: 'bg-[rgba(245,158,11,0.16)] text-[#B45309]', muted: 'bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]' }[tone];
  return <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold', cls)}><span className="h-1.5 w-1.5 rounded-full bg-current" />{children}</span>;
}
function Warn({ children, tone = 'warn' }: { children: React.ReactNode; tone?: 'warn' | 'info' | 'bad' }) {
  const cls = { warn: 'bg-[rgba(245,158,11,0.14)]', info: 'bg-[var(--color-accent-subtle)]', bad: 'bg-[rgba(239,68,68,0.12)]' }[tone];
  return <div className={cn('flex items-start gap-2 rounded-[var(--radius-control)] px-3 py-2 text-xs text-[var(--color-text-primary)]', cls)}>
    {tone === 'info' ? <Info className="mt-px h-4 w-4 shrink-0 text-[var(--accent-primary)]" /> : <AlertTriangle className={cn('mt-px h-4 w-4 shrink-0', tone === 'bad' ? 'text-[var(--color-error)]' : 'text-[#B45309]')} />}<span>{children}</span></div>;
}

// editor grande com "Expandir" (tela cheia)
function BigEditor({ label, value, onChange, rows, disabled }: { label: string; value: string; onChange: (v: string) => void; rows: number; disabled?: boolean }) {
  const [full, setFull] = useState(false);
  return (
    <>
      <textarea aria-label={label} className={editorCls} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} spellCheck={false} />
      <div className="mt-1 flex items-center justify-between text-xs text-[var(--color-text-muted)]">
        <span>{value.length.toLocaleString('pt-BR')} caracteres</span>
        <button type="button" onClick={() => setFull(true)} className="inline-flex items-center gap-1 font-semibold text-[var(--accent-primary)] hover:underline"><Maximize2 className="h-3.5 w-3.5" /> Expandir</button>
      </div>
      {full && (
        <Dialog open onClose={() => setFull(false)} title={label} widthClass="max-w-6xl" opaque>
          <textarea aria-label={`${label} (tela cheia)`} autoFocus className={`${editorCls} h-[70vh]`} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} spellCheck={false} />
          <div className="mt-2 flex items-center justify-between text-xs text-[var(--color-text-muted)]">
            <span>{value.length.toLocaleString('pt-BR')} caracteres · grave com “Salvar” na barra de baixo</span>
            <Button size="sm" onClick={() => setFull(false)}>Concluir</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

async function callTester(token: string, body: Record<string, unknown>) {
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL ?? ''}/functions/v1/test-agent-profile`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: `Resposta inválida (${res.status})` }));
}

// ------------------------------------------------------------------------------------------------ testar a AMAIA
function TestPanel({ profileId, token, dirty }: { profileId: string | null; token: string | null; dirty: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }); }, [turns, sending]);
  const last = [...turns].reverse().find((t) => t.role === 'assistant' && t.actions);
  async function send() {
    const msg = input.trim();
    if (!msg || !profileId || !token) return;
    setInput('');
    const history = turns.map((t) => ({ role: t.role, content: t.content }));
    setTurns((t) => [...t, { role: 'user', content: msg, at: hhmm() }]);
    setSending(true);
    const d = await callTester(token, { profile_id: profileId, mode: 'chat', message: msg, history });
    setSending(false);
    if (!d?.ok) { toast.error('A AMAIA não respondeu no teste', { description: d?.error }); return; }
    setTurns((t) => [...t, { role: 'assistant', content: d.reply ?? '', at: hhmm(), actions: d.simulated_actions }]);
  }
  const acts: string[] = [];
  if (last?.actions?.legal) acts.push('Passaria para o Jurídico');
  else if (last?.actions?.handoff) acts.push('Passaria para um atendente');
  last?.actions?.media?.forEach((m) => acts.push(`Enviaria a mídia “${m}”`));
  return (
    <section id="testar-amaia" className={`${box} flex min-w-0 flex-col p-4`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)]">Testar a AMAIA</h3>
        {turns.length > 0 && <button type="button" onClick={() => setTurns([])} className="inline-flex items-center gap-1 text-xs text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"><X className="h-3.5 w-3.5" /> Limpar</button>}
      </div>
      <span className="mb-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--color-accent-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--accent-primary)]"><Info className="h-3.5 w-3.5" /> Teste — não envia para ninguém</span>
      {dirty && <div className="mb-2"><Warn>O teste usa o que está <b>salvo</b>. Salve antes para testar as mudanças.</Warn></div>}
      <div className="flex min-h-[260px] flex-1 flex-col gap-3 overflow-y-auto rounded-[var(--radius-control)] bg-[var(--color-bg-primary)] p-3 @min-[1280px]/ag:max-h-[calc(100dvh-420px)]">
        {turns.length === 0 && !sending && <p className="m-auto max-w-[240px] text-center text-xs text-[var(--color-text-muted)]">Escreva como se fosse um cliente e veja como a AMAIA responderia com a fase ativa.</p>}
        {turns.map((t, i) => (
          <div key={i} className={cn('flex items-end gap-2', t.role === 'user' && 'flex-row-reverse')}>
            <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full', t.role === 'user' ? 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]' : 'bg-[var(--color-surface)] text-[var(--accent-primary)]')}>
              {t.role === 'user' ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
            </span>
            <div className={cn('max-w-[85%] rounded-2xl px-3 py-2 text-sm', t.role === 'user' ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text-primary)]' : 'border border-[var(--color-border-soft)] bg-[var(--color-surface)] text-[var(--color-text-primary)]')}>
              <div className="whitespace-pre-wrap break-words">{t.content}</div>
              <div className="mt-1 text-right text-[10px] text-[var(--color-text-muted)]">{t.at}</div>
            </div>
          </div>
        ))}
        {sending && <div className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]"><Loader2 className="h-3.5 w-3.5 animate-spin" /> AMAIA está escrevendo…</div>}
        <div ref={endRef} />
      </div>
      <div className="mt-3 flex gap-2">
        <input aria-label="Mensagem de teste" className={field} value={input} placeholder="Digite uma mensagem de teste…" disabled={sending || !profileId}
          onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void send(); } }} />
        <Button onClick={() => void send()} disabled={sending || !input.trim() || !profileId}><Send className="h-4 w-4" /> Testar</Button>
      </div>
      {!profileId && <p className="mt-2 text-xs text-[var(--color-error)]">Sem fase ativa: escolha uma fase para testar.</p>}
      {acts.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 text-xs font-semibold text-[var(--color-text-secondary)]">Ações simuladas (não executadas)</div>
          <ul className="flex flex-col gap-1.5">{acts.map((a) => <li key={a} className="rounded-[var(--radius-control)] border border-[var(--color-border-soft)] px-3 py-1.5 text-sm text-[var(--color-text-primary)]">{a}</li>)}</ul>
        </div>
      )}
      <p className="mt-2 text-[11px] text-[var(--color-text-muted)]">Foto vira “[imagem] descrição”, PDF “[documento recebido(a)]” e áudio chega transcrito. Cada teste consome tokens.</p>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ tela
export function AgentWorkspace() {
  const { session } = useAuth();
  const { userId, role } = useAppUser();
  const isAdmin = role === 'admin';
  const token = session?.access_token ?? null;
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<Config | null>(null);
  const [cfg, setCfg] = useState<Config | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [manage, setManage] = useState(false);
  const [preview, setPreview] = useState<{ text: string; unresolved: string[] } | null | 'loading'>(null);
  const [advanced, setAdvanced] = useState(false);
  const [openaiKey, setOpenaiKey] = useState('');
  const [openaiKeyExists, setOpenaiKeyExists] = useState(false);

  const active = profiles.find((p) => p.is_active) ?? null;

  const load = useCallback(async () => {
    const sb = getSupabase();
    const [c, p] = await Promise.all([
      sb.from('ai_agent_config').select('*').maybeSingle(),
      sb.from('ai_agent_profiles').select('id, name, description, body, status, is_active, updated_at').order('is_active', { ascending: false }).order('name'),
    ]);
    if (c.error) toast.error('Não foi possível carregar o agente', { description: c.error.message });
    const d = (c.data ?? {}) as Record<string, unknown>;
    const vars = (d.variables ?? {}) as Record<string, unknown>;
    const conf: Config = {
      id: (d.id as string) ?? null, guardrails: String(d.guardrails_prompt ?? d.system_prompt ?? ''), temperature: Number(d.temperature ?? 0.7),
      maxTokens: Number(d.max_tokens ?? 1000), isActive: d.is_active == null ? true : Boolean(d.is_active), whatsapp: Boolean(d.active_whatsapp ?? true),
      instagram: Boolean(d.active_instagram ?? false), autoMove: Boolean(d.auto_move_leads ?? true), model: String(d.model ?? 'gpt-4.1-mini'),
      timezone: String(d.timezone ?? 'America/Sao_Paulo'), vars: Object.entries(vars).map(([key, value]) => ({ key, value: String(value ?? '') })),
    };
    setSaved(conf); setCfg(conf);
    const ps = (p.data ?? []) as Profile[];
    setProfiles(ps);
    setBody(ps.find((x) => x.is_active)?.body ?? '');
    setLoaded(true);
  }, []);
  useEffect(() => { if (userId) void load(); }, [userId, load]);
  useEffect(() => {
    if (!token) return;
    fetch('/api/credentials?keys=openai_api_key', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json()).then((b) => setOpenaiKeyExists(Boolean(b?.openai_api_key?.exists))).catch(() => {});
  }, [token]);

  const cfgDirty = !!cfg && !!saved && JSON.stringify(cfg) !== JSON.stringify(saved);
  const bodyDirty = !!active && body !== active.body;
  const dirty = cfgDirty || bodyDirty || !!openaiKey.trim();
  const check = useMemo(() => checkVars(cfg?.vars ?? [], [cfg?.guardrails ?? '', body]), [cfg?.vars, cfg?.guardrails, body]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  if (!loaded || !cfg) return <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-64" /><Skeleton className="h-48" /></div>;
  const set = (patch: Partial<Config>) => setCfg((c) => (c ? { ...c, ...patch } : c));
  const setVar = (i: number, patch: Partial<{ key: string; value: string }>) => set({ vars: cfg.vars.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  const on = cfg.isActive && (cfg.whatsapp || cfg.instagram);

  async function save() {
    if (!cfg) return;
    if (check.blocking) { toast.error('Corrija as variáveis marcadas (repetida ou sem chave) antes de salvar.'); return; }
    if (!(cfg.temperature >= 0 && cfg.temperature <= 2)) { toast.error('Temperatura entre 0 e 2.'); return; }
    if (!(cfg.maxTokens >= 100 && cfg.maxTokens <= 8000)) { toast.error('Máx. de tokens entre 100 e 8000.'); return; }
    if (bodyDirty && !body.trim()) { toast.error('O texto da fase ativa não pode ficar vazio.'); return; }
    setSaving(true);
    const sb = getSupabase();
    if (cfgDirty) {
      const vars: Record<string, string> = {};
      cfg.vars.forEach(({ key, value }) => { const k = normKey(key); if (k) vars[k] = value; });
      const payload = {
        guardrails_prompt: cfg.guardrails, temperature: cfg.temperature, max_tokens: cfg.maxTokens, is_active: cfg.isActive,
        active_whatsapp: cfg.whatsapp, active_instagram: cfg.instagram, auto_move_leads: cfg.autoMove, model: cfg.model, timezone: cfg.timezone, variables: vars,
      };
      const { error } = cfg.id ? await sb.from('ai_agent_config').update(payload).eq('id', cfg.id) : await sb.from('ai_agent_config').insert(payload);
      if (error) { setSaving(false); toast.error('Não foi possível salvar o agente', { description: error.message }); return; }
    }
    if (bodyDirty && active) {
      const { error } = await sb.from('ai_agent_profiles').update({ body }).eq('id', active.id);
      if (error) { setSaving(false); toast.error('Não foi possível salvar a fase ativa', { description: error.message }); void load(); return; }
    }
    if (openaiKey.trim()) {
      try {
        const res = await fetch('/api/credentials', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? ''}` }, body: JSON.stringify({ credentials: { openai_api_key: openaiKey.trim() } }) });
        const b = await res.json();
        if (!res.ok || !b.success) throw new Error(b.message ?? 'Falha ao salvar a chave.');
        setOpenaiKey(''); setOpenaiKeyExists(true);
      } catch (e) { setSaving(false); toast.error('O resto foi salvo, mas a chave da OpenAI falhou', { description: e instanceof Error ? e.message : String(e) }); void load(); return; }
    }
    setSaving(false);
    toast.success('Agente salvo. Vale a partir da próxima mensagem.');
    setPreview(null);
    void load();
  }
  function discard() { setCfg(saved); setBody(active?.body ?? ''); setOpenaiKey(''); }

  async function duplicate() {
    if (!active) return;
    const { error } = await getSupabase().from('ai_agent_profiles').insert({ name: `${active.name} (cópia)`, description: active.description, body: active.body, status: 'draft', is_active: false });
    if (error) { toast.error('Não foi possível duplicar', { description: error.message }); return; }
    toast.success('Cópia criada como rascunho. Edite em “Gerenciar fases”.');
    setManage(true);
    void load();
  }
  async function showPreview() {
    if (!active || !token) return;
    setPreview('loading');
    const d = await callTester(token, { profile_id: active.id, mode: 'preview' });
    if (!d?.ok) { setPreview(null); toast.error('Não foi possível montar o prompt', { description: d?.error }); return; }
    setPreview({ text: d.system_prompt ?? '', unresolved: d.unresolved_variables ?? [] });
  }

  return (
    <div className="@container/ag flex flex-col gap-4 pb-2">
      <a href="#testar-amaia" className={`${box} flex items-center justify-between gap-3 p-3 @min-[1280px]/ag:hidden`}>
        <span className="flex items-center gap-2 text-sm font-semibold text-[var(--accent-primary)]"><MessageCircle className="h-5 w-5" /> Testar a AMAIA <span className="font-normal text-[var(--color-text-secondary)]">· não envia para ninguém</span></span>
        <ChevronDown className="h-4 w-4 text-[var(--color-text-secondary)]" />
      </a>
      <div className="grid gap-4 @min-[1280px]/ag:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* 1. status */}
          <Section title="Status do agente" actions={on ? <Pill tone="ok">Ativa</Pill> : <Pill tone="warn">Desligada</Pill>}>
            <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
              <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
                <Toggle on={cfg.isActive} onChange={(v) => set({ isActive: v })} label="Agente" disabled={!isAdmin} />
                <Toggle on={cfg.whatsapp} onChange={(v) => set({ whatsapp: v })} label="Responder no WhatsApp" disabled={!isAdmin} />
                <Toggle on={cfg.instagram} onChange={(v) => set({ instagram: v })} label="Responder no Instagram" disabled={!isAdmin} />
              </div>
              <div className="flex gap-3">
                <label className="flex w-28 flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]" title="0 = mais previsível · 1 = mais criativa">Temperatura
                  <input className={field} inputMode="decimal" value={String(cfg.temperature).replace('.', ',')} disabled={!isAdmin}
                    onChange={(e) => { const n = Number(e.target.value.replace(',', '.')); if (!Number.isNaN(n)) set({ temperature: n }); }} /></label>
                <label className="flex w-28 flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]" title="Tamanho máximo de cada resposta">Máx. de tokens
                  <input className={field} inputMode="numeric" value={cfg.maxTokens} disabled={!isAdmin} onChange={(e) => set({ maxTokens: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
              </div>
            </div>
            {!on && <div className="mt-3"><Warn>AMAIA desligada: mensagens novas vão direto para a equipe (com aviso). Ligue de novo aqui ou no selo do topo.</Warn></div>}
          </Section>

          {/* 2. regras fixas */}
          <Section title="Regras fixas (Base Global)" icon={<ShieldCheck className="h-4 w-4" />}
            subtitle="Valem em todas as fases: identidade, tom de voz e o que a AMAIA nunca pode fazer (inventar preço, passar chave Pix, prometer data)."
            actions={<span className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] bg-[rgba(245,158,11,0.14)] px-2.5 py-1 text-xs font-medium text-[var(--color-text-primary)]"><AlertTriangle className="h-3.5 w-3.5 text-[#B45309]" /> Mudanças aqui afetam todos os atendimentos.</span>}>
            <BigEditor label="Regras fixas (Base Global)" value={cfg.guardrails} onChange={(v) => set({ guardrails: v })} rows={14} disabled={!isAdmin} />
          </Section>

          {/* 3. fase ativa */}
          <Section title="Fase ativa" icon={<Layers className="h-4 w-4" />} subtitle="O comportamento desta fase do parque (pré-abertura, vendas, operação…). Só uma fase fica ativa por vez."
            actions={isAdmin && <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => { if (bodyDirty) { toast.error('Salve ou descarte as mudanças da fase antes de trocar.'); return; } setSwitchOpen(true); }}><ArrowLeftRight className="h-3.5 w-3.5" /> Trocar fase</Button>
              <Button size="sm" variant="outline" onClick={() => void duplicate()} disabled={!active}><Copy className="h-3.5 w-3.5" /> Duplicar</Button>
              <Button size="sm" variant="outline" onClick={() => setManage((v) => !v)}><Settings2 className="h-3.5 w-3.5" /> {manage ? 'Fechar fases' : 'Gerenciar fases'}</Button>
            </div>}>
            {active ? (
              <>
                <div className="mb-2 flex flex-wrap items-center gap-2"><span className="text-sm font-semibold text-[var(--color-text-primary)]">{active.name}</span><Pill tone="ok">Em uso</Pill></div>
                <BigEditor label={`Fase ativa — ${active.name}`} value={body} onChange={setBody} rows={14} disabled={!isAdmin} />
                {bodyDirty && <div className="mt-2"><Warn>Esta é a fase EM USO: ao salvar, a mudança vale na hora para os atendimentos reais. Para preparar com calma, use “Duplicar”.</Warn></div>}
              </>
            ) : <Warn tone="bad">Nenhuma fase ativa: a AMAIA está usando só as regras fixas. Use “Trocar fase” para escolher uma.</Warn>}
          </Section>
          {manage && <div className={`${box} p-4`}><AIAgentProfiles /><div className="mt-3 flex justify-end"><Button variant="outline" size="sm" onClick={() => { setManage(false); void load(); }}>Fechar e atualizar</Button></div></div>}

          {/* 4. variáveis */}
          <Section title="Variáveis" subtitle={<>Chave = valor. No texto, use <code>{'{chave}'}</code>.</>}
            actions={isAdmin && <Button size="sm" variant="ghost" onClick={() => set({ vars: [...cfg.vars, { key: '', value: '' }] })}><Plus className="h-3.5 w-3.5" /> Adicionar</Button>}>
            {check.missing.length > 0 && <div className="mb-3"><Warn tone="bad">O texto usa variáveis que não existem: <b>{check.missing.map((k) => `{${k}}`).join(', ')}</b>. Elas iriam “cruas” para a AMAIA. Adicione abaixo.</Warn></div>}
            <div className="hidden grid-cols-[minmax(140px,220px)_16px_minmax(0,1fr)_auto] gap-2 px-1 pb-1 text-xs font-medium text-[var(--color-text-muted)] @min-[640px]/ag:grid"><span>Chave</span><span /><span>Valor</span><span /></div>
            <ul className="flex flex-col gap-2">
              {cfg.vars.map((v, i) => {
                const st = check.perRow[i];
                return (
                  <li key={i} className={cn('grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-[var(--radius-control)] @min-[640px]/ag:grid-cols-[minmax(140px,220px)_16px_minmax(0,1fr)_auto]', st === 'repetida' && 'bg-[rgba(245,158,11,0.10)] p-1')}>
                    <input aria-label={`Chave ${i + 1}`} className={cn(field, 'font-mono', st === 'sem_chave' && 'border-[var(--color-error)]', st === 'repetida' && 'border-[#F59E0B]')} value={v.key} placeholder="chave" disabled={!isAdmin}
                      onChange={(e) => setVar(i, { key: e.target.value })} />
                    <button type="button" aria-label={`Remover ${v.key || 'variável'}`} disabled={!isAdmin} onClick={() => set({ vars: cfg.vars.filter((_, j) => j !== i) })}
                      className="mt-2 justify-self-end rounded p-0.5 text-[var(--color-error)] hover:bg-[var(--color-surface-hover)] @min-[640px]/ag:col-start-4 @min-[640px]/ag:row-start-1"><Trash2 className="h-4 w-4" /></button>
                    <span className="hidden pt-2.5 text-center text-[var(--color-text-muted)] @min-[640px]/ag:block">=</span>
                    <div className="col-span-2 min-w-0 @min-[640px]/ag:col-span-1">
                      <textarea aria-label={`Valor de ${v.key || 'variável'}`} rows={v.value.length > 90 ? 3 : 1} className={cn(editorCls, 'min-h-10 py-2 font-sans text-sm', st === 'sem_chave' && 'border-[var(--color-error)]')}
                        value={v.value} placeholder="valor" disabled={!isAdmin} onChange={(e) => setVar(i, { value: e.target.value })} />
                      {st === 'repetida' && <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-[#B45309]"><AlertTriangle className="h-3.5 w-3.5" /> Variável repetida — deixe só uma.</p>}
                      {st === 'sem_chave' && <p className="mt-0.5 text-xs text-[var(--color-error)]">Informe a chave.</p>}
                      {st === 'nao_usada' && <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">Não aparece em nenhum texto (pode apagar se não for usar).</p>}
                      {SYSTEM_VARS[normKey(v.key)] && <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">Usada pelo sistema: {SYSTEM_VARS[normKey(v.key)]}.</p>}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3"><Warn tone="info">Automáticas (preenchidas pelo sistema): {AUTO_VARS.map((k) => `{${k}}`).join(', ')}.</Warn></div>
          </Section>

          {/* 5. prompt final */}
          <Section title="Prompt final" icon={<Eye className="h-4 w-4" />} subtitle="Regras fixas + fase ativa + variáveis, exatamente como a AMAIA recebe (versão salva).">
            {preview === null && <Button variant="outline" onClick={() => void showPreview()} disabled={!active}><Eye className="h-4 w-4" /> Ver o que a AMAIA recebe</Button>}
            {preview === 'loading' && <div className="flex items-center gap-2 text-sm text-[var(--color-text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Montando…</div>}
            {preview && preview !== 'loading' && (
              <div className="flex flex-col gap-2">
                {dirty && <Warn>Mostra a versão salva. Salve para ver as mudanças.</Warn>}
                {preview.unresolved.length > 0 && <Warn tone="bad">Sem valor: <b>{preview.unresolved.join(', ')}</b>.</Warn>}
                <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-bg-primary)] p-3 font-mono text-xs leading-relaxed text-[var(--color-text-primary)]">{preview.text}</pre>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(preview.text); toast.success('Prompt copiado'); }}><Copy className="h-3.5 w-3.5" /> Copiar</Button>
                  <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>Fechar</Button>
                </div>
              </div>
            )}
          </Section>

          {/* avançado (o que já existia: chave da OpenAI, modelo de IA, fuso, funil) */}
          {isAdmin && (
            <section className={box}>
              <button type="button" onClick={() => setAdvanced((v) => !v)} aria-expanded={advanced} className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-[var(--color-text-primary)]">
                Configurações avançadas <ChevronDown className={cn('h-4 w-4 transition-transform', advanced && 'rotate-180')} />
              </button>
              {advanced && (
                <div className="grid gap-4 border-t border-[var(--color-border-card)] p-4 @min-[700px]/ag:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)] @min-[700px]/ag:col-span-2">Chave da OpenAI
                    <input className={field} type="password" autoComplete="off" value={openaiKey} onChange={(e) => setOpenaiKey(e.target.value)} placeholder={openaiKeyExists ? '•••••••••••• (configurada — deixe em branco para manter)' : 'sk-…'} /></label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Modelo de IA
                    <select className={field} value={cfg.model} onChange={(e) => set({ model: e.target.value })}>{[...new Set([cfg.model, ...GPT_MODELS])].map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Fuso horário
                    <select className={field} value={cfg.timezone} onChange={(e) => set({ timezone: e.target.value })}>{[...new Set([cfg.timezone, ...TIMEZONES])].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
                  <label className="flex items-start gap-2 text-sm text-[var(--color-text-primary)] @min-[700px]/ag:col-span-2">
                    <input type="checkbox" className="mt-1" checked={cfg.autoMove} onChange={(e) => set({ autoMove: e.target.checked })} />
                    <span>Mover leads no funil automaticamente<span className="block text-xs text-[var(--color-text-secondary)]">Com sinal claro, a IA move o card entre estágios que têm critério definido (fica no histórico).</span></span>
                  </label>
                </div>
              )}
            </section>
          )}
        </div>

        <div className="min-w-0 @min-[1280px]/ag:sticky @min-[1280px]/ag:top-2 @min-[1280px]/ag:self-start">
          <TestPanel profileId={active?.id ?? null} token={token} dirty={dirty} />
        </div>
      </div>

      {dirty && isAdmin && (
        <div className="sticky bottom-0 z-20 flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg">
          <AlertTriangle className="h-5 w-5 shrink-0 text-[#B45309]" />
          <div className="mr-auto min-w-0 text-sm"><b className="text-[var(--color-text-primary)]">Alterações não salvas</b>
            <span className="block text-xs text-[var(--color-text-secondary)]">{[cfgDirty && 'agente', bodyDirty && 'fase ativa', openaiKey.trim() && 'chave da OpenAI'].filter(Boolean).join(' · ')} — valem a partir da próxima mensagem depois de salvar.</span></div>
          <Button variant="outline" onClick={discard} disabled={saving}>Descartar</Button>
          <Button onClick={() => void save()} loading={saving}><Save className="h-4 w-4" /> Salvar</Button>
        </div>
      )}

      {switchOpen && <SwitchPhaseDialog profiles={profiles} current={active} onClose={() => setSwitchOpen(false)} onDone={() => { setSwitchOpen(false); setPreview(null); void load(); }} />}
    </div>
  );
}

function SwitchPhaseDialog({ profiles, current, onClose, onDone }: { profiles: Profile[]; current: Profile | null; onClose: () => void; onDone: () => void }) {
  const options = profiles.filter((p) => !p.is_active && p.status !== 'archived');
  const [pick, setPick] = useState(options[0]?.id ?? '');
  const [note, setNote] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const target = options.find((p) => p.id === pick) ?? null;
  async function go() {
    if (!target) return;
    setBusy(true);
    const { error } = await getSupabase().rpc('activate_agent_profile', { p_profile_id: target.id, p_note: note.trim() || null });
    setBusy(false);
    if (error) { toast.error('Não foi possível trocar a fase', { description: error.message }); return; }
    toast.success(`A AMAIA agora usa “${target.name}”.`);
    onDone();
  }
  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} title="Trocar a fase ativa" widthClass="max-w-xl">
      {options.length === 0 ? <p className="text-sm text-[var(--color-text-secondary)]">Não há outra fase cadastrada. Use “Duplicar” ou “Gerenciar fases” para criar uma.</p> : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-[var(--color-text-secondary)]">Em uso agora: <b className="text-[var(--color-text-primary)]">{current?.name ?? 'nenhuma'}</b></p>
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Nova fase
            <select className={field} value={pick} onChange={(e) => { setPick(e.target.value); setAck(false); }}>{options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {target?.description && <p className="text-xs text-[var(--color-text-secondary)]">{target.description}</p>}
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Motivo (fica no histórico)
            <input className={field} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Ex.: abertura das vendas" /></label>
          <label className="flex items-start gap-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            Entendi: a AMAIA passa a responder com “{target?.name}” em TODOS os atendimentos, a partir da próxima mensagem.</label>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
        <Button onClick={() => void go()} loading={busy} disabled={!target || !ack}>Trocar fase</Button></div>
    </Dialog>
  );
}
