// Carregando das páginas públicas (site, portal, recadastramento): logo do AMAI + barrinha, fundo claro.
// O MESMO desenho em todas as etapas (arquivo da página chegando, dados do site chegando) — sem piscar tela escura, branca
// ou outro carregador no meio (03/12/2026).
export function PublicLoading() {
  return (
    <div aria-busy="true" aria-label="Carregando" className="grid min-h-dvh place-items-center" style={{ background: '#eef4fc' }}>
      <div className="flex flex-col items-center gap-4">
        <img src="/site/logo.png" alt="AMAI Park" width={120} height={80} className="h-20 w-auto animate-pulse" />
        <span className="h-1 w-24 overflow-hidden rounded-full" style={{ background: '#d3e2f0' }}><span className="block h-full w-1/2 animate-[pulse_1s_ease-in-out_infinite] rounded-full" style={{ background: '#1b5fc8' }} /></span>
      </div>
    </div>
  );
}
