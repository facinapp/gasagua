import { useEffect, useState } from "preact/hooks";
import { api, getTenant, getToken, mensagemDeErro, setToken, type Settings } from "../api";
import { formatPhoneBR } from "../../shared/format";
import { DIAS_CURTOS } from "../lib/labels";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { Field } from "./ui/field";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

export function AjustesView({
  onAuth,
  onShopName,
  onSair,
}: {
  onAuth: () => void;
  onShopName: (nome: string) => void;
  onSair: () => void;
}) {
  const { data, erro, loading, reload } = useLoad(() => api<Settings>("GET", "/api/settings"), onAuth);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [slug, setSlug] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [msg, setMsg] = useState("");
  const [falha, setFalha] = useState("");
  const [pix, setPix] = useState(false);

  useEffect(() => {
    if (data) {
      setSettings(data);
      if (data.nome) onShopName(data.nome);
    }
  }, [data]);

  useEffect(() => {
    api<{ configurado: boolean }>("GET", "/api/owner/pix")
      .then((r) => setPix(!!r.configurado))
      .catch(() => setPix(false));
  }, []);

  async function salvar() {
    if (!settings) return;
    setFalha("");
    setMsg("");
    try {
      const next = await api<Settings>("PUT", "/api/settings", settings);
      setSettings(next);
      if (next.nome) onShopName(next.nome);
      setMsg("Ajustes salvos.");
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível salvar."));
    }
  }

  async function trocarSlug() {
    setFalha("");
    setMsg("");
    try {
      const res = await api<{ tenant: string }>("POST", "/api/auth/slug", { slug });
      const token = getToken();
      if (token) setToken(token, res.tenant);
      setMsg(`Página atualizada: /p/${res.tenant}`);
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível trocar o link."));
    }
  }

  async function salvarSenha() {
    setFalha("");
    setMsg("");
    if (!email.includes("@") || senha.length < 6) {
      setFalha("Informe o e-mail e uma senha com ao menos 6 caracteres.");
      return;
    }
    try {
      await api("POST", "/api/auth/senha", { email, senha });
      setSenha("");
      setMsg("Senha da conta atualizada.");
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível atualizar a senha."));
    }
  }

  return (
    <Screen title="Ajustes" lede="Nome, endereço, telefone e o horário que a página mostra.">
      {loading && !settings ? <SkeletonList rows={4} /> : null}
      {erro && !settings ? <ErrorState message={erro} onRetry={reload} /> : null}
      {falha ? <p class="pill pill-err" style={{ display: "block" }}>{falha}</p> : null}
      {msg ? <p class="pill pill-ok" style={{ display: "block" }}>{msg}</p> : null}
      {settings ? (
        <>
          <Field id="nome" label="Nome da empresa" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
          <Field
            id="wa"
            label="WhatsApp"
            inputMode="tel"
            value={settings.whatsapp}
            onInput={(e) => setSettings({ ...settings, whatsapp: formatPhoneBR((e.target as HTMLInputElement).value) })}
          />
          <Field id="end" label="Endereço de retirada" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
          <Field
            id="ret"
            label="Dias sem pedido para a hora de voltar"
            type="number"
            value={String(settings.retorno_dias)}
            onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })}
          />
          <h2 class="block-title">Expediente</h2>
          {DIAS_CURTOS.map((dia, i) => {
            const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "07:00", fim: "19:00" };
            return (
              <Card key={dia}>
                <label class="check">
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
                  <span>{dia}</span>
                </label>
                {h.aberto ? (
                  <div class="btn-row" style={{ marginTop: 8 }}>
                    <input class="field font-mono" aria-label={`${dia} abre`} value={h.inicio} onInput={(e) => setSettings({
                      ...settings,
                      horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                    })} />
                    <input class="field font-mono" aria-label={`${dia} fecha`} value={h.fim} onInput={(e) => setSettings({
                      ...settings,
                      horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                    })} />
                  </div>
                ) : null}
              </Card>
            );
          })}
          <button type="button" class="btn-primary" onClick={salvar}>Salvar ajustes</button>

          {pix ? (
            <Card>
              <p class="item-title">Pix na entrega</p>
              <p class="item-meta">O código aparece para quem escolher Pix no pedido.</p>
            </Card>
          ) : null}

          <h2 class="block-title">Página pública</h2>
          <p class="item-meta">Link de hoje: /p/{getTenant() || "sua-empresa"}</p>
          <Field id="slug" label="Novo link" value={slug} onInput={(e) => setSlug((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn-secondary" onClick={trocarSlug}>Atualizar link</button>

          <h2 class="block-title">Senha da conta</h2>
          <p class="item-meta">Troca a senha do e-mail desta empresa. A anterior deixa de valer.</p>
          <Field id="email-ajuste" label="E-mail" type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <Field id="senha-ajuste" label="Senha nova" type="password" autoComplete="new-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn-secondary" onClick={salvarSenha}>Salvar senha</button>

          <button type="button" class="btn-text" onClick={onSair}>Sair</button>
        </>
      ) : null}
    </Screen>
  );
}
