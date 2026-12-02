// Biblioteca de mídia do site (bucket PÚBLICO whatsapp-hub-site/<org>/midia/…, registro em site_media).
// Fotos são reduzidas no navegador (lado maior ≤ 2000 px; PNG continua PNG para manter transparência do logo). Vídeo: MP4/WebM até 25 MB.
// Nada é apagado do Storage: "Remover" só tira da biblioteca (deleted_at).
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, ImagePlus, Loader2, Trash2, Upload, Video } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { currentOrgId } from '../../socios/sociosShared';
import type { MediaRow } from './cms';
import { btn, fieldCls, Modal } from './ui';

const BUCKET = 'whatsapp-hub-site';
export const MEDIA_COLS = 'id, path, url, kind, mime, size_bytes, width, height, title, alt, focus, created_at, deleted_at';

export function useMedia() {
  const [rows, setRows] = useState<MediaRow[] | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await getSupabase().from('site_media').select(MEDIA_COLS).is('deleted_at', null).order('created_at', { ascending: false }).limit(500);
    if (error) { toast.error(`Não foi possível carregar a mídia: ${error.message}`); setRows([]); return; }
    setRows((data ?? []) as MediaRow[]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { rows, load };
}

async function sniff(file: File): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const hex = Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (hex.startsWith('89504e47')) return 'image/png';
  if (hex.startsWith('52494646') && hex.slice(16, 24) === '57454250') return 'image/webp';
  if (hex.slice(8, 16) === '66747970') return 'video/mp4';
  if (hex.startsWith('1a45dfa3')) return 'video/webm';
  return null;
}

export async function uploadMedia(file: File, title?: string): Promise<MediaRow> {
  const org = await currentOrgId();
  if (!org) throw new Error('Sessão expirada. Entre de novo.');
  const kind = await sniff(file);
  if (!kind) throw new Error('Formato não aceito. Use JPG, PNG, WebP, MP4 ou WebM.');
  let blob: Blob = file; let mime = kind; let width: number | null = null; let height: number | null = null;
  if (kind.startsWith('image/')) {
    if (file.size > 15 * 1024 * 1024) throw new Error('Imagem grande demais (máx. 15 MB antes de reduzir).');
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    mime = kind === 'image/png' ? 'image/png' : 'image/jpeg';
    blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Não foi possível ler a imagem.'))), mime, 0.86));
    width = c.width; height = c.height;
    if (blob.size > 5 * 1024 * 1024) throw new Error('A imagem ficou maior que 5 MB. Use uma foto menor.');
  } else if (file.size > 25 * 1024 * 1024) throw new Error('Vídeo grande demais (máx. 25 MB).');
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'video/mp4': 'mp4', 'video/webm': 'webm' }[mime] ?? 'bin';
  const path = `${org}/midia/${crypto.randomUUID()}.${ext}`;
  const sb = getSupabase();
  const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: false });
  if (up.error) throw new Error(up.error.message);
  const url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const row = { org_id: org, path, url, kind: mime.startsWith('video') ? 'video' : 'image', mime, size_bytes: blob.size, width, height, title: (title ?? file.name).slice(0, 120), alt: null };
  const { data, error } = await sb.from('site_media').insert(row).select('id, path, url, kind, mime, size_bytes, width, height, title, alt, focus, created_at, deleted_at').single();
  if (error) throw new Error(error.message);
  return data as MediaRow;
}

export function UploadButton({ onDone, disabled, accept = 'image/jpeg,image/png,image/webp,video/mp4,video/webm', label = 'Enviar arquivo' }: { onDone: (m: MediaRow) => void; disabled?: boolean; accept?: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <label className={`${btn} cursor-pointer ${disabled ? 'pointer-events-none opacity-50' : ''}`}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{label}
      <input type="file" accept={accept} className="sr-only" disabled={disabled || busy} onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
        setBusy(true);
        try { const m = await uploadMedia(f); toast.success('Arquivo enviado para a biblioteca.'); onDone(m); }
        catch (err) { toast.error(err instanceof Error ? err.message : 'Falha ao enviar.'); } finally { setBusy(false); }
      }} />
    </label>
  );
}

export function Thumb({ m, className = '' }: { m: Pick<MediaRow, 'url' | 'kind' | 'focus'> & { alt?: string | null }; className?: string }) {
  return m.kind === 'video'
    ? <video src={m.url} className={`h-full w-full object-cover ${className}`} muted playsInline preload="metadata" />
    : <img src={m.url} alt={m.alt ?? ''} className={`h-full w-full object-cover ${className}`} style={{ objectPosition: m.focus }} loading="lazy" />;
}

// Escolher da biblioteca (ou enviar na hora). onPick devolve a URL pública e o texto alternativo.
export function MediaPicker({ onPick, onClose, only = 'image' }: { onPick: (m: MediaRow) => void; onClose: () => void; only?: 'image' | 'video' | 'all' }) {
  const { rows, load } = useMedia();
  const list = (rows ?? []).filter((m) => only === 'all' || m.kind === only);
  return (
    <Modal title="Escolher da biblioteca" onClose={onClose} wide>
      <div className="mb-3 flex items-center gap-2">
        <UploadButton onDone={(m) => { void load(); if (only === 'all' || m.kind === only) onPick(m); }} accept={only === 'video' ? 'video/mp4,video/webm' : only === 'image' ? 'image/jpeg,image/png,image/webp' : undefined} />
        <span className="text-xs text-[var(--color-text-muted)]">JPG, PNG ou WebP (reduzidas para até 2000 px){only !== 'image' ? '; vídeo MP4/WebM até 25 MB' : ''}.</span>
      </div>
      {!rows ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : !list.length ? <p className="py-10 text-center text-sm text-[var(--color-text-secondary)]">A biblioteca está vazia. Envie o primeiro arquivo.</p> : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {list.map((m) => (
            <button key={m.id} type="button" onClick={() => onPick(m)} className="group overflow-hidden rounded-[var(--radius-control)] border border-[var(--color-border-card)] text-left hover:border-[var(--accent-primary)]">
              <div className="aspect-[4/3] bg-[var(--color-surface-hover)]"><Thumb m={m} /></div>
              <p className="truncate px-2 py-1.5 text-xs text-[var(--color-text-secondary)]">{m.kind === 'video' && <Video className="mr-1 inline h-3 w-3" />}{m.title || 'Sem título'}</p>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

// Campo de imagem usado nos editores: miniatura + Escolher + Tirar + texto alternativo.
export function ImageField({ label, url, alt, onChange, disabled, fallback, aspect = 'aspect-[16/9]' }: {
  label: string; url: string; alt?: string; onChange: (url: string, alt: string) => void; disabled?: boolean; fallback?: string; aspect?: string;
}) {
  const [open, setOpen] = useState(false);
  const shown = url || fallback || '';
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-medium text-[var(--color-text-secondary)]">{label}</span>
      <div className={`relative ${aspect} w-full overflow-hidden rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface-hover)]`}>
        {shown ? <img src={shown} alt={alt ?? ''} className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center text-xs text-[var(--color-text-muted)]">Sem imagem</span>}
        {!url && fallback && <span className="absolute left-2 top-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white">Padrão</span>}
      </div>
      {!disabled && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={btn} onClick={() => setOpen(true)}><ImagePlus className="h-4 w-4" /> Escolher</button>
          {url && <button type="button" className={`${btn} text-[var(--color-error)]`} onClick={() => onChange('', '')}><Trash2 className="h-4 w-4" /> Tirar</button>}
        </div>
      )}
      {url && <input className={fieldCls} disabled={disabled} maxLength={200} placeholder="Texto alternativo (acessibilidade)" value={alt ?? ''} onChange={(e) => onChange(url, e.target.value)} />}
      {open && <MediaPicker onClose={() => setOpen(false)} onPick={(m) => { onChange(m.url, m.alt ?? m.title ?? ''); setOpen(false); }} />}
    </div>
  );
}

export function Saved() { return <Check className="h-4 w-4 text-[#16a34a]" />; }
