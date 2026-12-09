/** Login / setup do PIN do dono. */
import { useState } from "preact/hooks";
import { api, setToken } from "../api";

export function LoginView({
  hasPin,
  onReady,
}: {
  hasPin: boolean;
  onReady: () => void;
}) {
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit() {
    setErro("");
    setLoading(true);
    try {
      if (!hasPin) {
        await api("POST", "/api/owner/setup", { pin });
        const login = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
        setToken(login.token, login.tenant);
      } else {
        const login = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
        setToken(login.token, login.tenant);
      }
      onReady();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div class="shell">
      <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D" }}>facin</p>
      <h1 style={{ fontSize: 24, margin: "16px 0 8px" }}>
        {hasPin ? "Entrar no painel" : "Criar seu PIN"}
      </h1>
      <p style={{ color: "#4A4640", margin: "0 0 20px" }}>
        {hasPin
          ? "Digite o PIN de 4 a 8 dígitos."
          : "Na primeira entrada, escolha um PIN de 4 a 8 dígitos. Só o hash fica guardado."}
      </p>
      {erro && <p class="pill pill-err" style={{ display: "block", marginBottom: 12 }}>{erro}</p>}
      <label class="label" for="pin">PIN</label>
      <input
        id="pin"
        class="field"
        type="password"
        inputMode="numeric"
        value={pin}
        onInput={(e) => setPin((e.target as HTMLInputElement).value)}
        maxLength={8}
      />
      <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={loading} onClick={submit}>
        {loading ? "Aguarde…" : hasPin ? "Entrar" : "Criar PIN"}
      </button>
    </div>
  );
}
