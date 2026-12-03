// Barrinha para alargar/estreitar colunas (03/12/2026, pedido do Gabriel) — para tabelas feitas à mão (Sócios, Planos).
// Cada <th data-col="chave"> ganha uma alça na borda direita; arrastar muda a largura (px), duplo clique volta ao padrão.
// Larguras ficam no navegador por tabela (`megacrm_cols:<chave>`). As listas com DataGrid já têm isso.
import { useEffect, type RefObject } from 'react';

const MIN = 44;
const read = (key: string): Record<string, number> => {
  try { return JSON.parse(localStorage.getItem(`megacrm_cols:${key}`) ?? '{}') as Record<string, number>; } catch { return {}; }
};
const write = (key: string, v: Record<string, number>) => { try { localStorage.setItem(`megacrm_cols:${key}`, JSON.stringify(v)); } catch { /* sem armazenamento */ } };

export function useResizableColumns(tableRef: RefObject<HTMLTableElement | null>, key: string) {
  useEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const widths = read(key);
    table.querySelectorAll<HTMLTableCellElement>('th[data-col]').forEach((th) => {
      const col = th.dataset.col!;
      if (widths[col]) th.style.width = `${widths[col]}px`;
      if (getComputedStyle(th).position === 'static') th.style.position = 'relative';
      if (th.querySelector(':scope > .col-resizer')) return;
      const h = document.createElement('span');
      h.className = 'col-resizer';
      h.setAttribute('aria-hidden', 'true');
      h.title = 'Arraste para alargar ou estreitar (duplo clique volta ao padrão)';
      Object.assign(h.style, { position: 'absolute', top: '4px', bottom: '4px', right: '-3px', width: '7px', cursor: 'col-resize', zIndex: '2',
        borderRight: '2px solid transparent', touchAction: 'none' } as Partial<CSSStyleDeclaration>);
      h.addEventListener('mouseenter', () => { h.style.borderRightColor = 'var(--accent-primary)'; });
      h.addEventListener('mouseleave', () => { h.style.borderRightColor = 'transparent'; });
      h.addEventListener('click', (e) => e.stopPropagation());
      h.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const all = read(key); delete all[col]; write(key, all); th.style.width = '';
      });
      h.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        const startX = e.clientX, startW = th.getBoundingClientRect().width;
        h.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => { th.style.width = `${Math.max(MIN, Math.round(startW + ev.clientX - startX))}px`; };
        const up = () => {
          h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up);
          const all = read(key); all[col] = Math.round(th.getBoundingClientRect().width); write(key, all);
        };
        h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
      });
      th.appendChild(h);
    });
  });
}
