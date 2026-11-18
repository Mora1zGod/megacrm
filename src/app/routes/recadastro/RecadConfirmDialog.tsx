import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Pause, Play, Send, XCircle } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { waNumber, type Submission } from './recadShared';

// Confirmação em lote para os cadastros "Prontos para lançar" (18/11/2026). Edge Function `recad-confirm`, UMA mensagem por
// vez com intervalo sorteado (número UAZAPI não oficial: disparo rápido em massa = risco de bloqueio do número).
// Quem já recebeu (evento `confirmacao_enviada`) fica fora. A tela precisa ficar aberta enquanto envia; pausar/fechar e voltar
// depois continua de onde parou.

const DEFAULT_TEXT = 'Oi, {nome}! Seu cadastro está certinho, pode ficar tranquilo(a). Ficamos felizes por você estar com a gente e agradecemos por ter preenchido seus dados. Estamos preparando tudo com muito carinho para receber você e sua família no AMAI Park, na última semana de dezembro. Se surgir qualquer novidade, avisaremos com antecedência por aqui. Um abraço! 💙🌴';
const TEXT_KEY = 'megacrm_recad_confirm_text';
const firstName = (n: string) => { const f = n.trim().split(/\s+/)[0] ?? ''; return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : ''; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Result = { id: string; name: string; ok: boolean; msg?: string };
type Channel = { id: string; label: string };

export default function RecadConfirmDialog({ rows, onClose }: { rows: Submission[]; onClose: () => void }) {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [channelId, setChannelId] = useState('');
  const [text, setText] = useState(() => { try { return localStorage.getItem(TEXT_KEY) || DEFAULT_TEXT; } catch { return DEFAULT_TEXT; } });
  const [sentIds, setSentIds] = useState<Set<string> | null>(null);
  const [gap, setGap] = useState(15); // segundos (média)
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const stopRef = useRef(false);

  useEffect(() => {
    const sb = getSupabase();
    void sb.from('channels').select('id, label, provider, is_active').eq('provider', 'uazapi').eq('is_active', true).order('label')
      .then(({ data }) => {
        const list = (data ?? []) as Channel[];
        setChannels(list);
        if (list.length) setChannelId((c) => c || list[0].id);
      });
    void sb.from('recad_events').select('submission_id').eq('kind', 'confirmacao_enviada').limit(10000)
      .then(({ data }) => setSentIds(new Set(((data ?? []) as Array<{ submission_id: string }>).map((e) => e.submission_id))));
  }, []);

  const doneNow = useMemo(() => new Set(results.filter((r) => r.ok).map((r) => r.id)), [results]);
  const noPhone = rows.filter((r) => !waNumber(r.holder_phone));
  const queue = useMemo(
    () => (sentIds ? rows.filter((r) => waNumber(r.holder_phone) && !sentIds.has(r.id) && !doneNow.has(r.id)) : []),
    [rows, sentIds, doneNow],
  );
  const already = sentIds ? rows.filter((r) => sentIds.has(r.id)).length : 0;
  const preview = text.replace(/\{nome\}/gi, firstName(rows[0]?.holder_name ?? 'Maria'));
  const okCount = results.filter((r) => r.ok).length;
  const failCount = results.length - okCount;
  const minutes = Math.ceil((queue.length * gap) / 60);

  async function start() {
    if (!channelId || !queue.length) return;
    try { localStorage.setItem(TEXT_KEY, text); } catch { /* sem armazenamento */ }
    stopRef.current = false;
    setRunning(true);
    const list = [...queue];
    for (let i = 0; i < list.length; i += 1) {
      if (stopRef.current) break;
      const r = list[i];
      const { data, error } = await getSupabase().functions.invoke('recad-confirm', { body: { submission_id: r.id, channel_id: channelId, text } });
      let res = data as { ok?: boolean; error?: string; skipped?: string } | null;
      if (!res && error) {
        const ctx = (error as { context?: Response }).context;
        try { res = ctx ? await ctx.json() : null; } catch { res = null; }
      }
      const ok = !!res?.ok || res?.skipped === 'already';
      setResults((prev) => [{ id: r.id, name: r.holder_name, ok, msg: ok ? (res?.skipped ? 'já tinha recebido' : undefined) : (res?.error ?? error?.message ?? 'falhou') }, ...prev]);
      // Erro do número (desconectado etc.): para tudo para não marcar a fila inteira como falha.
      if (!ok && !res?.skipped && /desativado|desconect|disconnected|UAZAPI|número/i.test(res?.error ?? '')) { stopRef.current = true; break; }
      if (i < list.length - 1 && !stopRef.current) {
        const wait = (gap * (0.7 + Math.random() * 0.6)) * 1000; // ±30 %
        for (let t = 0; t < wait && !stopRef.current; t += 500) await sleep(500);
      }
    }
    setRunning(false);
  }

  return (
    <Dialog open onClose={() => { if (!running) onClose(); }} title="Enviar confirmação aos prontos para lançar" widthClass="max-w-2xl">
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          <div className="rounded-xl border border-[var(--color-border-card)] p-2"><div className="text-xl font-bold text-[var(--color-text-primary)]">{sentIds ? queue.length : '…'}</div><div className="text-[var(--color-text-muted)]">a enviar</div></div>
          <div className="rounded-xl border border-[var(--color-border-card)] p-2"><div className="text-xl font-bold text-[var(--color-success)]">{sentIds ? already + okCount : '…'}</div><div className="text-[var(--color-text-muted)]">já receberam</div></div>
          <div className="rounded-xl border border-[var(--color-border-card)] p-2"><div className="text-xl font-bold text-[var(--color-text-secondary)]">{noPhone.length}</div><div className="text-[var(--color-text-muted)]">sem WhatsApp válido</div></div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-[var(--color-text-secondary)]">Enviar pelo número</span>
            <select value={channelId} disabled={running} onChange={(e) => setChannelId(e.target.value)}
              className="h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-2 text-[var(--color-text-primary)]">
              {channels === null && <option>Carregando…</option>}
              {channels?.length === 0 && <option value="">Nenhum número UAZAPI ativo</option>}
              {channels?.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-[var(--color-text-secondary)]">Intervalo entre mensagens</span>
            <select value={gap} disabled={running} onChange={(e) => setGap(Number(e.target.value))}
              className="h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-2 text-[var(--color-text-primary)]">
              <option value={10}>~10 s (mais rápido)</option>
              <option value={15}>~15 s (recomendado)</option>
              <option value={25}>~25 s (mais seguro)</option>
            </select>
          </label>
        </div>

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-[var(--color-text-secondary)]">Mensagem <span className="font-normal text-[var(--color-text-muted)]">— {'{nome}'} vira o primeiro nome do titular</span></span>
          <textarea value={text} disabled={running} onChange={(e) => setText(e.target.value)} rows={6}
            className="w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-2.5 text-[var(--color-text-primary)]" />
        </label>
        <div className="rounded-xl bg-[#e7f8ee] p-3 text-sm text-[#0f3d22] [[data-theme=dark]_&]:bg-[#123524] [[data-theme=dark]_&]:text-[#d6f5e3]">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide opacity-70">Prévia ({firstName(rows[0]?.holder_name ?? '') || 'exemplo'})</div>
          <p className="whitespace-pre-wrap">{preview}</p>
        </div>

        <p className="text-xs text-[var(--color-text-muted)]">
          Envia uma por vez, com intervalo variável, para o número não ser bloqueado. {queue.length > 0 && <>Tempo estimado: ~{minutes} min. </>}
          <b>Deixe esta tela aberta</b> até terminar. Se parar, é só abrir de novo: quem já recebeu não recebe outra vez.
        </p>

        {results.length > 0 && (
          <div className="max-h-40 overflow-y-auto rounded-xl border border-[var(--color-border-card)] p-2 text-sm">
            <div className="mb-1 font-semibold text-[var(--color-text-primary)]">{okCount} enviada(s){failCount ? ` · ${failCount} com erro` : ''}</div>
            {results.map((r) => (
              <div key={r.id} className="flex items-center gap-2 py-0.5">
                {r.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" /> : <XCircle className="h-4 w-4 shrink-0 text-[var(--color-error)]" />}
                <span className="truncate text-[var(--color-text-primary)]">{r.name}</span>
                {r.msg && <span className="truncate text-xs text-[var(--color-text-muted)]">— {r.msg}</span>}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          {!running && <Button variant="outline" onClick={onClose}>Fechar</Button>}
          {running ? (
            <Button variant="outline" onClick={() => { stopRef.current = true; }}><Pause className="h-4 w-4" /> Pausar</Button>
          ) : (
            <Button disabled={!channelId || !queue.length || text.trim().length < 10} onClick={() => void start()}
              className="bg-[#16a34a] text-white hover:bg-[#15803d]">
              {results.length ? <Play className="h-4 w-4" /> : <Send className="h-4 w-4" />}
              {results.length ? 'Continuar' : `Enviar para ${queue.length}`}
            </Button>
          )}
          {running && <span className="flex items-center gap-1 text-sm text-[var(--color-text-secondary)]"><Loader2 className="h-4 w-4 animate-spin" /> enviando…</span>}
        </div>
      </div>
    </Dialog>
  );
}
