// Configurações → Comunicação e integrações → Agente do caixa (04/12/2026, pedido do Gabriel: "os agentes do TEF e da impressora têm
// que ter local para baixar, em Configurações; mover a impressora e o TEF para lá — não ficam na aba do PDV").
// Tudo aqui é DESTE COMPUTADOR (token, impressora, modo de impressão), menos a chave "Usar TEF nas vendas" e o endereço do agente, que
// valem para a organização (pdv_settings, pdv.manage).
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CreditCard, Download, ExternalLink, Loader2, MonitorCheck, Plug, Printer, RefreshCw, Settings2, Wifi } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { Chip, Panel } from './pdvUi';
import { agentUrl, printAgent } from './escpos';
import { db, errText, rpc, tef, tefToken, useTefToken, type Settings } from './pdvApi';
import { downloadCashierShortcut, printPrefs } from './receipts';
import { PrinterSection } from './PrinterSection';

export const AGENT_ZIP = '/agente/agente-caixa-amai.zip';
export const AGENT_VERSION = '1.2.0';
const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm';
const lbl = 'grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]';

type Probe = { tone: 'ok' | 'warn' | 'bad' | 'muted'; text: string };
function useStationStatus(settings: Settings | null) {
  const [tefS, setTef] = useState<Probe>({ tone: 'muted', text: 'Verificando…' });
  const [prn, setPrn] = useState<Probe>({ tone: 'muted', text: 'Verificando…' });
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const check = useCallback(async () => {
    if (!settings?.tef_enabled) setTef({ tone: 'muted', text: 'Desligado' });
    else { setTef({ tone: 'muted', text: 'Verificando…' }); try { const r = await tef.status(settings.tef_agent_url); setTef(r.ok ? { tone: 'ok', text: 'Conectado' } : { tone: 'warn', text: 'Agente com erro' }); } catch { setTef({ tone: 'bad', text: 'Sem agente' }); } }
    if (printPrefs.mode() === 'navegador') setPrn({ tone: 'ok', text: 'Pelo navegador' });
    else if (!tefToken.get()) setPrn({ tone: 'warn', text: 'Falta o token' });
    else { setPrn({ tone: 'muted', text: 'Verificando…' }); try { const i = await printAgent.info(tefToken.get()); setPrn(i.printer ? { tone: 'ok', text: 'Disponível' } : { tone: 'warn', text: 'Escolha a impressora' }); } catch { setPrn({ tone: 'bad', text: 'Sem agente' }); } }
  }, [settings?.tef_enabled, settings?.tef_agent_url]);
  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const browser: Probe = /Edg\//.test(ua) || /Chrome\//.test(ua) ? { tone: 'ok', text: 'Compatível' } : { tone: 'warn', text: 'Use Chrome ou Edge' };
  const sync: Probe = !online ? { tone: 'bad', text: 'Sem internet' } : settings ? { tone: 'ok', text: 'Em dia' } : { tone: 'warn', text: 'Sem configuração salva' };
  return { tefS, prn, browser, sync, check };
}

export default function AgentSettings() {
  const perms = usePermission();
  const canManage = perms.can('pdv.manage');
  const [settings, setSettings] = useState<Settings | null | undefined>(undefined);
  const load = useCallback(async () => {
    const { data } = await db().from('pdv_settings').select('*').maybeSingle();
    setSettings((data as Settings | null) ?? null);
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (settings === undefined) return <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin" />;
  return <AgentBody settings={settings} canManage={canManage} reload={load} />;
}

function AgentBody({ settings, canManage, reload }: { settings: Settings | null; canManage: boolean; reload: () => void }) {
  const st = useStationStatus(settings);
  const [tefOn, setTefOn] = useState(settings?.tef_enabled ?? false);
  const [url, setUrl] = useState(settings?.tef_agent_url ?? agentUrl.get());
  const [token, setToken] = useTefToken();
  const [test, setTest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const checkSaved = async (want: boolean) => {
    const { data, error } = await db().from('pdv_settings').select('tef_enabled').maybeSingle();
    if (error || !data) { toast.error(`Não consegui conferir o que foi salvo${error ? `: ${errText(error.message)}` : '.'}`); return false; }
    if ((data as { tef_enabled: boolean }).tef_enabled !== want) { toast.error('O banco não gravou o "Usar TEF".'); return false; }
    return true;
  };
  const toggleTef = async (v: boolean) => {
    setTefOn(v);
    try {
      await rpc('pdv_settings_save', { p: { tef_enabled: v, tef_agent_url: url } });
      if (await checkSaved(v)) toast.success(v ? 'TEF ligado: débito e crédito pelo pinpad aparecem no caixa.' : 'TEF desligado.');
      reload();
    } catch (e) { setTefOn(!v); toast.error((e as Error).message); }
  };
  const saveUrl = async () => {
    setBusy(true); agentUrl.set(url);
    try { if (canManage) await rpc('pdv_settings_save', { p: { tef_agent_url: url } }); toast.success('Endereço do agente salvo.'); reload(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const ping = async () => {
    agentUrl.set(url); setTest('Testando…');
    try { const r = await tef.status(url); setTest(r.ok ? `Agente OK${r.version ? ` v${r.version}` : ''} · pinpad ${r.pinpad ?? '?'}${r.acquirer ? ` · ${r.acquirer}` : ''}` : 'Agente respondeu com erro'); }
    catch (e) { setTest((e as Error).message); }
    void st.check();
  };
  const items: Array<[typeof Wifi, string, Probe]> = [[CreditCard, 'TEF', st.tefS], [Printer, 'Impressora', st.prn], [MonitorCheck, 'Navegador', st.browser], [RefreshCw, 'Sincronização', st.sync]];
  return (
    <div className="grid grid-cols-1 gap-4">
      <p className="text-sm text-[var(--color-text-secondary)]">O <b>agente do caixa</b> é um programa pequeno que fica aberto no computador do caixa: imprime direto na térmica e fala com o pinpad do TEF. Token, impressora e modo de impressão valem <b>só para este computador</b>.</p>

      <Panel icon={Download} title="Baixar o agente do caixa" desc={`Versão ${AGENT_VERSION} · Windows`}>
        <div className="grid gap-3 text-sm md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
          <ol className="ml-4 list-decimal space-y-1 text-[var(--color-text-secondary)]">
            <li>Instale o <b>Node.js LTS</b> (programa que roda o agente) — <a className="inline-flex items-center gap-1 text-[var(--accent-primary)] underline" href="https://nodejs.org" target="_blank" rel="noopener noreferrer">nodejs.org<ExternalLink className="h-3 w-3" /></a>.</li>
            <li>Baixe o agente e extraia em <code>C:\AMAI\agente</code>.</li>
            <li>Dê dois cliques em <b>iniciar-com-windows.bat</b> (uma vez). O agente roda <b>sem janela</b>, com um ícone perto do relógio, e abre sozinho quando o Windows liga. Se ele parar, volta sozinho.</li>
            <li>Botão direito no ícone → <b>Copiar token</b> e cole aqui embaixo.</li>
            <li>No Chrome: cadeado ao lado de crm.amaipark.com → Configurações do site → <b>Acesso à rede local</b> → Permitir.</li>
          </ol>
          <div className="grid gap-2">
            <a href={AGENT_ZIP} download className="inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-fill-hover)]"><Download className="h-4 w-4" />Baixar agente do caixa (.zip)</a>
            <Button variant="outline" size="sm" onClick={() => downloadCashierShortcut()}><Download className="h-4 w-4" />Atalho do caixa (Windows)</Button>
            <Button variant="outline" size="sm" onClick={() => downloadCashierShortcut(`${location.origin}/totem`, { kiosk: true, file: 'Totem AMAI.bat' })}><Download className="h-4 w-4" />Atalho do totem</Button>
          </div>
        </div>
      </Panel>

      <Panel icon={MonitorCheck} title="Status deste computador" right={<Button size="sm" variant="ghost" onClick={() => void st.check()}><RefreshCw className="h-4 w-4" />Verificar</Button>}>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {items.map(([I, l, p]) => (
            <li key={l} className="flex items-center gap-3 rounded-xl border border-[var(--color-border-card)] p-3">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]"><I className="h-5 w-5" /></span>
              <span className="grid gap-1"><span className="text-sm font-semibold">{l}</span><Chip tone={p.tone}>{p.text}</Chip></span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel icon={Settings2} title="Token deste computador" desc="Aparece na janela do agente. O mesmo token vale para a impressora e para o TEF.">
        <div className="grid gap-2 text-sm sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-end">
          <label className={lbl}>Token<input className={`${field} font-mono`} value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <label className={lbl}>Endereço do agente<input className={`${field} font-mono`} value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <Button variant="outline" loading={busy} onClick={() => void saveUrl()}>Salvar endereço</Button>
        </div>
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">O token fica gravado assim que é colado.</p>
      </Panel>

      <PrinterSection />

      <Panel icon={Wifi} title="TEF (pinpad)" desc="Débito e crédito pelo pinpad ligado neste computador.">
        <div className="grid gap-3 text-sm">
          <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border-card)] p-3"><span><b>Usar TEF nas vendas</b><span className="block text-xs text-[var(--color-text-secondary)]">Formas "TEF · débito/crédito" no caixa e no totem. Vale para a organização e grava na hora.</span></span>
            <input type="checkbox" className="h-5 w-5" disabled={!canManage} checked={tefOn} onChange={(e) => void toggleTef(e.target.checked)} /></label>
          <div className="flex flex-wrap items-center gap-2"><Button variant="outline" onClick={() => void ping()}><Plug className="h-4 w-4" />Testar o TEF</Button>{test && <span className="text-xs">{test}</span>}</div>
          <p className="text-xs text-[var(--color-text-muted)]">O agente fala com o pinpad e com a TEF (Getcard). Nenhum dado de cartão passa pelo CRM — só NSU, autorização e bandeira.</p>
        </div>
      </Panel>
    </div>
  );
}
