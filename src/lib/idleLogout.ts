// Desconecta a conta depois de 8 h "off" (01/12/2026).
// "Off" = nenhuma aba do CRM aberta e visível nesse período (a aba aberta marca presença a cada minuto e ao voltar a ficar visível).
// Ao abrir o CRM com a última presença há mais de 8 h, a sessão é encerrada antes de mostrar qualquer tela e o login avisa o motivo.
// O servidor (GoTrue, GOTRUE_SESSIONS_INACTIVITY_TIMEOUT=8h) faz o mesmo do lado de lá: sem renovar o token por 8 h, a sessão morre.
export const IDLE_LIMIT_MS = 8 * 60 * 60 * 1000;
const KEY = 'megacrm_last_active';
const REASON_KEY = 'megacrm_logout_reason';

function read(): number | null {
  try { const v = Number(localStorage.getItem(KEY)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}
export function markActive(now = Date.now()) {
  try { localStorage.setItem(KEY, String(now)); } catch { /* navegador sem storage: o servidor ainda corta em 8 h */ }
}
export function clearActive() {
  try { localStorage.removeItem(KEY); } catch { /* idem */ }
}
// true = passou do limite (precisa sair)
export function idleExpired(now = Date.now()): boolean {
  const last = read();
  return last !== null && now - last > IDLE_LIMIT_MS;
}
export function setLogoutReason(r: 'idle') {
  try { sessionStorage.setItem(REASON_KEY, r); } catch { /* sem storage */ }
}
export function takeLogoutReason(): string | null {
  try { const r = sessionStorage.getItem(REASON_KEY); sessionStorage.removeItem(REASON_KEY); return r; } catch { return null; }
}

// marca presença enquanto a aba estiver visível; devolve a função que desliga
export function startPresenceHeartbeat(onExpired: () => void): () => void {
  const tick = () => {
    if (document.visibilityState !== 'visible') return;
    // voltou depois de muito tempo com a aba escondida (ex.: celular no bolso a noite toda) → sai
    if (idleExpired()) { onExpired(); return; }
    markActive();
  };
  tick();
  const id = window.setInterval(tick, 60_000);
  const onVis = () => tick();
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('focus', onVis);
  return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis); };
}
