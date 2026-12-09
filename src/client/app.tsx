/** Painel do dono — hoje, pedidos, produtos, mais. */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, type Pedido, type Produto, type Cliente } from "./api";
import { formatBRL } from "../shared/format";
import { LoginView } from "./components/login-view";
import { SettingsView } from "./components/settings-view";
import { MessagesView } from "./components/messages-view";

type Tab = "hoje" | "pedidos" | "produtos" | "mais";
type MaisView = "menu" | "clientes" | "caixa" | "mensagens" | "config";

const STATUS_LABEL: Record<string, string> = {
  recebido: "Recebido",
  em_preparo: "Em preparo",
  em_rota: "Em rota",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

const NEXT_STATUS: Record<string, string> = {
  recebido: "em_preparo",
  em_preparo: "em_rota",
  em_rota: "entregue",
};

function statusPill(status: string): string {
  if (status === "entregue") return "pill pill-ok";
  if (status === "cancelado") return "pill pill-err";
  if (status === "em_rota") return "pill pill-warn";
  return "pill pill-ok";
}

export function App() {
  const [ready, setReady] = useState(false);
  const [needsPin, setNeedsPin] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [tab, setTab] = useState<Tab>("hoje");
  const [mais, setMais] = useState<MaisView>("menu");
  const [shopName, setShopName] = useState("Gás e Água Piloto");
  const [resumo, setResumo] = useState<Record<string, unknown> | null>(null);
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [caixa, setCaixa] = useState<Record<string, unknown> | null>(null);
  const [erro, setErro] = useState("");

  async function checkAuth() {
    const status = await api<{ hasPin: boolean; accessConfigured: boolean }>("GET", "/api/owner/status");
    setHasPin(status.hasPin);
    if (status.hasPin && !getToken()) {
      setNeedsPin(true);
      setReady(true);
      return;
    }
    setNeedsPin(false);
    setReady(true);
  }

  useEffect(() => {
    checkAuth().catch((e) => setErro(e.message));
  }, []);

  async function loadHoje() {
    const r = await api<Record<string, unknown>>("GET", "/api/owner/resumo");
    setResumo(r);
    setShopName(String(r.shopName || "Gás e Água Piloto"));
  }

  async function loadPedidos() {
    const r = await api<{ pedidos: Pedido[] }>("GET", "/api/owner/pedidos");
    setPedidos(r.pedidos);
  }

  async function loadProdutos() {
    const r = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
    setProdutos(r.produtos);
  }

  async function loadClientes() {
    const r = await api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes");
    setClientes(r.clientes);
  }

  async function loadCaixa() {
    const r = await api<Record<string, unknown>>("GET", "/api/owner/caixa");
    setCaixa(r);
  }

  useEffect(() => {
    if (!ready || needsPin) return;
    if (tab === "hoje") loadHoje().catch((e) => setErro(e.message));
    if (tab === "pedidos") loadPedidos().catch((e) => setErro(e.message));
    if (tab === "produtos") loadProdutos().catch((e) => setErro(e.message));
    if (tab === "mais" && mais === "clientes") loadClientes().catch((e) => setErro(e.message));
    if (tab === "mais" && mais === "caixa") loadCaixa().catch((e) => setErro(e.message));
  }, [ready, needsPin, tab, mais]);

  async function avancarStatus(p: Pedido) {
    const next = NEXT_STATUS[p.status];
    if (!next) return;
    const body: Record<string, unknown> = { status: next };
    if (next === "entregue") body.forma_pagamento = p.forma_pagamento || "dinheiro";
    await api("PATCH", `/api/owner/pedidos/${p.id}/status`, body);
    await loadPedidos();
    if (tab === "hoje") await loadHoje();
  }

  async function cancelar(p: Pedido) {
    await api("PATCH", `/api/owner/pedidos/${p.id}/status`, { status: "cancelado" });
    await loadPedidos();
  }

  if (!ready) {
    return <div class="shell"><p style={{ color: "#57534C" }}>Carregando…</p></div>;
  }

  if (needsPin) {
    return (
      <LoginView
        hasPin={hasPin}
        onReady={() => {
          setNeedsPin(false);
          setReady(true);
        }}
      />
    );
  }

  return (
    <div style={{ minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
      <div class="shell" style={{ flex: 1, paddingBottom: 88 }}>
        <header style={{ marginBottom: 16 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 22, color: "#12663D" }}>facin</p>
          <h1 style={{ margin: "4px 0 0", fontSize: 24 }}>{shopName}</h1>
        </header>

        {erro && <p class="pill pill-err" style={{ display: "block", marginBottom: 12 }}>{erro}</p>}

        {tab === "hoje" && resumo && (
          <section>
            <h2 style={{ fontSize: 19, fontWeight: 600 }}>Hoje</h2>
            <div class="card" style={{ marginBottom: 12 }}>
              <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>Pedidos</p>
              <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 32, fontWeight: 700 }}>
                {String(resumo.total_pedidos ?? 0)}
              </p>
            </div>
            <div class="card" style={{ marginBottom: 12 }}>
              <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>Caixa do dia</p>
              <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>
                {formatBRL(Number((resumo.caixa as { saldo?: number })?.saldo ?? 0))}
              </p>
            </div>
            {Array.isArray(resumo.estoque_baixo) && (resumo.estoque_baixo as Produto[]).length > 0 && (
              <div class="card" style={{ borderColor: "#D6A146", background: "#FBF0D9" }}>
                <p style={{ margin: 0, fontWeight: 600, color: "#78440A" }}>Estoque baixo</p>
                {(resumo.estoque_baixo as Produto[]).map((p) => (
                  <p key={p.id} style={{ margin: "6px 0 0", color: "#78440A", fontSize: 14 }}>
                    {p.name}: <span class="font-mono">{p.stock}</span>
                  </p>
                ))}
              </div>
            )}
            <div style={{ marginTop: 16, display: "grid", gap: 8 }}>
              <a class="btn-secondary" href="/pedir">Novo pedido público</a>
              <button type="button" class="btn-secondary" onClick={() => { setTab("mais"); setMais("mensagens"); }}>
                Fila de WhatsApp
              </button>
            </div>
          </section>
        )}

        {tab === "pedidos" && (
          <section>
            <h2 style={{ fontSize: 19, fontWeight: 600 }}>Pedidos</h2>
            {pedidos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum pedido ainda.</p>}
            {pedidos.map((p) => (
              <div key={p.id} class="card" style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <p style={{ margin: 0, fontWeight: 600 }}>{p.identifier} · {p.cliente_name || "Cliente"}</p>
                    <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>
                      {p.tipo_entrega === "retirada" ? "Retirada" : `Entrega · ${p.bairro || p.endereco}`}
                    </p>
                  </div>
                  <span class={statusPill(p.status)}>{STATUS_LABEL[p.status] || p.status}</span>
                </div>
                <p class="font-mono" style={{ margin: "8px 0", fontWeight: 700 }}>{formatBRL(p.total)}</p>
                <div style={{ display: "grid", gridTemplateColumns: NEXT_STATUS[p.status] ? "1fr 1fr" : "1fr", gap: 8 }}>
                  {NEXT_STATUS[p.status] && (
                    <button type="button" class="btn-primary" onClick={() => avancarStatus(p)}>
                      {STATUS_LABEL[NEXT_STATUS[p.status]]}
                    </button>
                  )}
                  {p.status !== "cancelado" && p.status !== "entregue" && (
                    <button type="button" class="btn-secondary" onClick={() => cancelar(p)}>Cancelar</button>
                  )}
                </div>
              </div>
            ))}
          </section>
        )}

        {tab === "produtos" && (
          <section>
            <h2 style={{ fontSize: 19, fontWeight: 600 }}>Produtos</h2>
            {produtos.map((p) => (
              <div key={p.id} class="card" style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <div>
                    <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                    <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>{p.category}</p>
                  </div>
                  <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.price)}</p>
                </div>
                <p style={{ margin: "8px 0 0", fontSize: 14 }}>
                  Estoque: <span class="font-mono">{p.stock}</span>
                  {p.stock <= (p.low_stock_alert ?? 5) && (
                    <span class="pill pill-warn" style={{ marginLeft: 8 }}>baixo</span>
                  )}
                </p>
              </div>
            ))}
          </section>
        )}

        {tab === "mais" && (
          <section>
            {mais === "menu" && (
              <>
                <h2 style={{ fontSize: 19, fontWeight: 600 }}>Mais</h2>
                {[
                  ["clientes", "Clientes"],
                  ["caixa", "Caixa do dia"],
                  ["mensagens", "Mensagens"],
                  ["config", "Configurações"],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    class="btn-secondary"
                    style={{ marginBottom: 8 }}
                    onClick={() => setMais(id as MaisView)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  class="btn-secondary"
                  style={{ marginTop: 16 }}
                  onClick={() => { setToken(null); setNeedsPin(hasPin); }}
                >
                  Sair
                </button>
              </>
            )}
            {mais !== "menu" && (
              <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMais("menu")}>
                Voltar
              </button>
            )}
            {mais === "clientes" && (
              <>
                <h2 style={{ fontSize: 19, fontWeight: 600 }}>Clientes</h2>
                {clientes.map((c) => (
                  <div key={c.id} class="card" style={{ marginBottom: 10 }}>
                    <p style={{ margin: 0, fontWeight: 600 }}>{c.name}</p>
                    <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{c.phone}</p>
                    <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>{c.endereco} {c.bairro}</p>
                    {c.recorrente && <span class="pill pill-ok" style={{ marginTop: 8 }}>Pede todo mês</span>}
                    {c.nao_receber_whatsapp ? <span class="pill pill-warn" style={{ marginTop: 8 }}>Sem WhatsApp</span> : null}
                  </div>
                ))}
              </>
            )}
            {mais === "caixa" && caixa && (
              <>
                <h2 style={{ fontSize: 19, fontWeight: 600 }}>Caixa do dia</h2>
                <div class="card">
                  <p style={{ margin: 0, color: "#57534C" }}>Saldo</p>
                  <p class="font-mono" style={{ margin: "4px 0 12px", fontSize: 28, fontWeight: 700 }}>
                    {formatBRL(Number(caixa.saldo ?? 0))}
                  </p>
                  <p style={{ margin: 0, fontSize: 14 }}>Entradas: <span class="font-mono">{formatBRL(Number(caixa.total_entradas ?? 0))}</span></p>
                  <p style={{ margin: "4px 0 0", fontSize: 14 }}>Saídas: <span class="font-mono">{formatBRL(Number(caixa.total_saidas ?? 0))}</span></p>
                  <p style={{ margin: "4px 0 0", fontSize: 14 }}>Pedidos entregues: <span class="font-mono">{String(caixa.pedidos_entregues ?? 0)}</span></p>
                </div>
                {caixa.por_forma && Object.entries(caixa.por_forma as Record<string, number>).map(([forma, valor]) => (
                  <p key={forma} style={{ display: "flex", justifyContent: "space-between", margin: "8px 0" }}>
                    <span>{forma}</span>
                    <span class="font-mono">{formatBRL(valor)}</span>
                  </p>
                ))}
              </>
            )}
            {mais === "mensagens" && <MessagesView />}
            {mais === "config" && <SettingsView />}
          </section>
        )}
      </div>

      <nav class="nav-bottom">
        {([
          ["hoje", "Hoje"],
          ["pedidos", "Pedidos"],
          ["produtos", "Produtos"],
          ["mais", "Mais"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            class={tab === id ? "active" : ""}
            onClick={() => { setTab(id); if (id === "mais") setMais("menu"); }}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
