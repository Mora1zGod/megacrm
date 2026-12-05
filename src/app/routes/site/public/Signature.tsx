// Quadro de assinatura eletrônica (nome em letra cursiva + dados do aceite). Usado na Atualização do plano (portal) e no
// "Confira e pague" do site (05/12/2026). Não é assinatura manuscrita: é a representação visual do aceite eletrônico registrado.
import { CalendarDays, CircleCheck, Monitor } from 'lucide-react';

export function Signature({ name, signed, when, ip, code, foot }: { name: string; signed: boolean; when: string | null; ip: string | null; code: string | null; foot?: string }) {
  return (
    <div className={`grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-center gap-2.5 rounded-2xl border p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:gap-3 sm:p-3 ${signed ? 'border-[#9fdcb1] bg-[#f5fcf7]' : 'border-[#d3e2f0] bg-white'}`}>
      <div className={`grid min-h-[56px] place-items-center rounded-xl bg-[#f1f5fa] px-2 sm:min-h-[86px] sm:px-3 ${signed ? '' : 'opacity-40'}`}>
        <span className="text-center text-[21px] leading-none text-[#0a2350] sm:text-[30px]" style={{ fontFamily: 'AmaiScript, cursive' }}>{name.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase())}</span>
      </div>
      <div className="grid min-w-0 gap-0.5 border-l border-[#e1eaf5] pl-2.5 text-[12px] text-[#12243d] sm:gap-1 sm:pl-4 sm:text-[13px]">
        <p className="text-[13px] font-bold text-[#0a2350] sm:text-[15px]">Assinatura eletrônica</p>
        {signed ? <span className="inline-flex w-fit items-center gap-1 rounded-full bg-[#e3f7e9] px-2 py-0.5 text-[12px] font-bold text-[#1e7a35]"><CircleCheck className="h-4 w-4" />Assinado</span>
          : <span className="inline-flex w-fit items-center gap-1 rounded-full bg-[#eef2f7] px-2 py-0.5 text-[12px] font-semibold text-[#5b6478]">Aguardando o aceite</span>}
        <p className="font-bold uppercase">{name}</p>
        {when && <p className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{when}</p>}
        <p className={`flex items-start gap-1 text-[10.5px] leading-tight text-[#5b6478] sm:text-[12px] ${foot ? '' : 'break-all'}`}><Monitor className="h-3.5 w-3.5 shrink-0" />{foot ?? `IP: ${ip ?? '—'} · Código: ${code ?? 'gerado ao confirmar'}`}</p>
      </div>
    </div>
  );
}
