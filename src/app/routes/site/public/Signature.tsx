// Quadro de assinatura eletrônica (nome em letra cursiva + dados do aceite). Usado na Atualização do plano (portal) e no
// "Confira e pague" do site (05/12/2026). Não é assinatura manuscrita: é a representação visual do aceite eletrônico.
// `ready` = declaração marcada, ainda não assinada ("Pronto para assinar"); `signed` = assinatura registrada pelo servidor.
import { CalendarDays, CircleCheck, Lock, Monitor, PenLine } from 'lucide-react';

export function Signature({ name, signed, ready, when, ip, code, foot, compact }: { name: string; signed: boolean; ready?: boolean; when: string | null; ip: string | null; code: string | null; foot?: string; compact?: boolean }) {
  const on = signed || ready;
  const pretty = name.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());
  // compacto (Confira e assine do site, 05/12/2026): uma faixa só — nome em letra cursiva + situação; no computador volta ao quadro completo
  if (compact) {
    return (
      <div className="contents">
        <div className={`rounded-2xl border px-3 py-1.5 sm:hidden ${signed ? 'border-[#9fdcb1] bg-[#f5fcf7]' : on ? 'border-[#b8d3f5] bg-[#f6faff]' : 'border-[#d3e2f0] bg-white'}`}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#1b5fc8]">Assinatura eletrônica</p>
            {signed ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e3f7e9] px-2 py-px text-[11px] font-bold text-[#1e7a35]"><CircleCheck className="h-3.5 w-3.5" />Assinado</span>
              : ready ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e3eefc] px-2 py-px text-[11px] font-bold text-[#1b5fc8]"><PenLine className="h-3.5 w-3.5" />Pronto para assinar</span>
                : <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#eef2f7] px-2 py-px text-[11px] font-semibold text-[#5b6478]"><Lock className="h-3 w-3" />Aguardando assinatura</span>}
          </div>
          <p className={`text-[21px] leading-[1.2] text-[#0a2350] [overflow-wrap:anywhere] ${on ? '' : 'opacity-40'}`} style={{ fontFamily: 'AmaiScript, cursive' }}>{pretty}</p>
          {when && <p className="truncate text-[10.5px] text-[#5b6478]">{when} · IP e código gravados ao pagar</p>}
        </div>
        <div className="max-sm:hidden"><Signature name={name} signed={signed} ready={ready} when={when} ip={ip} code={code} foot={foot} /></div>
      </div>
    );
  }
  return (
    <div className={`grid grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] items-center gap-2 rounded-2xl border p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:gap-3 sm:p-3 ${signed ? 'border-[#9fdcb1] bg-[#f5fcf7]' : on ? 'border-[#b8d3f5] bg-[#f6faff]' : 'border-[#d3e2f0] bg-white'}`}>
      <div className={`grid h-full min-h-[48px] place-items-center rounded-xl bg-[#f1f5fa] px-2 sm:min-h-[86px] sm:px-3 ${on ? '' : 'opacity-40'}`}>
        <span className="text-center text-[19px] leading-none text-[#0a2350] sm:text-[30px]" style={{ fontFamily: 'AmaiScript, cursive' }}>{pretty}</span>
      </div>
      <div className="grid min-w-0 gap-0.5 border-l border-[#e1eaf5] pl-2.5 text-[11.5px] leading-tight text-[#12243d] sm:gap-1 sm:pl-4 sm:text-[13px]">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] font-bold text-[#0a2350] sm:text-[15px]">Assinatura eletrônica
          {signed ? <span className="inline-flex items-center gap-1 rounded-full bg-[#e3f7e9] px-1.5 py-px text-[11px] font-bold text-[#1e7a35] sm:text-[12px]"><CircleCheck className="h-3.5 w-3.5" />Assinado</span>
            : ready ? <span className="inline-flex items-center gap-1 rounded-full bg-[#e3eefc] px-1.5 py-px text-[11px] font-bold text-[#1b5fc8] sm:text-[12px]"><PenLine className="h-3.5 w-3.5" />Pronto para assinar</span>
              : <span className="inline-flex items-center rounded-full bg-[#eef2f7] px-1.5 py-px text-[11px] font-semibold text-[#5b6478] sm:text-[12px]">Aguardando o aceite</span>}</p>
        <p className="truncate font-bold uppercase">{name}</p>
        {when && <p className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{when}</p>}
        <p className="flex min-w-0 items-center gap-1 text-[10.5px] text-[#5b6478] sm:text-[12px]"><Monitor className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{foot ?? `IP: ${ip ?? '—'} · Código: ${code ?? 'gerado ao assinar'}`}</span></p>
      </div>
    </div>
  );
}
