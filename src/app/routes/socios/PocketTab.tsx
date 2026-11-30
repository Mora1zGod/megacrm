// Aba "Pocket" do sócio (30/11/2026): enquanto o Pocket é o sistema oficial, a equipe confere a ficha aqui e lança lá.
// Cada valor tem data-pocket="<campo>" (mesmos nomes da Central de Recadastramento: titular_nome, titular_cpf, titular_nascimento,
// titular_email, titular_whatsapp, plano, dep_*) + os campos a mais do cadastro do Pocket. Dependentes em blocos data-pocket-dependente="<n>".
// O botão "Marcar como lançado" tem data-pocket-action="marcar-lancado" e grava quem/quando (soc_member_pocket_launched, com histórico).
import { useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Eye, Loader2, Undo2, UploadCloud } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { CopyField } from '@/app/routes/recadastro/recadShared';
import { Card, Notice } from './formParts';
import { REL, brl, dbError, fmtCpf, fmtDate, fmtDateTime, hideCpf, type Member } from './sociosShared';
import type { Ctx } from './MemberTabs';

const FREQ: Record<string, string> = { mensal: 'Mensal', anual: 'Anual', vitalicia: 'Vitalícia' };
const phone = (p: string | null) => (p ? p.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '');

export function PocketTab({ ctx, onChanged }: { ctx: Ctx; onChanged: (m: Partial<Member>) => void }) {
  const { member: m, plan, deps, canManage, canCpf, nameOf } = ctx;
  const [cpf, setCpf] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = deps.filter((d) => d.status === 'ativo');

  async function revealCpf() {
    const { data, error } = await getSupabase().rpc('soc_member_cpf', { p_member: m.id });
    if (error) { toast.error('Não foi possível mostrar o CPF', { description: dbError(error.message) }); return; }
    setCpf(String(data ?? ''));
  }
  async function mark(undo: boolean) {
    setBusy(true);
    const { data, error } = await getSupabase().rpc('soc_member_pocket_launched', { p_member: m.id, p_undo: undo });
    setBusy(false);
    if (error) { toast.error('Não foi possível registrar', { description: dbError(error.message) }); return; }
    toast.success(undo ? 'Marcação desfeita' : 'Marcado como lançado no Pocket');
    onChanged({ pocket_launched_at: (data as { pocket_launched_at: string | null })?.pocket_launched_at ?? null });
    ctx.reload();
  }

  const done = !!m.pocket_launched_at;
  return (
    <div className="flex flex-col gap-4" data-pocket-socio={m.titulo ?? ''} data-pocket-status={done ? 'lancado' : 'pendente'}>
      <Card title="Lançar no Pocket" icon={<UploadCloud className="h-4 w-4" />}
        actions={canManage && (done
          ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void mark(true)}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />} Desfazer</Button>
          : <Button size="sm" disabled={busy} data-pocket-action="marcar-lancado" onClick={() => void mark(false)}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Marcar como lançado</Button>)}>
        {done
          ? <Notice tone="ok">Lançado no Pocket em {fmtDateTime(m.pocket_launched_at!)}{m.pocket_launched_by ? ` por ${nameOf(m.pocket_launched_by)}` : ''}.</Notice>
          : <Notice tone="warn">Ainda não lançado no Pocket. Confira os dados abaixo, lance no Pocket (copiando ou pela extensão) e marque aqui.</Notice>}
        {!m.titulo && <p className="mt-2 text-xs text-[var(--color-text-muted)]">Sem nº de passaporte: no Pocket ele é o “Título”.</p>}
      </Card>

      <Card title="Titular" icon={<Eye className="h-4 w-4" />}
        actions={canCpf && !cpf ? <Button size="sm" variant="outline" onClick={() => void revealCpf()}><Eye className="h-3.5 w-3.5" /> Mostrar CPF</Button> : undefined}>
        <div className="grid gap-2.5 @container @min-[520px]:grid-cols-2">
          <CopyField label="Nº do passaporte (Título)" value={m.titulo ?? ''} field="titulo" />
          <CopyField label="Nome completo" value={m.holder_name} field="titular_nome" />
          <CopyField label={cpf ? 'CPF' : 'CPF (protegido)'} value={cpf ? fmtCpf(cpf) : ''} field="titular_cpf" />
          <CopyField label="Nascimento" value={m.holder_birth ? fmtDate(m.holder_birth) : ''} field="titular_nascimento" />
          <CopyField label="RG" value={[m.holder_rg, m.holder_rg_issuer].filter(Boolean).join(' ')} field="titular_rg" />
          <CopyField label="E-mail" value={m.holder_email ?? ''} field="titular_email" />
          <CopyField label="WhatsApp" value={phone(m.holder_phone)} field="titular_whatsapp" />
          <CopyField label="Telefone" value={phone(m.holder_phone2)} field="titular_telefone" />
          <CopyField label="CEP" value={m.address_cep ? m.address_cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') : ''} field="titular_cep" />
          <CopyField label="Endereço" value={m.address_street ?? ''} field="titular_endereco" />
          <CopyField label="Número" value={m.address_number ?? ''} field="titular_numero" />
          <CopyField label="Bairro" value={m.address_district ?? ''} field="titular_bairro" />
          <CopyField label="Complemento" value={m.address ?? ''} field="titular_complemento" />
          <CopyField label="Cidade" value={m.address_city ?? ''} field="titular_cidade" />
          <CopyField label="UF" value={m.address_uf ?? ''} field="titular_uf" />
        </div>
        {!canCpf && <p className="mt-2 text-xs text-[var(--color-text-muted)]">O CPF completo só aparece para quem tem a permissão “Ver CPF completo” (fica no histórico).</p>}
      </Card>

      <Card title="Plano e pagamento" icon={<UploadCloud className="h-4 w-4" />}>
        <div className="grid gap-2.5 @container @min-[520px]:grid-cols-2">
          <CopyField label="Plano" value={plan?.name ?? ''} field="plano" />
          <CopyField label="Pessoas no contrato" value={m.people_count != null ? String(m.people_count) : ''} field="pessoas" />
          <CopyField label="Data início do plano" value={m.start_date ? fmtDate(m.start_date) : ''} field="data_inicio" />
          <CopyField label="Data renovação" value={m.renewal_date ? fmtDate(m.renewal_date) : ''} field="data_renovacao" />
          <CopyField label="Dia de pagamento" value={m.payment_day != null ? String(m.payment_day) : ''} field="dia_pagamento" />
          <CopyField label="Frequência" value={m.maintenance_frequency ? FREQ[m.maintenance_frequency] : ''} field="frequencia" />
          <CopyField label="R$ manutenção (titular + dependentes)" value={m.maintenance_cents != null ? brl(m.maintenance_cents) : ''} field="manutencao" />
          <CopyField label="Nº do processo" value={m.process_number ?? ''} field="nr_processo" />
          <CopyField label="Forma de pagamento" value={m.payment_method_note ?? ''} field="forma_pagamento" wide />
        </div>
      </Card>

      <Card title={`Dependentes (${active.length})`} icon={<UploadCloud className="h-4 w-4" />}>
        {active.length === 0 ? <p className="text-sm text-[var(--color-text-muted)]">Nenhum dependente ativo.</p> : (
          <div className="flex flex-col gap-2.5">
            {active.map((d, i) => (
              <div key={d.id} data-pocket-dependente={i + 1} className="grid gap-2.5 rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-2.5 @container @min-[520px]:grid-cols-2">
                <CopyField label={`${i + 1}. Nome`} value={d.name} field="dep_nome" />
                <CopyField label="Parentesco" value={REL[d.relationship] ?? d.relationship} field="dep_parentesco" />
                <CopyField label="Nascimento" value={d.birth_date ? fmtDate(d.birth_date) : ''} field="dep_nascimento" />
                <CopyField label="CPF" value={d.cpf ? (canCpf ? fmtCpf(d.cpf) : hideCpf(d.cpf)) : ''} field="dep_cpf" />
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
