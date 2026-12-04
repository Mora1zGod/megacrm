// Registro de telas e cliques da equipe (04/12/2026, Central de atividades — migração 20261204140000).
// Guarda SÓ o caminho da tela e o NOME do botão/link/aba/menu clicado — nunca o que foi digitado (campos, senhas) nem o conteúdo de
// tabelas. Junta em lotes (até 40 ou a cada 15 s) e manda pela RPC activity_track (o banco põe a pessoa, a organização e o IP).
// Sem a RPC no banco, para de tentar até recarregar a página.
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { getSupabase } from '@/lib/supabase';

type Item = { k: 'tela' | 'clique'; p: string; l: string; t: string };
let queue: Item[] = [];
let disabled = false;
let timer: number | null = null;

async function flush() {
  if (timer) { window.clearTimeout(timer); timer = null; }
  if (disabled || queue.length === 0) return;
  const batch = queue.slice(0, 40);
  queue = queue.slice(40);
  try {
    const { error } = await getSupabase().rpc('activity_track', { p_items: batch });
    if (error && /activity_track|schema cache|function/i.test(error.message)) { disabled = true; queue = []; }
  } catch { /* sem rede: perde o lote (não é crítico) */ }
  if (queue.length) schedule(2000);
}
function schedule(ms = 15000) {
  if (timer || disabled) return;
  timer = window.setTimeout(() => { timer = null; void flush(); }, ms);
}
function push(it: Omit<Item, 't'>) {
  if (disabled) return;
  queue.push({ ...it, t: new Date().toISOString() });
  if (queue.length > 200) queue = queue.slice(-200);
  if (queue.length >= 40) void flush(); else schedule();
}

// nome legível do que foi clicado: aria-label, title ou o texto curto do botão (nunca valor de campo)
function labelOf(el: Element): string {
  const h = el as HTMLElement;
  const txt = h.getAttribute('aria-label') || h.getAttribute('title') || h.innerText || h.textContent || '';
  return txt.replace(/\s+/g, ' ').trim().slice(0, 80);
}
// nome da tela pelo caminho (o título da aba é quase sempre o mesmo "AMAI Park CRM")
const SCREENS: Record<string, string> = {
  '': 'Visão geral', dashboard: 'Visão geral', inbox: 'Atendimento', contacts: 'Contatos', leads: 'Funil', funil: 'Funil', financeiro: 'Financeiro',
  compras: 'Compras', socios: 'Sócios', planos: 'Planos e passaportes', recadastramentos: 'Recadastramento', pdv: 'PDV / Caixa', parque: 'Parque',
  configuracoes: 'Configurações', quadros: 'Tarefas e quadros', agenda: 'Agenda', email: 'E-mail', ponto: 'Ponto', monitoramento: 'Monitoramento',
  campaigns: 'Disparos', templates: 'Modelos de mensagem', chat: 'Chat interno', arquivos: 'Arquivos', 'ai-agent': 'Agente de IA',
};
function screenName(path: string) {
  const seg = path.split('/').filter(Boolean);
  const base = SCREENS[seg[0] ?? ''] ?? seg[0] ?? 'Início';
  return seg.length > 1 ? `${base} › ${seg.slice(1).join(' › ')}` : base;
}
const CLICKABLE = 'button, a[href], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], summary, label[for]';

export function ActivityTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname.startsWith('/totem')) return;
    const t = window.setTimeout(() => push({ k: 'tela', p: pathname, l: screenName(pathname).slice(0, 80) }), 400);
    return () => window.clearTimeout(t);
  }, [pathname]);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const el = target?.closest?.(CLICKABLE);
      if (!el || el.closest('input, textarea, [contenteditable="true"], [data-no-track]')) return;
      const label = labelOf(el);
      if (!label) return;
      push({ k: 'clique', p: window.location.pathname, l: label });
    };
    const onHide = () => { if (document.visibilityState === 'hidden') void flush(); };
    document.addEventListener('click', onClick, true);
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('visibilitychange', onHide); void flush(); };
  }, []);
  return null;
}
