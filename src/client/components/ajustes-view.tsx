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
  const [senhaAtual, setSenhaAtual] = useState("");
  const [pinNovo, setPinNovo] = useState("");
  const [pinAtual, setPinAtual] = useState("");
  const [msg, setMsg] = useState("");
  const [falha, setFalha] = useState("");
  const [pix, setPix] = useState(false);
  const plano = useLoad(() => api<PlanoPainel>("GET", "/api/owner/plano"), onAuth);
  const [pessoaNome, setPessoaNome] = useState("");
  const [pessoaEmail, setPessoaEmail] = useState("");
  const [pessoaSenha, setPessoaSenha] = useState("");
  const [pessoaPapel, setPessoaPapel] = useState("entregador");
  const pessoas = useLoad(
    () => api<{ pessoas: Array<{ id: number; nome: string; email: string; papel: string }> }>("GET", "/api/owner/pessoas"),
    onAuth,
  );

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
      setPix(!!next.pix_chave);
      setMsg("Ajustes salvos.");
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível salvar."));
    }
  }

  async function trocarSlug() {
    setFalha("");
    setMsg("");
    try {
      // O token antigo é do endereço antigo: o servidor devolve um novo.
      const res = await api<{ tenant: string; token?: string }>("POST", "/api/auth/slug", { slug });
      const token = res.token || getToken();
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
      // Trocar a senha derruba os tokens antigos: o servidor devolve um novo.
      // Senha de dono: o servidor confere o campo como senha atual ou como PIN.
      const res = await api<{ token?: string; tenant?: string }>("POST", "/api/auth/senha", {
        email, senha, senha_atual: senhaAtual, pin_atual: senhaAtual,
      });
      if (res.token) setToken(res.token, res.tenant || getTenant() || undefined);
      setSenha("");
      setSenhaAtual("");
      setMsg("Senha da conta atualizada.");
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível atualizar a senha."));
    }
  }

  async function salvarPin() {
    setFalha("");
    setMsg("");
    if (!/^\d{6,8}$/.test(pinNovo)) {
      setFalha("O PIN novo tem de 6 a 8 dígitos.");
      return;
    }
    try {
      // Já havendo PIN, o servidor confere o campo como PIN atual ou como senha da conta.
      const res = await api<{ token?: string; tenant?: string }>("POST", "/api/owner/pin", {
        pin: pinNovo, pin_atual: pinAtual, senha_atual: pinAtual,
      });
      // Trocar o PIN derruba os tokens antigos: o servidor devolve um novo.
      if (res.token) setToken(res.token, res.tenant || getTenant() || undefined);
      setPinNovo("");
      setPinAtual("");
      setMsg("PIN da empresa atualizado.");
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível trocar o PIN."));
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
      pessoas.reload();
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível adicionar a pessoa."));
    }
  }

  async function removerPessoa(id: number, nome: string) {
    setFalha("");
    setMsg("");
    if (!confirm(`Tirar ${nome} do painel? O acesso dela para na hora.`)) return;
    try {
      await api("DELETE", `/api/owner/pessoas/${id}`);
      setMsg("Pessoa removida do painel.");
      plano.reload();
      pessoas.reload();
    } catch (err) {
      setFalha(mensagemDeErro(err, "Não foi possível remover a pessoa."));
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
          <h2 class="block-title">Pix da revenda</h2>
          <p class="item-meta">O código Pix do pedido usa esta chave. Sem chave, o pedido não mostra Pix.</p>
          <Field
            id="pix-chave"
            label="Chave Pix"
            value={settings.pix_chave}
            onInput={(e) => setSettings({ ...settings, pix_chave: (e.target as HTMLInputElement).value })}
          />
          <p class="item-meta">CPF ou CNPJ só com números, celular com +55, e-mail ou a chave aleatória.</p>
          <Field
            id="pix-nome"
            label="Nome de quem recebe"
            value={settings.pix_nome}
            onInput={(e) => setSettings({ ...settings, pix_nome: (e.target as HTMLInputElement).value })}
          />
          <Field
            id="pix-cidade"
            label="Cidade de quem recebe"
            value={settings.pix_cidade}
            onInput={(e) => setSettings({ ...settings, pix_cidade: (e.target as HTMLInputElement).value })}
          />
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
              {!tlp?.ligado && (
                <p class="item-meta">Para ativar o plano pago ou liberar pessoas extras, fale com o suporte do facin.</p>
              )}
            </Card>
          ) : null}
          <h2 class="block-title">Pessoa do painel</h2>
          {(pessoas.data?.pessoas ?? []).filter((p) => p.papel === "atendente" || p.papel === "entregador").map((p) => (
            <div key={p.id} class="item" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <p class="item-meta">{p.nome || p.email} · {p.papel}</p>
              <button type="button" class="btn-secondary" onClick={() => removerPessoa(p.id, p.nome || p.email)}>Remover</button>
            </div>
          ))}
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
          <p class="item-meta">O link troca uma vez só, antes do plano pago. Depois, fale com o suporte.</p>
          <Field id="slug" label="Novo link" value={slug} onInput={(e) => setSlug((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn-secondary" onClick={trocarSlug}>Atualizar link</button>

          <h2 class="block-title">Senha da conta</h2>
          <p class="item-meta">Troca a senha do e-mail desta empresa. A anterior deixa de valer. Para a conta do dono, confirme com a senha atual ou com o PIN; para atendente ou entregador, não precisa.</p>
          <Field id="email-ajuste" label="E-mail" type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <Field id="senha-atual-ajuste" label="Senha atual ou PIN" type="password" autoComplete="current-password" value={senhaAtual} onInput={(e) => setSenhaAtual((e.target as HTMLInputElement).value)} />
          <Field id="senha-ajuste" label="Senha nova" type="password" autoComplete="new-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn-secondary" onClick={salvarSenha}>Salvar senha</button>

          <h2 class="block-title">PIN da empresa</h2>
          <p class="item-meta">PIN novo de 6 a 8 dígitos. Se já existe um PIN, confirme com o PIN atual ou com a senha da conta. Quem estava logado com o PIN antigo sai.</p>
          <Field id="pin-atual" label="PIN atual ou senha da conta" type="password" autoComplete="current-password" value={pinAtual} onInput={(e) => setPinAtual((e.target as HTMLInputElement).value)} />
          <Field id="pin-novo" label="PIN novo" type="password" inputMode="numeric" autoComplete="new-password" value={pinNovo} onInput={(e) => setPinNovo((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))} />
          <button type="button" class="btn-secondary" onClick={salvarPin}>Salvar PIN</button>

          <button type="button" class="btn-text" onClick={onSair}>Sair</button>
        </>
      ) : null}
    </Screen>
  );
}
