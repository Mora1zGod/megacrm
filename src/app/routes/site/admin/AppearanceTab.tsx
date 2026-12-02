// Aparência e mídia: biblioteca de fotos/vídeos (enviar, título, texto alternativo, enquadramento, remover), logo e favicon do site.
// As cores e o layout seguem o modelo aprovado (amaipark.com/amai-prime) e não se editam aqui.
import { useState } from 'react';
import { toast } from 'sonner';
import { Copy, ImageIcon, Loader2, Palette, Trash2, Video } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { SaveBar } from '../../socios/formParts';
import { boxCls } from '../../socios/sociosShared';
import type { Cms, MediaRow } from './cms';
import { ImageField, Thumb, UploadButton, useMedia } from './media';
import { btn, F, fieldCls, Modal, Panel } from './ui';

const PALETTE: Array<[string, string]> = [['Azul', '#1b5fc8'], ['Azul-escuro', '#10366f'], ['Azul-noite', '#0a2350'], ['Amarelo', '#f6c60e'], ['Laranja', '#f07c1e'], ['Verde', '#43a83c'], ['Céu', '#63c3e6'], ['Coral', '#ef5b35'], ['Petróleo', '#0a4d59'], ['Água', '#d8eef1']];

export function AppearanceTab({ cms, canManage }: { cms: Cms; canManage: boolean }) {
  const d = cms.draft!;
  const ro = !canManage;
  const { rows, load } = useMedia();
  const [edit, setEdit] = useState<MediaRow | null>(null);
  const [kind, setKind] = useState<'all' | 'image' | 'video'>('all');
  const [saving, setSaving] = useState(false);
  const list = (rows ?? []).filter((m) => kind === 'all' || m.kind === kind);
  const save = async () => {
    setSaving(true);
    try { await cms.saveDraft(); toast.success('Rascunho salvo. Publique para valer no site.'); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr_1.2fr]">
        <Panel title="Logo do site" subtitle="Topo e rodapé. PNG com fundo transparente fica melhor.">
          <ImageField label="Logo" url={d.appearance.logo} disabled={ro} fallback="/site/logo.png" aspect="aspect-[3/2]" onChange={(u) => cms.setDraft({ ...d, appearance: { ...d.appearance, logo: u } })} />
        </Panel>
        <Panel title="Ícone da aba (favicon)" subtitle="Imagem quadrada, de preferência PNG.">
          <ImageField label="Favicon" url={d.appearance.favicon} disabled={ro} aspect="aspect-square max-w-[160px]" onChange={(u) => cms.setDraft({ ...d, appearance: { ...d.appearance, favicon: u } })} />
        </Panel>
        <Panel icon={<Palette className="h-5 w-5" />} title="Cores do site" subtitle="Do modelo aprovado (amaipark.com). Fixas para não descaracterizar o layout.">
          <div className="grid grid-cols-5 gap-2">
            {PALETTE.map(([n, c]) => (
              <div key={c} className="text-center"><span className="mx-auto block h-9 w-9 rounded-full border border-[var(--color-border-card)]" style={{ background: c }} /><span className="mt-1 block text-[10px] text-[var(--color-text-secondary)]">{n}</span></div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel icon={<ImageIcon className="h-5 w-5" />} title="Biblioteca de mídia" subtitle="Fotos e vídeos usados nas páginas. Escolha-os nos editores de cada página."
        actions={canManage && <UploadButton onDone={() => void load()} />}>
        <div className="mb-3 flex gap-1.5">
          {(['all', 'image', 'video'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`${btn} h-8 ${kind === k ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : ''}`}>{k === 'all' ? 'Tudo' : k === 'image' ? 'Fotos' : 'Vídeos'}</button>
          ))}
          <span className="ml-auto self-center text-xs text-[var(--color-text-muted)]">{rows ? `${list.length} arquivo(s)` : ''}</span>
        </div>
        {!rows ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : !list.length ? (
          <p className="rounded-[var(--radius-control)] border border-dashed border-[var(--color-border-card)] py-10 text-center text-sm text-[var(--color-text-secondary)]">Nenhum arquivo. {canManage ? 'Use “Enviar arquivo”.' : ''}</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-6">
            {list.map((m) => (
              <button key={m.id} type="button" onClick={() => setEdit(m)} className={`${boxCls} overflow-hidden text-left hover:border-[var(--accent-primary)]`}>
                <div className="relative aspect-[4/3] bg-[var(--color-surface-hover)]"><Thumb m={m} />{m.kind === 'video' && <Video className="absolute left-2 top-2 h-4 w-4 text-white drop-shadow" />}</div>
                <div className="px-2 py-1.5">
                  <p className="truncate text-xs font-medium text-[var(--color-text-primary)]">{m.title || 'Sem título'}</p>
                  <p className="truncate text-[11px] text-[var(--color-text-muted)]">{m.width && m.height ? `${m.width}×${m.height} · ` : ''}{Math.round(m.size_bytes / 1024)} KB{m.alt ? '' : ' · sem texto alt.'}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </Panel>

      {edit && <MediaEdit m={edit} ro={ro} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); }} />}
      {canManage && <SaveBar dirty={cms.dirty} saving={saving} onSave={() => void save()} onDiscard={() => cms.setDraft(cms.savedDraft)} label="Salvar rascunho" />}
    </div>
  );
}

function MediaEdit({ m, ro, onClose, onSaved }: { m: MediaRow; ro: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ title: m.title ?? '', alt: m.alt ?? '', focus: m.focus });
  const [busy, setBusy] = useState(false);
  const upd = async (patch: Record<string, unknown>, msg: string) => {
    setBusy(true);
    const { error } = await getSupabase().from('site_media').update(patch).eq('id', m.id);
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success(msg); onSaved();
  };
  const [fx, fy] = f.focus.split(' ').map((x) => parseInt(x, 10));
  return (
    <Modal title={m.title || 'Arquivo'} onClose={onClose}>
      <div className="relative aspect-[16/9] overflow-hidden rounded-[var(--radius-control)] bg-[var(--color-surface-hover)]"
        onClick={(e) => { if (ro || m.kind !== 'image') return; const r = e.currentTarget.getBoundingClientRect(); setF({ ...f, focus: `${Math.round(((e.clientX - r.left) / r.width) * 100)}% ${Math.round(((e.clientY - r.top) / r.height) * 100)}%` }); }}>
        <Thumb m={{ ...m, focus: f.focus }} />
        {m.kind === 'image' && <span className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow" style={{ left: `${fx}%`, top: `${fy}%` }} />}
      </div>
      {m.kind === 'image' && !ro && <p className="mt-1 text-[11px] text-[var(--color-text-muted)]">Clique na foto para marcar o ponto que deve ficar sempre visível quando a foto for cortada.</p>}
      <div className="mt-3 grid gap-3">
        <F label="Título (só para achar na biblioteca)"><input className={fieldCls} disabled={ro} maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></F>
        <F label="Texto alternativo" help="Descreve a imagem para quem usa leitor de tela."><input className={fieldCls} disabled={ro} maxLength={200} value={f.alt} onChange={(e) => setF({ ...f, alt: e.target.value })} /></F>
        <F label="Endereço do arquivo"><div className="flex gap-1.5"><input readOnly className={`${fieldCls} font-mono text-xs`} value={m.url} onFocus={(e) => e.currentTarget.select()} /><button type="button" className={btn} onClick={() => { void navigator.clipboard.writeText(m.url); toast.success('Copiado.'); }}><Copy className="h-4 w-4" /></button></div></F>
      </div>
      {!ro && (
        <div className="mt-5 flex flex-wrap justify-between gap-2">
          <button type="button" className={`${btn} text-[var(--color-error)]`} disabled={busy} onClick={() => { if (window.confirm('Tirar este arquivo da biblioteca? Páginas que já usam a foto continuam mostrando até você trocar.')) void upd({ deleted_at: new Date().toISOString() }, 'Arquivo removido da biblioteca.'); }}><Trash2 className="h-4 w-4" /> Remover</button>
          <button type="button" className={btn} disabled={busy} onClick={() => void upd({ title: f.title.trim() || null, alt: f.alt.trim() || null, focus: f.focus }, 'Arquivo atualizado.')}>Salvar</button>
        </div>
      )}
    </Modal>
  );
}
