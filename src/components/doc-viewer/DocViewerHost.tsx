import { useEffect, useState } from 'react';
import { DocViewer, type ViewerFile } from './DocViewer';

// Um visualizador para o CRM todo: qualquer tela chama viewDocs([...]) e ele abre por cima (montado no AppLayout).
const EVT = 'megacrm:view-docs';
type Detail = { files: ViewerFile[]; index: number };

export function viewDocs(files: ViewerFile[], index = 0) {
  window.dispatchEvent(new CustomEvent<Detail>(EVT, { detail: { files, index } }));
}

export function guessMime(path: string): string {
  const ext = path.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'application/pdf';
  if (['jpg', 'jpeg'].includes(ext)) return 'image/jpeg';
  if (['png', 'webp', 'gif', 'heic', 'heif', 'bmp'].includes(ext)) return `image/${ext}`;
  return 'application/octet-stream';
}

export function DocViewerHost() {
  const [st, setSt] = useState<Detail | null>(null);
  useEffect(() => {
    const h = (e: Event) => setSt((e as CustomEvent<Detail>).detail);
    window.addEventListener(EVT, h);
    return () => window.removeEventListener(EVT, h);
  }, []);
  if (!st) return null;
  return <DocViewer files={st.files} index={st.index} onIndex={(i) => setSt((s) => (s ? { ...s, index: i } : s))} onClose={() => setSt(null)} />;
}
