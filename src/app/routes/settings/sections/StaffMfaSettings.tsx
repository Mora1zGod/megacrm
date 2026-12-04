// Configurações → Equipe e acessos → Login com código (04/12/2026).
// Liga/desliga a exigência do código na organização em uso. Para LIGAR, quem liga confirma o próprio código antes ("Testar meu código"),
// assim ninguém fica trancado fora. Totens (perfil com pdv.kiosk) não pedem código.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { KeyRound, Loader2, MonitorX, ShieldCheck, ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { useAppUser } from '@/app/providers/AppUserProvider';
import { CodeForm } from '@/app/MfaGate';
import { deviceToken, mfaCall, sessionIdOf, sessionOk, type MfaStatus } from '@/lib/staffMfa';

export function StaffMfaSettings() {
  const { orgId } = useAppUser();
  const [st, setSt] = useState<MfaStatus | null>(null);
  const [on, setOn] = useState<boolean | null>(null);
  const [mine, setMine] = useState(false);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setErr('');
    try {
      const [s, me, o] = await Promise.all([
        mfaCall<MfaStatus>('status'),
        mfaCall<{ verified: boolean }>('self_test'),
        orgId ? getSupabase().from('organizations').select('staff_mfa_required').eq('id', orgId).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      setSt(s); setMine(me.verified);
      setOn(((o as { data: { staff_mfa_required?: boolean } | null }).data?.staff_mfa_required) ?? false);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Não foi possível carregar.'); }
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  const toggle = async (v: boolean) => {
    setBusy(true);
    try {
      await mfaCall('enable', { on: v });
      const { data } = await getSupabase().auth.getSession();
      sessionOk.set(sessionIdOf(data.session?.access_token), true);
      toast.success(v ? 'Pronto: o código passa a ser pedido em todo computador novo.' : 'Código desligado.');
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
    finally { setBusy(false); }
  };
  const forget = async () => {
    const t = deviceToken.get();
    try { if (t) await mfaCall('forget', { device: t }); } catch { /* segue */ }
    deviceToken.clear();
    toast.success('Este computador foi esquecido: na próxima entrada vai pedir o código.');
  };

  if (err) return <p className="rounded-lg bg-[var(--color-surface-hover)] p-4 text-sm">{err}</p>;
  if (!st || on === null) return <div className="grid place-items-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div>;

  return (
    <div className="grid max-w-3xl gap-4">
      <section className="rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-5">
        <div className="flex flex-wrap items-start gap-4">
          <span className={`grid h-12 w-12 place-items-center rounded-full ${on ? 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]' : 'bg-[rgba(245,158,11,0.16)] text-[#b45309]'}`}>
            {on ? <ShieldCheck className="h-6 w-6" /> : <ShieldOff className="h-6 w-6" />}
          </span>
          <div className="min-w-[220px] flex-1">
            <p className="text-base font-semibold">{on ? 'Código ligado nesta organização' : 'Código desligado nesta organização'}</p>
            <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
              Depois da senha, quem entra num computador novo recebe um código de 6 números no WhatsApp (ou no e-mail, se não tiver celular cadastrado).
              Dá para marcar "lembrar este computador" por 30 dias. Enquanto o código não é confirmado, o banco não entrega nem aceita nenhum dado.
              Os totens não pedem código.
            </p>
          </div>
          <Button loading={busy} variant={on ? 'outline' : 'default'} disabled={!on && !mine} onClick={() => void toggle(!on)}>
            {on ? 'Desligar' : 'Ligar o código'}
          </Button>
        </div>
        {!on && !mine && <p className="mt-3 rounded-lg bg-[var(--color-surface-hover)] px-3 py-2 text-xs">Para ligar, primeiro confirme o seu próprio código abaixo (assim ninguém fica trancado fora).</p>}
      </section>

      <section className="rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-5">
        <p className="flex items-center gap-2 font-semibold"><KeyRound className="h-5 w-5 text-[var(--accent-primary)]" />Seu código</p>
        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
          Vai para: {st.channels.whatsapp ? <>WhatsApp <b>{st.channels.whatsapp}</b></> : 'WhatsApp não disponível (sem celular no seu cadastro ou sem modelo de código aprovado)'}
          {st.channels.email && <> · e-mail <b>{st.channels.email}</b></>}
        </p>
        {mine ? <p className="mt-3 text-sm text-[var(--color-success)]">✓ Esta sessão já está confirmada.</p>
          : testing ? <div className="mt-4 max-w-sm"><CodeForm st={st} inline onDone={() => { setTesting(false); toast.success('Código conferido.'); void load(); }} /></div>
          : <Button className="mt-3" variant="outline" onClick={() => setTesting(true)}>Testar meu código</Button>}
        <div className="mt-4 border-t border-[var(--color-border-soft,var(--color-border-card))] pt-3">
          <Button variant="ghost" size="sm" onClick={() => void forget()}><MonitorX className="h-4 w-4" />Esquecer este computador</Button>
        </div>
      </section>
    </div>
  );
}
