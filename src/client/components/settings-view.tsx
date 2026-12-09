/** Configurações: nome, WhatsApp, endereço, retorno, expediente. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { formatPhoneBR } from "../../shared/format";

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  retorno_dias: number;
  horarios: Record<string, { aberto: boolean; inicio: string; fim: string }>;
}

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [slug, setSlug] = useState("");
  const [msg, setMsg] = useState("");
  const [erro, setErro] = useState("");

  useEffect(() => {
    api<Settings>("GET", "/api/settings").then(setSettings).catch((e) => setErro(e.message));
  }, []);

  async function salvar() {
    if (!settings) return;
    setErro("");
    setMsg("");
    try {
      const next = await api<Settings>("PUT", "/api/settings", settings);
      setSettings(next);
      setMsg("Configurações salvas.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao salvar.");
    }
  }

  async function trocarSlug() {
    setErro("");
    setMsg("");
    try {
      const res = await api<{ tenant: string }>("POST", "/api/auth/slug", { slug });
      setMsg(`Link atualizado: /p/${res.tenant}`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao trocar o link.");
    }
  }

  if (!settings) {
    return <p style={{ color: "#57534C" }}>{erro || "Carregando…"}</p>;
  }

  return (
    <div>
      <h2 style={{ fontSize: 19, fontWeight: 600 }}>Configurações</h2>
      {erro && <p class="pill pill-err" style={{ display: "block" }}>{erro}</p>}
      {msg && <p class="pill pill-ok" style={{ display: "block" }}>{msg}</p>}

      <label class="label" for="nome">Nome da empresa</label>
      <input id="nome" class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />

      <label class="label" for="wa" style={{ marginTop: 12 }}>WhatsApp</label>
      <input
        id="wa"
        class="field"
        value={settings.whatsapp}
        onInput={(e) => setSettings({ ...settings, whatsapp: formatPhoneBR((e.target as HTMLInputElement).value) })}
        placeholder="(81) 99999-0000"
      />

      <label class="label" for="end" style={{ marginTop: 12 }}>Endereço / ponto de retirada</label>
      <input id="end" class="field" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />

      <label class="label" for="ret" style={{ marginTop: 12 }}>Dias sem pedido para “Hora de voltar”</label>
      <input
        id="ret"
        class="field font-mono"
        type="number"
        value={settings.retorno_dias}
        onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })}
      />

      <h3 style={{ fontSize: 16, fontWeight: 600, marginTop: 24 }}>Expediente</h3>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "07:00", fim: "19:00" };
        return (
          <div key={dia} class="card" style={{ marginBottom: 8 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input
                type="checkbox"
                checked={h.aberto}
                onChange={(e) => {
                  const aberto = (e.target as HTMLInputElement).checked;
                  setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, aberto } },
                  });
                }}
              />
              <span style={{ fontWeight: 600 }}>{dia}</span>
            </label>
            {h.aberto && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
                <input
                  class="field font-mono"
                  value={h.inicio}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                  })}
                />
                <input
                  class="field font-mono"
                  value={h.fim}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                  })}
                />
              </div>
            )}
          </div>
        );
      })}

      <button type="button" class="btn-primary" style={{ marginTop: 16 }} onClick={salvar}>Salvar</button>

      <h3 style={{ fontSize: 16, fontWeight: 600, marginTop: 28 }}>Link público</h3>
      <p style={{ color: "#57534C", fontSize: 14 }}>Troque o slug da página /p/&lt;slug&gt;.</p>
      <input class="field" value={slug} onInput={(e) => setSlug((e.target as HTMLInputElement).value)} placeholder="meu-gas" />
      <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={trocarSlug}>Atualizar link</button>
    </div>
  );
}
