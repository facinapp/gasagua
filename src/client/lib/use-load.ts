import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mensagemDeErro } from "../api";

/** Carrega um recurso com os três estados: carregando, erro, dado. */
export function useLoad<T>(load: () => Promise<T>, onAuth?: () => void) {
  const [data, setData] = useState<T | null>(null);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const onAuthRef = useRef(onAuth);
  onAuthRef.current = onAuth;

  useEffect(() => {
    let live = true;
    setLoading(true);
    setErro("");
    loadRef.current()
      .then((value) => {
        if (!live) return;
        setData(value);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!live) return;
        const msg = mensagemDeErro(err);
        setErro(msg);
        setLoading(false);
        if (msg === "Login necessário.") onAuthRef.current?.();
      });
    return () => {
      live = false;
    };
  }, [nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, setData, erro, loading, reload };
}
