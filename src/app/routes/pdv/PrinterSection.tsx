// PDV → Configurações → Impressora térmica DESTE computador (03/12/2026).
// Tudo aqui é do COMPUTADOR, não do usuário: a impressora escolhida fica gravada no agente do caixa (config.json) e o modo/bobina no
// navegador deste computador. Quem entrar no CRM neste caixa (qualquer usuário) imprime nesta impressora; trocou de computador, vale a
// impressora do outro computador.
import { useState } from 'react';
import { toast } from 'sonner';
import { Download, Loader2, Plug, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { tefToken } from './pdvApi';
import { agentUrl, printAgent } from './escpos';
import { downloadCashierShortcut, printPrefs, printTest } from './receipts';

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm';

export function PrinterSection() {
  const [mode, setMode] = useState(printPrefs.mode());
  const [paper, setPaper] = useState(printPrefs.paper());
  const [auto, setAuto] = useState(printPrefs.auto());
  const [token, setToken] = useState(tefToken.get());
  const [url, setUrl] = useState(agentUrl.get());
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<string[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const setM = (m: 'agente' | 'navegador') => { setMode(m); printPrefs.setMode(m); };
  const connect = async () => {
    tefToken.set(token.trim()); agentUrl.set(url); setBusy(true); setMsg(null);
    try {
      const i = await printAgent.info(token.trim());
      if (!i.windows) { setMsg('O agente respondeu, mas este computador não é Windows: a impressão direta só funciona no Windows.'); return; }
      const p = await printAgent.printers(token.trim());
      setList(p.printers); setCurrent(p.selected);
      setPick(p.selected ?? p.printers.find((n) => /elgin|i9/i.test(n)) ?? p.default ?? p.printers[0] ?? '');
      setMsg(`Agente do caixa v${i.version} conectado.`);
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const choose = async () => {
    setBusy(true);
    try { const r = await printAgent.select(tefToken.get(), pick); setCurrent(r.printer); toast.success(`Este caixa imprime na "${r.printer}".`); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const test = async () => { setBusy(true); try { await printTest(paper); } finally { setBusy(false); } };

  return (
    <section className="grid gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-sm">
      <p className="flex items-center gap-3 text-base font-semibold"><Printer className="h-6 w-6 text-[var(--accent-primary)]" />Impressora térmica deste computador</p>
      <p className="text-xs text-[var(--color-text-secondary)]">Vale para este computador, não para o usuário: quem entrar no CRM neste caixa imprime nesta impressora. Em outro caixa (ex.: AMAI MIX → AMAI CENTER), vale a impressora configurada lá.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className={`flex cursor-pointer gap-2 rounded-lg border p-3 ${mode === 'agente' ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)]' : 'border-[var(--color-border-card)]'}`}>
          <input type="radio" className="mt-0.5" checked={mode === 'agente'} onChange={() => setM('agente')} />
          <span><b>Direto na impressora (recomendado)</b><span className="block text-xs text-[var(--color-text-secondary)]">Pelo agente do caixa: escolhe a impressora aqui, sai preto e rápido, sem janela e sem mexer no Windows.</span></span>
        </label>
        <label className={`flex cursor-pointer gap-2 rounded-lg border p-3 ${mode === 'navegador' ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)]' : 'border-[var(--color-border-card)]'}`}>
          <input type="radio" className="mt-0.5" checked={mode === 'navegador'} onChange={() => setM('navegador')} />
          <span><b>Pelo navegador</b><span className="block text-xs text-[var(--color-text-secondary)]">Sem instalar nada: vai para a impressora padrão do Windows (precisa do atalho do caixa para não abrir janela).</span></span>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2">Bobina
          <select className={`${field} w-32`} value={paper} onChange={(e) => { const v = Number(e.target.value) as 80 | 58; setPaper(v); printPrefs.setPaper(v); }}><option value={80}>80 mm</option><option value={58}>58 mm</option></select></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); printPrefs.setAuto(e.target.checked); }} />Imprimir sozinho ao concluir a venda</label>
      </div>

      {mode === 'agente' ? (
        <div className="grid gap-2 rounded-lg bg-[var(--color-surface-hover)] p-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_200px]">
            <label className="text-xs text-[var(--color-text-secondary)]">Token do agente deste computador (aparece na janela do agente; é o mesmo do TEF)
              <input className={`${field} mt-1 font-mono`} value={token} onChange={(e) => setToken(e.target.value)} /></label>
            <label className="text-xs text-[var(--color-text-secondary)]">Endereço do agente
              <input className={`${field} mt-1 font-mono`} value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={busy || !token.trim()} onClick={() => void connect()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}Conectar ao agente</Button>
            {msg && <span className="text-xs">{msg}</span>}
          </div>
          {list && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-[240px] flex-1 text-xs text-[var(--color-text-secondary)]">Impressora deste caixa
                <select className={`${field} mt-1`} value={pick} onChange={(e) => setPick(e.target.value)}>
                  {list.length === 0 && <option value="">Nenhuma impressora instalada</option>}
                  {list.map((n) => <option key={n} value={n}>{n}</option>)}
                </select></label>
              <Button size="sm" disabled={busy || !pick || pick === current} onClick={() => void choose()}>Usar esta impressora</Button>
            </div>
          )}
          {current && <p className="text-xs">Imprimindo em: <b>{current}</b></p>}
          <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={busy} onClick={() => void test()}><Printer className="h-4 w-4" />Imprimir página de teste</Button></div>
          <ol className="ml-4 list-decimal space-y-1 text-xs text-[var(--color-text-secondary)]">
            <li>Instale o Node.js (nodejs.org, versão LTS) e copie a pasta do <b>agente do caixa</b> para o computador (ex.: <code>C:\AMAI\agente</code>).</li>
            <li>Abra <code>iniciar.bat</code> e copie o <b>token</b> que aparece na janela. Para abrir sozinho com o Windows, rode <code>iniciar-com-windows.bat</code> uma vez.</li>
            <li>Aqui: cole o token, <b>Conectar ao agente</b>, escolha a <b>ELGIN i9</b>, <b>Usar esta impressora</b> e <b>Imprimir página de teste</b> (2 papéis cortados, sem janela).</li>
            <li>A impressora precisa estar instalada no Windows (driver da Elgin). Brilho/meio-tom do driver não importam neste modo.</li>
          </ol>
        </div>
      ) : (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void test()}><Printer className="h-4 w-4" />Imprimir página de teste</Button>
            <Button variant="outline" size="sm" onClick={() => downloadCashierShortcut()}><Download className="h-4 w-4" />Baixar atalho do caixa (Windows)</Button>
          </div>
          <div className="grid gap-1.5 rounded-lg bg-[var(--color-surface-hover)] p-3 text-xs text-[var(--color-text-secondary)]">
            <p className="font-semibold text-[var(--color-text-primary)]">Pelo navegador: a impressora quem escolhe é o Windows</p>
            <ol className="ml-4 list-decimal space-y-1">
              <li>Windows → Impressoras: desligue "Permitir que o Windows gerencie minha impressora padrão" e marque a <b>Elgin i9 como padrão</b>.</li>
              <li>Preferências da Elgin i9: papel 80 mm, <b>Não economiza papel</b>, corte <b>ao fim de cada página</b>, Meio-tom "Nenhuma" e Brilho para "Escuro".</li>
              <li>Abra o caixa sempre pelo <b>atalho do caixa</b> (imprime sem janela) e entre no CRM nele.</li>
            </ol>
          </div>
        </div>
      )}
    </section>
  );
}
