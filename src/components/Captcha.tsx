// Captcha (Cloudflare Turnstile) das páginas públicas: site de vendas, Portal do Associado e recadastramento — 03/12/2026.
// Quase sempre invisível (appearance 'interaction-only': só aparece um quadrinho quando a Cloudflare desconfia).
// Sem chave cadastrada (siteKey null) não carrega nada e get() devolve '' — o servidor também deixa passar.
// Cada token vale UMA vez: use get() logo antes de enviar e reset() depois de cada envio.
import { useCallback, useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id?: string) => void;
    };
  }
}

const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SRC; s.async = true; s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => { loading = null; reject(new Error('captcha')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

export function useCaptcha(siteKey: string | null | undefined) {
  const box = useRef<HTMLDivElement | null>(null);
  const widget = useRef<string | null>(null);
  const tokenRef = useRef('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!siteKey) return;
    let alive = true;
    loadScript().then(() => {
      if (!alive || !box.current || !window.turnstile || widget.current) return;
      widget.current = window.turnstile.render(box.current, {
        sitekey: siteKey,
        appearance: 'interaction-only',
        language: 'pt-br',
        callback: (t: string) => { tokenRef.current = t; setFailed(false); },
        'expired-callback': () => { tokenRef.current = ''; window.turnstile?.reset(widget.current ?? undefined); },
        'error-callback': () => { tokenRef.current = ''; setFailed(true); },
      });
    }).catch(() => setFailed(true));
    return () => {
      alive = false;
      if (widget.current && window.turnstile) { try { window.turnstile.remove(widget.current); } catch { /* já saiu */ } }
      widget.current = null; tokenRef.current = '';
    };
  }, [siteKey]);

  // espera o token (até 15 s). Sem captcha configurado devolve '' na hora.
  const get = useCallback(async (): Promise<string> => {
    if (!siteKey) return '';
    for (let i = 0; i < 60 && !tokenRef.current; i++) await new Promise((r) => setTimeout(r, 250));
    return tokenRef.current;
  }, [siteKey]);

  // token gasto: pede outro para o próximo envio
  const reset = useCallback(() => {
    tokenRef.current = '';
    if (widget.current && window.turnstile) { try { window.turnstile.reset(widget.current); } catch { /* ignora */ } }
  }, []);

  const node = siteKey ? (
    <div className="flex flex-col items-center">
      <div ref={box} />
      {failed && <p className="mt-1 text-center text-[11px] text-[#b42318]">Não conseguimos carregar a verificação de segurança. Atualize a página.</p>}
    </div>
  ) : null;

  return { node, get, reset, enabled: Boolean(siteKey) };
}
