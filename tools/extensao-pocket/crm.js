// CRM (crm.amaipark.com): na aba "Pocket" do sócio aparece o botão "Copiar para o Pocket".
// Lê os campos data-pocket da tela e guarda no navegador (chrome.storage.local) por 30 minutos.
(() => {
  const KEY = 'amai_socio_pocket';
  const BTN_ID = 'amai-copiar-pocket';
  const val = (el) => { const t = (el?.textContent || '').trim(); return t === '—' ? '' : t; };

  function collect(root) {
    const f = {};
    root.querySelectorAll('[data-pocket]').forEach((el) => {
      if (el.closest('[data-pocket-dependente]')) return;
      f[el.getAttribute('data-pocket')] = val(el);
    });
    const deps = [...root.querySelectorAll('[data-pocket-dependente]')].map((b) => {
      const d = {};
      b.querySelectorAll('[data-pocket]').forEach((el) => { d[el.getAttribute('data-pocket')] = val(el); });
      return d;
    });
    return { f, deps };
  }

  function toast(msg, ok = true) {
    const t = document.createElement('div');
    t.textContent = msg;
    Object.assign(t.style, { position: 'fixed', right: '20px', bottom: '84px', zIndex: 2147483647, maxWidth: '360px', padding: '10px 14px',
      borderRadius: '10px', font: '600 13px system-ui, sans-serif', color: '#fff', background: ok ? '#0B7A3E' : '#C62828', boxShadow: '0 6px 20px rgba(0,0,0,.25)' });
    document.body.appendChild(t); setTimeout(() => t.remove(), 4500);
  }

  function ensureButton() {
    const root = document.querySelector('[data-pocket-socio]');
    let btn = document.getElementById(BTN_ID);
    if (!root) { btn?.remove(); return; }
    if (btn) return;
    btn = document.createElement('button');
    btn.id = BTN_ID; btn.type = 'button'; btn.textContent = 'Copiar para o Pocket';
    Object.assign(btn.style, { position: 'fixed', right: '20px', bottom: '24px', zIndex: 2147483647, padding: '12px 18px', border: '0', borderRadius: '999px',
      font: '700 14px system-ui, sans-serif', color: '#fff', background: '#0057D6', cursor: 'pointer', boxShadow: '0 6px 20px rgba(0,0,0,.25)' });
    btn.onclick = () => {
      const r = document.querySelector('[data-pocket-socio]');
      if (!r) return;
      const { f, deps } = collect(r);
      if (!f.titular_nome) { toast('Abra a aba "Pocket" do sócio antes de copiar.', false); return; }
      if (!f.titular_cpf) { toast('Clique em "Mostrar CPF" na aba Pocket antes de copiar (o Pocket precisa do CPF).', false); return; }
      chrome.storage.local.set({ [KEY]: { f, deps, at: Date.now() } }, () => {
        toast(`Copiado: ${f.titular_nome}. Agora abra o Pocket → Associados → Novo e clique em "Preencher com o sócio do CRM".`);
      });
    };
    document.body.appendChild(btn);
  }

  new MutationObserver(ensureButton).observe(document.documentElement, { childList: true, subtree: true });
  ensureButton();
})();
