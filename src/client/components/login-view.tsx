/** Entrada do dono: conta, PIN e troca de senha, com o nome da empresa. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken, tenantQuery, mensagemDeErro, type Loja } from "../api";
import { Field } from "./ui/field";

type Aba = "conta" | "pin" | "senha";

export function LoginView({ onReady }: { onReady: () => void }) {
  const [aba, setAba] = useState<Aba>("conta");
  const [loja, setLoja] = useState<Loja | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [criar, setCriar] = useState(false);
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeEmpresa, setNomeEmpresa] = useState("");
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api<Loja>("GET", `/api/public/loja${tenantQuery()}`).then(setLoja).catch(() => {});
    api<{ hasPin: boolean }>("GET", "/api/owner/status")
      .then((s) => setHasPin(s.hasPin))
      .catch(() => {});
  }, []);

  function entrarCom(token: string, tenant: string) {
    setToken(token, tenant);
    onReady();
  }

  async function enviarConta() {
    setErro("");
    if (!email.includes("@")) {
      setErro("Informe um e-mail válido.");
      return;
    }
    if (senha.length < 6) {
      setErro("A senha precisa ter ao menos 6 caracteres.");
      return;
    }
    if (criar && nomeEmpresa.trim().length < 2) {
      setErro("Informe o nome da empresa.");
      return;
    }
    setLoading(true);
    try {
      const path = criar ? "/api/auth/cadastro" : "/api/auth/login";
      const body = criar
        ? { email, senha, nome_empresa: nomeEmpresa.trim() }
        : { email, senha };
      const res = await api<{ token: string; tenant: string }>("POST", path, body);
      entrarCom(res.token, res.tenant);
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível entrar."));
    } finally {
      setLoading(false);
    }
  }

  async function enviarPin() {
    setErro("");
    // PIN novo: 6 a 8 dígitos. Entrar com um PIN antigo de 4 dígitos ainda vale.
    if (!hasPin ? !/^\d{6,8}$/.test(pin) : !/^\d{4,8}$/.test(pin)) {
      setErro(hasPin ? "O PIN tem de 4 a 8 dígitos." : "O PIN novo tem de 6 a 8 dígitos.");
      return;
    }
    setLoading(true);
    try {
      if (!hasPin) {
        await api("POST", "/api/owner/setup", { pin });
      }
      const res = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      entrarCom(res.token, res.tenant);
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível entrar com o PIN."));
    } finally {
      setLoading(false);
    }
  }

  async function trocarSenha() {
    setErro("");
    if (!hasPin) {
      setErro("Crie o PIN primeiro. Sem ele não dá para definir a senha por aqui.");
      setAba("pin");
      return;
    }
    if (!/^\d{4,8}$/.test(pin)) {
      setErro("Informe o PIN da empresa.");
      return;
    }
    if (!email.includes("@")) {
      setErro("Informe o e-mail da conta.");
      return;
    }
    if (senha.length < 6) {
      setErro("A senha nova precisa ter ao menos 6 caracteres.");
      return;
    }
    setLoading(true);
    try {
      const login = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(login.token, login.tenant);
      // Trocar a senha derruba os tokens antigos: o servidor devolve um novo.
      // O servidor pede, além do token, o PIN da empresa como prova.
      const res = await api<{ token?: string }>("POST", "/api/auth/senha", { email, senha, pin_atual: pin });
      entrarCom(res.token || login.token, login.tenant);
    } catch (err) {
      setToken(null);
      setErro(mensagemDeErro(err, "Não foi possível trocar a senha."));
    } finally {
      setLoading(false);
    }
  }

  const nome = loja?.nome?.trim() ?? "";

  return (
    <div class="shell login-shell">
      <p class="brand-mark">facin</p>
      <p class="eyebrow">Gás e água</p>
      {nome ? <h1 class="screen-title">{nome}</h1> : <h1 class="screen-title">Pedidos e entrega</h1>}
      <p class="lede">Entre com a conta da empresa ou com o PIN.</p>

      <div class="segment" role="tablist" aria-label="Forma de entrada">
        {([
          ["conta", "Conta"],
          ["pin", "PIN"],
          ["senha", "Esqueci"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={aba === id}
            class={aba === id ? "active" : ""}
            onClick={() => { setAba(id); setErro(""); }}
          >
            {label}
          </button>
        ))}
      </div>

      {erro ? <p class="pill pill-err" style={{ display: "block", marginBottom: 12 }}>{erro}</p> : null}

      {aba === "conta" && (
        <form onSubmit={(e) => { e.preventDefault(); void enviarConta(); }}>
          {criar ? (
            <Field id="empresa" label="Nome da empresa" value={nomeEmpresa} autoComplete="organization" onInput={(e) => setNomeEmpresa((e.target as HTMLInputElement).value)} />
          ) : null}
          <Field id="email" label="E-mail" type="email" autoComplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <Field id="senha" label={criar ? "Senha" : "Senha da conta"} type="password" autoComplete={criar ? "new-password" : "current-password"} value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={loading}>
            {loading ? "Aguarde…" : criar ? "Criar conta" : "Entrar"}
          </button>
          <button type="button" class="btn-text" style={{ marginTop: 8 }} onClick={() => { setCriar(!criar); setErro(""); }}>
            {criar ? "Já tenho conta" : "Criar conta da empresa"}
          </button>
        </form>
      )}

      {aba === "pin" && (
        <form onSubmit={(e) => { e.preventDefault(); void enviarPin(); }}>
          <p class="lede">
            {hasPin
              ? "Digite o PIN desta empresa."
              : "Na primeira vez, escolha um PIN de 6 a 8 dígitos. Só o hash fica guardado."}
          </p>
          <Field
            id="pin"
            label="PIN"
            type="password"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            value={pin}
            onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
          />
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={loading}>
            {loading ? "Aguarde…" : hasPin ? "Entrar com o PIN" : "Criar PIN"}
          </button>
        </form>
      )}

      {aba === "senha" && (
        <form onSubmit={(e) => { e.preventDefault(); void trocarSenha(); }}>
          <p class="lede">
            Com o PIN da empresa, defina uma senha nova. A senha anterior deixa de valer.
          </p>
          <Field
            id="pin-senha"
            label="PIN"
            type="password"
            inputMode="numeric"
            maxLength={8}
            value={pin}
            onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
          />
          <Field id="email-senha" label="E-mail da conta" type="email" autoComplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <Field id="senha-nova" label="Senha nova" type="password" autoComplete="new-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={loading}>
            {loading ? "Aguarde…" : "Definir senha nova"}
          </button>
        </form>
      )}
    </div>
  );
}
