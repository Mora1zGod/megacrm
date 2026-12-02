// Configurações → Integrações → Getnet (cartão de crédito do site). Tudo passa pela Edge Function getnet-admin
// (financial.setup). Segredos não voltam para a tela depois de salvos.
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { CheckCircle2, Copy, CreditCard, Loader2, RefreshCw, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { Field, inputCls } from './ui';

interface Status {
  configured: boolean; client_id_hint: string | null; secret_hint: string | null; seller_id: string | null; env: 'homolog' | 'production';
  webhook_url: string; webhook_user: string | null; registered_at: string | null; register_error: string | null; site_card_enabled: boolean;
}
interface Business { credit_enabled: boolean; debit_enabled: boolean; pix_enabled: boolean; brands: Array<{ brand: string; enabled: boolean; max_installments: number; with_interest: number[] }> }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke('getnet-admin', { body });
  if (data?.ok) return data as T;
  let m = data?.error as string | undefined;
  if (!m && error && 'context' in error) { try { m = (await (error as { context: Response }).context.json())?.error; } catch { /* */ } }
  throw new Error(m ?? 'A função getnet-admin ainda não foi publicada no servidor.');
}

export function GetnetSettings() {
  const can = usePermission().can('financial.setup');
  const [st, setSt] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({ client_id: '', client_secret: '', seller_id: '' });
  const [env, setEnv] = useState<'homolog' | 'production'>('production');
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState<{ user: string; pass: string } | null>(null);
  const [biz, setBiz] = useState<Business | null>(null);

  const load = async () => {
    try { const s = await call<Status>({ action: 'config_status' }); setSt(s); setEnv(s.env); setErr(null); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { if (can) void load(); }, [can]);
  if (!can) return <p className="text-sm text-[var(--color-text-muted)]">Seu perfil não permite configurar a Getnet.</p>;

  const save = async (regenerate = false) => {
    if (/@/.test(f.client_id)) { toast.error('O Client ID não é e-mail. Parece que o navegador preencheu com o seu login — apague e cole o Client ID da Getnet.'); return; }
    setBusy(true); setManual(null);
    try {
      const r = await call<{ register_error: string | null; webhook_user: string; webhook_pass: string | null }>({
        action: 'save_config', env, client_id: f.client_id.trim() || undefined, client_secret: f.client_secret.trim() || undefined,
        seller_id: f.seller_id.trim() || undefined, regenerate_webhook: regenerate, site_origin: window.location.origin,
      });
      setF({ client_id: '', client_secret: '', seller_id: '' });
      if (r.register_error) {
        toast.warning('Credenciais salvas, mas a Getnet não aceitou o cadastro automático do aviso.', { description: r.register_error });
        if (r.webhook_pass) setManual({ user: r.webhook_user, pass: r.webhook_pass });
      } else toast.success('Getnet configurada: credenciais testadas e aviso de pagamento cadastrado.');
      await load();
    } catch (e) { toast.error('Não foi possível salvar', { description: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };
  const loadBiz = async () => {
    setBusy(true);
    try { setBiz(await call<Business>({ action: 'business' })); }
    catch (e) { toast.error('Não foi possível ler a Getnet', { description: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };
  const copy = (t: string) => { void navigator.clipboard.writeText(t); toast.success('Copiado.'); };

  return (
    <div className="max-w-2xl space-y-4">
      <div className="rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4">
        <h3 className="mb-1 flex items-center gap-2 font-semibold"><CreditCard className="h-4 w-4 text-[var(--accent-primary)]" /> Getnet — cartão de crédito no site</h3>
        <p className="mb-3 text-sm text-[var(--color-text-secondary)]">
          O cliente paga na tela da própria Getnet (o número do cartão não passa pelo CRM). Use as credenciais do <b>Web Checkout</b> que a Getnet enviou.
          Ao salvar, o CRM testa as credenciais e cadastra sozinho o aviso de pagamento na Getnet.
        </p>
        {err && <p className="mb-3 rounded-lg bg-[rgba(239,68,68,0.08)] px-3 py-2 text-sm text-[var(--color-error)]">{err}</p>}
        <div className="space-y-3">
          <Field label="Ambiente" htmlFor="gn-env">
            <select id="gn-env" value={env} onChange={(e) => setEnv(e.target.value as 'homolog' | 'production')} className={inputCls}>
              <option value="production">Produção (vendas de verdade)</option>
              <option value="homolog">Homologação (testes da Getnet)</option>
            </select>
          </Field>
          <Field label="Client ID" htmlFor="gn-id" hint={st?.configured ? `Salvo (${st.client_id_hint}). Preencha só para trocar.` : 'Vem da Getnet (client_id).'}>
            <input id="gn-id" name="gn-cid-x" autoComplete="off" data-1p-ignore data-lpignore="true" spellCheck={false} value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })} className={inputCls} placeholder={st?.configured ? '••••••••' : ''} />
          </Field>
          <Field label="Client Secret" htmlFor="gn-secret" hint={st?.configured ? `Salvo (${st.secret_hint}). Preencha só para trocar.` : 'Vem da Getnet (client_secret). Fica cifrado.'}>
            <input id="gn-secret" name="gn-sec-x" type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" value={f.client_secret} onChange={(e) => setF({ ...f, client_secret: e.target.value })} className={inputCls} placeholder={st?.configured ? '••••••••' : ''} />
          </Field>
          <Field label="Seller ID" htmlFor="gn-seller" hint={st?.seller_id ? `Salvo: ${st.seller_id}. Preencha só para trocar.` : 'ID do vendedor/estabelecimento na Getnet (seller_id).'}>
            <input id="gn-seller" name="gn-sel-x" autoComplete="off" data-1p-ignore data-lpignore="true" spellCheck={false} value={f.seller_id} onChange={(e) => setF({ ...f, seller_id: e.target.value })} className={inputCls} />
          </Field>
          <Button onClick={() => void save(false)} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Testar e salvar</Button>
        </div>
      </div>

      {st?.configured && (
        <div className="rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-sm">
          <h3 className="mb-2 font-semibold">Situação</h3>
          <ul className="space-y-1.5">
            <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-[var(--color-success)]" /> Credenciais salvas ({st.env === 'homolog' ? 'homologação' : 'produção'})</li>
            {st.registered_at && !st.register_error
              ? <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-[var(--color-success)]" /> Aviso de pagamento cadastrado na Getnet em {new Date(st.registered_at).toLocaleString('pt-BR')}</li>
              : <li className="flex items-start gap-2 text-[var(--color-warning,#b45309)]"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> Aviso de pagamento ainda não cadastrado{st.register_error ? `: ${st.register_error}` : ''}</li>}
            <li className="flex items-center gap-2">
              {st.site_card_enabled ? <CheckCircle2 className="h-4 w-4 text-[var(--color-success)]" /> : <TriangleAlert className="h-4 w-4 text-[var(--color-warning,#b45309)]" />}
              Cartão no site: {st.site_card_enabled ? 'ligado' : <>desligado — ligue em <Link to="/parque/site" className="font-semibold text-[var(--accent-primary)] hover:underline">Parque → Site → Configuração</Link></>}
            </li>
          </ul>
          <div className="mt-3 space-y-2">
            <CopyRow label="URL" value={st.webhook_url} onCopy={copy} />
            {st.webhook_user && <CopyRow label="Usuário" value={st.webhook_user} onCopy={copy} />}
            {manual && <CopyRow label="Senha" value={manual.pass} onCopy={copy} />}
          </div>
          {manual && <p className="mt-2 text-xs text-[var(--color-text-secondary)]">Cadastre URL, usuário e senha no portal da Getnet (Web Checkout → Webhook, autenticação “usuário e senha”). A senha só aparece agora.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void loadBiz()}>Ver parcelas e bandeiras na Getnet</Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => { if (window.confirm('Gerar novo usuário/senha do aviso e cadastrar de novo na Getnet?')) void save(true); }}>
              <RefreshCw className="h-3.5 w-3.5" /> Refazer cadastro do aviso
            </Button>
          </div>
          {biz && (
            <div className="mt-3 rounded-lg bg-[var(--color-surface-hover)] p-3 text-xs">
              <p>Crédito: <b>{biz.credit_enabled ? 'ativo' : 'desativado'}</b> · Débito: {biz.debit_enabled ? 'ativo' : 'desativado'} · Pix na Getnet: {biz.pix_enabled ? 'ativo (o site usa o Pix do ASAAS)' : 'desativado'}</p>
              <ul className="mt-1 space-y-0.5">
                {biz.brands.map((b) => <li key={b.brand}>{b.brand}: {b.enabled ? `até ${b.max_installments}x` : 'desativada'}{b.with_interest.length ? ` (com juros: ${b.with_interest.join(', ')}x)` : ''}</li>)}
              </ul>
              <p className="mt-1 text-[var(--color-text-muted)]">Para mudar parcelas/juros, peça à Getnet ou ajuste no portal deles. O site só mostra o “em até” configurado em Parque → Site.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CopyRow({ label, value, onCopy }: { label: string; value: string; onCopy: (v: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-16 text-xs font-semibold text-[var(--color-text-muted)]">{label}</span>
      <input readOnly value={value} onFocus={(e) => e.currentTarget.select()} className={`${inputCls} flex-1 font-mono text-xs`} />
      <Button size="sm" variant="outline" onClick={() => onCopy(value)} aria-label={`Copiar ${label}`}><Copy className="h-3.5 w-3.5" /></Button>
    </div>
  );
}
