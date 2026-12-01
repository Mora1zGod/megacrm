// Pocket (amaipark.sistemapocket.com.br): com o "Novo cadastro" de Associados aberto, o botão "Preencher com o sócio do CRM"
// preenche os campos com o que foi copiado no CRM (até 30 min). NUNCA clica em Salvar: a equipe confere e salva.
(() => {
  const KEY = 'amai_socio_pocket';
  const BTN_ID = 'amai-preencher-pocket';
  const MAX_AGE = 30 * 60 * 1000;
  // campo do CRM (data-pocket) → campo do Pocket (name)
  const MAP = {
    titular_nome: 'NOME_ASSOCIADO', titular_cpf: 'CPF', titular_nascimento: 'DATA_NASCIMENTO', titular_rg: 'RG',
    titular_endereco: 'ENDERECO', titular_numero: 'NUMERO', titular_bairro: 'BAIRRO', titular_complemento: 'COMPLEMENTO',
    titular_cidade: 'CIDADE', titular_uf: 'UF', titular_cep: 'CEP', titular_telefone: 'TELEFONE', titular_whatsapp: 'WHATSAPP',
    titular_email: 'EMAIL', data_inicio: 'DATA_INICIO_PLANO', dia_pagamento: 'DIA_PAGAMENTO', data_renovacao: 'DATA_RENOVACAO',
    nr_processo: 'NR_PROCESSO', manutencao: 'VALOR_MANUTENCAO', forma_pagamento: 'OBS_PLANO', frequencia: 'FREQUENCIA',
  };
  const visible = (el) => !!el && el.offsetParent !== null;
  const field = (name) => [...document.querySelectorAll(`[name="${name}"]`)].find((e) => e.type !== 'hidden' && visible(e));

  function setValue(el, v) {
    if (el.tagName === 'SELECT') {
      const opt = [...el.options].find((o) => o.text.trim().toLowerCase() === v.toLowerCase() || o.value.toLowerCase() === v.toLowerCase());
      if (!opt) return false;
      el.value = opt.value;
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    }
    for (const ev of ['input', 'keyup', 'change', 'blur']) el.dispatchEvent(new Event(ev, { bubbles: true }));
    el.style.outline = '2px solid #27B24A'; el.style.outlineOffset = '1px';
    return true;
  }

  function toast(msg, ok = true, ms = 7000) {
    const t = document.createElement('div');
    t.textContent = msg; t.style.whiteSpace = 'pre-line';
    Object.assign(t.style, { position: 'fixed', right: '20px', bottom: '84px', zIndex: 2147483647, maxWidth: '420px', padding: '12px 14px',
      borderRadius: '10px', font: '600 13px system-ui, sans-serif', color: '#fff', background: ok ? '#0B7A3E' : '#C62828', boxShadow: '0 6px 20px rgba(0,0,0,.25)' });
    document.body.appendChild(t); setTimeout(() => t.remove(), ms);
  }

  function fill() {
    chrome.storage.local.get(KEY, (o) => {
      const data = o[KEY];
      if (!data || Date.now() - data.at > MAX_AGE) { toast('Nada copiado do CRM (ou passou de 30 min). No CRM, abra o sócio → aba Pocket → "Copiar para o Pocket".', false); return; }
      if (!field('NOME_ASSOCIADO')) { toast('Abra o "Novo cadastro" (ou Editar) de Associados primeiro.', false); return; }
      const nome = field('NOME_ASSOCIADO').value.trim();
      if (nome && nome.toUpperCase() !== (data.f.titular_nome || '').toUpperCase() && !confirmBox(nome)) return;
      let ok = 0; const skipped = [];
      for (const [crm, pk] of Object.entries(MAP)) {
        let v = (data.f[crm] || '').trim();
        if (!v) continue;
        if (crm === 'manutencao') v = v.replace(/[^\d,.]/g, '');
        const el = field(pk);
        if (!el) { skipped.push(pk); continue; }
        if (setValue(el, v)) ok++; else skipped.push(pk);
      }
      chrome.storage.local.remove(KEY);
      const deps = (data.deps || []).map((d, i) => `${i + 1}. ${d.dep_nome || ''} (${d.dep_parentesco || ''}${d.dep_nascimento ? ', ' + d.dep_nascimento : ''})`).join('\n');
      toast(`${ok} campo(s) preenchido(s) — em verde.\nFalta você: escolher o PLANO (${data.f.plano || 'ver no CRM'}), conferir e SALVAR.`
        + (deps ? `\nDependentes para lançar na aba "1. Dependentes":\n${deps}` : '')
        + (skipped.length ? `\nNão achei: ${skipped.join(', ')}` : '')
        + '\nDepois de salvar, marque "lançado no Pocket" no CRM e anote lá o Título que o Pocket gerou.', true, 20000);
    });
  }
  // o Pocket tem outro nome no campo: pergunta na própria página (sem alert, que trava a extensão)
  function confirmBox(nome) {
    toast(`O cadastro aberto já tem o nome "${nome}". Para não misturar, abra um "Novo" vazio e clique de novo.`, false, 9000);
    return false;
  }

  function ensureButton() {
    const open = !!field('NOME_ASSOCIADO');
    let btn = document.getElementById(BTN_ID);
    if (!open) { btn?.remove(); return; }
    if (btn) return;
    btn = document.createElement('button');
    btn.id = BTN_ID; btn.type = 'button'; btn.textContent = 'Preencher com o sócio do CRM';
    Object.assign(btn.style, { position: 'fixed', right: '20px', bottom: '24px', zIndex: 2147483647, padding: '12px 18px', border: '0', borderRadius: '999px',
      font: '700 14px system-ui, sans-serif', color: '#0B1F4B', background: '#FFC700', cursor: 'pointer', boxShadow: '0 6px 20px rgba(0,0,0,.25)' });
    btn.onclick = fill;
    document.body.appendChild(btn);
  }
  new MutationObserver(ensureButton).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  setInterval(ensureButton, 1500);
  ensureButton();
})();
