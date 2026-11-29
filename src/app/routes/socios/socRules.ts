// Regras de cálculo dos Sócios — funções puras (testadas em scratchpad/pw/rules.test.mjs).
// Datas em 'YYYY-MM-DD' (fuso do parque); dinheiro sempre em centavos inteiros.

// Idade completa em anos na data de referência.
export function ageOn(birth: string | null, ref: string): number | null {
  if (!birth) return null;
  const [by, bm, bd] = birth.slice(0, 10).split('-').map(Number);
  const [ry, rm, rd] = ref.slice(0, 10).split('-').map(Number);
  let a = ry - by;
  if (rm < bm || (rm === bm && rd < bd)) a -= 1;
  return a;
}

// Data em que completa N anos.
export function birthdayAt(birth: string, years: number): string {
  const [y, m, d] = birth.slice(0, 10).split('-').map(Number);
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate(); // 29/02 em ano não bissexto → 28/02
  return `${y + years}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// Isento (criança abaixo da idade de isenção do plano). Sem data de nascimento conta como pagante (conservador, igual ao banco).
export function isFreeChild(birth: string | null, freeAge: number | null, ref: string): boolean {
  if (freeAge == null) return false;
  const a = ageOn(birth, ref);
  return a != null && a < freeAge;
}

export interface DepLite { birth_date: string | null; status: 'ativo' | 'retirado'; doc_status?: string }
// Pessoas pagantes contando o titular.
export function payingPeople(deps: DepLite[], freeAge: number | null, ref: string): number {
  return 1 + deps.filter((d) => d.status === 'ativo' && !isFreeChild(d.birth_date, freeAge, ref)).length;
}

// Simulação da manutenção do aditivo: titular + valor por dependente ativo e validado.
// 0 dependentes = titular; ex. minuta Infinity: 7500 + 3990 × 3 = 19470.
export function maintenanceCents(holderCents: number, dependentCents: number, validatedDeps: number): number {
  const n = Math.max(0, Math.floor(validatedDeps));
  return holderCents + dependentCents * n;
}

// Primeiro mês exigível: mês seguinte à abertura real da 1ª fase (sem abertura = ainda não exigível). Sem retroatividade:
// nunca antes do mês do aceite.
export function firstChargeMonth(phase1OpenedOn: string | null, acceptedAt: string | null): string | null {
  if (!phase1OpenedOn) return null;
  const [y, m] = phase1OpenedOn.slice(0, 7).split('-').map(Number);
  let ny = m === 12 ? y + 1 : y;
  let nm = m === 12 ? 1 : m + 1;
  if (acceptedAt) {
    const [ay, am] = acceptedAt.slice(0, 7).split('-').map(Number);
    if (ay > ny || (ay === ny && am > nm)) { ny = ay; nm = am; }
  }
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

export type AddendumApplicability = 'simulacao' | 'aguardando_aceite' | 'aguardando_abertura' | 'aplicavel';
// "Aplicável ao contrato" só com: aditivo publicado + aceite individual registrado + 1ª fase aberta.
export function addendumApplicability(docStatus: string, accepted: boolean, phase1OpenedOn: string | null): AddendumApplicability {
  if (docStatus !== 'publicado_aceite') return 'simulacao';
  if (!accepted) return 'aguardando_aceite';
  if (!phase1OpenedOn) return 'aguardando_abertura';
  return 'aplicavel';
}

export const fmtMonth = (ym: string | null) => (ym ? `${ym.slice(5, 7)}/${ym.slice(0, 4)}` : '—');
