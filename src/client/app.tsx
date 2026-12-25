/**
 * Casca do painel: entrada e o menu com todos os módulos.
 *
 * Atendente e entregador entram com o token da equipe: o servidor só abre
 * para eles os pedidos (lib/auth.ts), então a casca mostra só os pedidos.
 */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken } from "./api";
import { MODULOS_EQUIPE, type Modulo } from "./modules";
import { AjustesView } from "./components/ajustes-view";
import { BairrosView } from "./components/bairros-view";
import { CaixaView } from "./components/caixa-view";
import { ClientesView } from "./components/clientes-view";
import { HojeView } from "./components/hoje-view";
import { LoginView } from "./components/login-view";
import { ModuleNav } from "./components/module-nav";
import { PedidosView } from "./components/pedidos-view";
import { ProdutosView } from "./components/produtos-view";
import { PlanoFaixa } from "./components/plano-faixa";
import { RecadosView } from "./components/recados-view";
import { RotaView } from "./components/rota-view";
import { RetornoView } from "./components/retorno-view";
import { WhatsappView } from "./components/whatsapp-view";
import { SkeletonList } from "./components/ui/skeleton";

export function App() {
  const [fase, setFase] = useState<"boot" | "login" | "ok">("boot");
  const [modulo, setModulo] = useState<Modulo>("hoje");
  const [nome, setNome] = useState("");
  const [papel, setPapel] = useState("dono");

  function carregarPapel() {
    return api<{ papel?: string }>("GET", "/api/owner/me").then((me) => {
      const p = me.papel || "dono";
      setPapel(p);
      if (p !== "dono") setModulo("pedidos");
    });
  }

  useEffect(() => {
    if (!getToken()) {
      setFase("login");
      return;
    }
    carregarPapel()
      .then(() => setFase("ok"))
      .catch(() => {
        setToken(null);
        setFase("login");
      });
  }, []);

  function sair() {
    setToken(null);
    setNome("");
    setFase("login");
    setModulo("hoje");
    setPapel("dono");
  }

  if (fase === "boot") {
    return (
      <div class="shell">
        <p class="brand-mark">facin</p>
        <SkeletonList rows={3} />
      </div>
    );
  }

  if (fase === "login") {
    return (
      <LoginView
        onReady={() => {
          carregarPapel()
            .then(() => setFase("ok"))
            .catch(() => {
              setToken(null);
              setFase("login");
            });
        }}
      />
    );
  }

  if (papel !== "dono") {
    return (
      <div class="app-frame">
        <div class="shell shell-app">
          <header class="app-brand">
            <p class="brand-mark">facin</p>
            <p class="shop-name">{papel === "entregador" ? "Entregador" : "Atendente"}</p>
          </header>
          <PedidosView onAuth={sair} podeLancar={papel !== "entregador"} />
          <button type="button" class="btn-text" onClick={sair}>Sair</button>
        </div>
        <ModuleNav atual="pedidos" onIr={setModulo} modulos={MODULOS_EQUIPE} />
      </div>
    );
  }

  return (
    <div class="app-frame">
      <div class="shell shell-app">
        <header class="app-brand">
          <p class="brand-mark">facin</p>
          {nome ? <p class="shop-name">{nome}</p> : null}
        </header>
        <PlanoFaixa onAuth={sair} />
        {modulo === "hoje" && <HojeView onShopName={setNome} onIr={setModulo} onAuth={sair} />}
        {modulo === "pedidos" && <PedidosView onAuth={sair} />}
        {modulo === "produtos" && <ProdutosView onAuth={sair} />}
        {modulo === "clientes" && <ClientesView onAuth={sair} onIr={setModulo} />}
        {modulo === "bairros" && <BairrosView onAuth={sair} />}
        {modulo === "caixa" && <CaixaView onAuth={sair} />}
        {modulo === "rota" && <RotaView onAuth={sair} onIr={setModulo} />}
        {modulo === "whatsapp" && <WhatsappView onAuth={sair} />}
        {modulo === "retorno" && <RetornoView onAuth={sair} onIr={setModulo} />}
        {modulo === "recados" && <RecadosView onAuth={sair} />}
        {modulo === "ajustes" && <AjustesView onAuth={sair} onShopName={setNome} onSair={sair} />}
      </div>
      <ModuleNav atual={modulo} onIr={setModulo} />
    </div>
  );
}
