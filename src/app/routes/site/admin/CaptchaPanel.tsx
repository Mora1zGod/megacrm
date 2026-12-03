// Proteção contra robôs (Cloudflare Turnstile) — Site e vendas → Configurações (03/12/2026).
// Vale para o site de vendas (pedido, cartão, Minhas compras), o login do Portal do Associado e o recadastramento.
// A Secret Key só vai para o servidor (site-admin 'turnstile_save' confere na Cloudflare e grava cifrada); nunca volta para a tela.
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ShieldCheck } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { F, fieldCls, Panel } from './ui';

async function call<T>(body: Record<string, unknown>): Promise<T & { ok: boolean; error?: string }> {
  const { data, error } = await getSupabase().functions.invoke('site-admin', { body });
  if (data) return data as T & { ok: boolean; error?: string };
  const ctx = (error as { context?: Response } | null)?.context;
  const j = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null;
  return { ok: false, error: (j as { error?: string } | null)?.error ?? 'Não foi possível falar com o servidor.' } as T & { ok: boolean; error?: string };
}

export function CaptchaPanel({ canManage }: { canManage: boolean }) {
  const [st, setSt] = useState<{ enabled: boolean; site_key: string | null } | null>(null);
  const [siteKey, setSiteKey] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void call<{ enabled: boolean; site_key: string | null }>({ action: 'turnstile_status' }).then((r) => { if (r.ok) setSt({ enabled: r.enabled, site_key: r.site_key }); }); }, []);

  const save = async () => {
    setBusy(true);
    const r = await call<{ enabled: boolean; site_key: string | null }>({ action: 'turnstile_save', site_key: siteKey.trim(), secret: secret.trim() });
    setBusy(false);
    if (!r.ok) { toast.error(r.error ?? 'Não deu certo.'); return; }
    setSecret(''); setSiteKey(''); setSt({ enabled: true, site_key: r.site_key });
    toast.success('Proteção ligada. Em até 1 minuto vale no site, no portal e no recadastramento.');
  };
  const off = async () => {
    if (!window.confirm('Desligar a proteção contra robôs? O site continua funcionando, só fica sem o captcha.')) return;
    setBusy(true);
    const r = await call<{ enabled: boolean }>({ action: 'turnstile_off' });
    setBusy(false);
    if (!r.ok) { toast.error(r.error ?? 'Não deu certo.'); return; }
    setSt({ enabled: false, site_key: null }); toast.success('Proteção desligada.');
  };

  return (
    <Panel icon={<ShieldCheck className="h-5 w-5" />} title="Proteção contra robôs (captcha)"
      subtitle="Cloudflare Turnstile: quase sempre invisível para o cliente. Protege o pedido, o cartão, Minhas compras, o login do portal e o recadastramento.">
      <div className="grid gap-3">
        <p className="text-sm">
          Situação: {st == null ? '…' : st.enabled
            ? <b className="text-[var(--color-success,#15803d)]">Ligada</b>
            : <b className="text-[var(--color-text-secondary)]">Desligada</b>}
          {st?.enabled && st.site_key && <span className="ml-2 font-mono text-xs text-[var(--color-text-muted)]">{st.site_key.slice(0, 10)}…</span>}
        </p>
        {canManage && (
          <>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Na Cloudflare: <b>Turnstile → Add widget</b>, domínios <b>crm.amaipark.com</b>, <b>loja.amaipark.com</b> e <b>associado.amaipark.com</b>, modo <b>Managed</b>. Copie as duas chaves para cá.
              A Secret Key fica guardada cifrada e não aparece de novo.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <F label="Site Key"><input className={fieldCls} value={siteKey} onChange={(e) => setSiteKey(e.target.value)} autoComplete="off" spellCheck={false} /></F>
              <F label="Secret Key"><input className={fieldCls} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" spellCheck={false} /></F>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || !siteKey.trim() || !secret.trim()} onClick={() => void save()}
                className="h-9 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-4 text-sm font-semibold text-white disabled:opacity-50">{st?.enabled ? 'Trocar chaves' : 'Ligar proteção'}</button>
              {st?.enabled && <button type="button" disabled={busy} onClick={() => void off()}
                className="h-9 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-4 text-sm font-semibold text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50">Desligar</button>}
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
