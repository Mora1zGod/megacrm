import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';

// Memória das telas enquanto o CRM está aberto (some ao recarregar/trocar de organização, que recarrega a página).
// Voltar para uma lista mostra NA HORA o que ela tinha (filtros, página, linhas) e atualiza por trás — sem "Carregando…" piscando.
const mem = new Map<string, unknown>();

export function useScreenState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [v, setV] = useState<T>(() => (mem.has(key) ? (mem.get(key) as T) : typeof initial === 'function' ? (initial as () => T)() : initial));
  const set = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    setV((prev) => {
      const val = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      mem.set(key, val);
      return val;
    });
  }, [key]);
  return [v, set];
}

export function hasScreenState(key: string) { return mem.has(key); }
