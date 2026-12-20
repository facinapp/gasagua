import { useEffect, useState } from "preact/hooks";
import { api, getTenant, getToken, mensagemDeErro, setToken, type PlanoPainel, type Settings } from "../api";
import { formatPhoneBR } from "../../shared/format";
import { DIAS_CURTOS } from "../lib/labels";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { Field } from "./ui/field";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

export function AjustesView({
  onAuth,
  onShopName,
  onSair,
}: {
  onAuth: () => void;
  onShopName: (nome: string) => void;
  onSair: () => void;
}) {
  const tlp = useThelinkpays();
  const { data, erro, loading, reload } = useLoad(() => api<Settings>("GET", "/api/settings"), onAuth);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [slug, setSlug] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [msg, setMsg] = useState("");
  const [falha, setFalha] = useState("");
  const [pix, setPix] = useState(false);
  const plano = useLoad(() => api<PlanoPainel>("GET", "/api/owner/plano"), onAuth);
  const [extras, setExtras] = useState("0");
  const [pessoaNome, setPessoaNome] = useState("");
  const [pessoaEmail, setPessoaEmail] = useState("");
  const [pessoaSenha, setPessoaSenha] = useState("");
  const [pessoaPapel, setPessoaPapel] = useState("entregador");

  useEffect(() => {
    if (data) {
      setSettings(data);
      if (data.nome) onShopName(data.nome);
    }
  }, [data]);

  useEffect(() => {
    if (plano.data) setExtras(String(plano.data.usuarios.extras));
  }, [plano.data?.usuarios.extras]);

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

  async function marcarPlano(codigo: "gratis" | "pago") {
    setFalha("");
    setMsg("");
    try {
      await api("POST", "/api/owner/plano", { plano: codigo, usuarios_extras: Number(extras) || 0 });
      setMsg(codigo === "pago"
        ? "Plano pago registrado. Nada foi cobrado."
        : "Voltou para o plano grátis. Nada foi cobrado.");
      plano.reload();
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível registrar o plano."));
    }
  }

  async function adicionarPessoa() {
    setFalha("");
    setMsg("");
    try {
      await api("POST", "/api/owner/pessoas", {
        nome: pessoaNome,
        email: pessoaEmail,
        senha: pessoaSenha,
        papel: pessoaPapel,
      });
      setPessoaNome("");
      setPessoaEmail("");
      setPessoaSenha("");
      setMsg("Pessoa adicionada ao painel.");
      plano.reload();
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível adicionar a pessoa."));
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

          <h2 class="block-title">Plano</h2>
          {plano.data ? (
            <Card>
              <p class="item-title">{plano.data.plano === "pago" ? "Plano pago" : "Plano grátis"}</p>
              {!tlp?.ligado && (<>
              <p class="item-body">{plano.data.proposta.texto}</p>
              <p class="item-meta">{plano.data.proposta.aviso}</p>
              </>)}
              <p class="item-meta">
                Pessoas no painel: <span class="font-mono">{plano.data.usuarios.usados}</span> de {plano.data.usuarios.limite}
              </p>
              <AssinarThelinkpays estado={tlp} />
              {!tlp?.ligado && (<>
              <Field id="extras" label="Pessoas extras liberadas na mão" inputMode="numeric" value={extras} onInput={(e) => setExtras((e.target as HTMLInputElement).value)} />
              <div class="btn-row" style={{ marginTop: 12 }}>
                <button type="button" class="btn-primary" onClick={() => marcarPlano("pago")}>Registrar plano pago</button>
                <button type="button" class="btn-secondary" onClick={() => marcarPlano("gratis")}>Voltar ao grátis</button>
              </div>
              </>)}
            </Card>
          ) : null}
          <h2 class="block-title">Pessoa do painel</h2>
          <p class="item-meta">Atendente ou entregador entra com o e-mail e a senha desta revenda. O grátis tem 1 pessoa. O pago inclui 3.</p>
          <Field id="pessoa-nome" label="Nome" value={pessoaNome} onInput={(e) => setPessoaNome((e.target as HTMLInputElement).value)} />
          <Field id="pessoa-email" label="E-mail" type="email" value={pessoaEmail} onInput={(e) => setPessoaEmail((e.target as HTMLInputElement).value)} />
          <Field id="pessoa-senha" label="Senha" type="password" value={pessoaSenha} onInput={(e) => setPessoaSenha((e.target as HTMLInputElement).value)} />
          <div class="field-block">
            <label class="label" for="pessoa-papel">Função</label>
            <select id="pessoa-papel" class="field" value={pessoaPapel} onChange={(e) => setPessoaPapel((e.target as HTMLSelectElement).value)}>
              <option value="entregador">Entregador</option>
              <option value="atendente">Atendente</option>
            </select>
          </div>
          <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={adicionarPessoa}>Adicionar pessoa</button>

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
