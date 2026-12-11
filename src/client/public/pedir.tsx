/** Pedido público em 3 passos: catálogo → endereço → confirmação. */
import { useEffect, useMemo, useState } from "preact/hooks";
import { api, mensagemDeErro, type Bairro, type Loja, type Produto } from "../api";
import { formatBRL, formatPhoneBR, isValidPhoneBR } from "../../shared/format";
import { LojaBloco } from "./loja-bloco";
import { ErrorState } from "../components/ui/error-state";

type Qty = Record<number, number>;

function tenantQs(): string {
  const params = new URLSearchParams(window.location.search);
  const fromPath = window.location.pathname.startsWith("/p/")
    ? window.location.pathname.split("/p/")[1]?.split("/")[0]
    : "";
  const tenant = params.get("tenant") || fromPath || "";
  return tenant ? `?tenant=${encodeURIComponent(tenant)}` : "";
}

export function Pedir({ slug }: { slug?: string }) {
  const qs = slug ? `?tenant=${encodeURIComponent(slug)}` : tenantQs();
  const [passo, setPasso] = useState(1);
  const [loja, setLoja] = useState<Loja | null>(null);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [bairros, setBairros] = useState<Bairro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [qty, setQty] = useState<Qty>({});
  const [tipo, setTipo] = useState<"entrega" | "retirada">("entrega");
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [pagamento, setPagamento] = useState("pix_entrega");
  const [obs, setObs] = useState("");
  const [falha, setFalha] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState<{ identifier: string; total: number; pix_payload: string } | null>(null);

  function carregar() {
    setCarregando(true);
    setFalha("");
    api<Loja>("GET", `/api/public/loja${qs}`)
      .then(setLoja)
      .catch((e) => setFalha(mensagemDeErro(e)));
    api<{ produtos: Produto[] }>("GET", `/api/public/produtos${qs}`)
      .then((d) => setProdutos(d.produtos))
      .catch((e) => setFalha(mensagemDeErro(e)))
      .finally(() => setCarregando(false));
    api<{ bairros: Bairro[] }>("GET", `/api/public/bairros${qs}`)
      .then((d) => setBairros(d.bairros))
      .catch(() => {});
  }

  useEffect(() => {
    carregar();
  }, [qs]);

  const itens = useMemo(
    () => produtos.filter((p) => (qty[p.id] ?? 0) > 0).map((p) => ({
      produto: p,
      quantidade: qty[p.id],
    })),
    [produtos, qty],
  );

  const taxa = useMemo(() => {
    if (tipo !== "entrega" || !bairro) return 0;
    return bairros.find((b) => b.nome === bairro)?.taxa_entrega ?? 0;
  }, [tipo, bairro, bairros]);

  const subtotal = itens.reduce((acc, i) => acc + i.produto.price * i.quantidade, 0);
  const total = subtotal + taxa;

  function setQ(id: number, delta: number) {
    setQty((prev) => {
      const next = Math.max(0, (prev[id] ?? 0) + delta);
      return { ...prev, [id]: next };
    });
  }

  async function confirmar() {
    setErro("");
    if (!isValidPhoneBR(telefone)) {
      setErro("Informe o telefone com DDD, ex.: (11) 99999-0000.");
      return;
    }
    if (nome.trim().length < 2) {
      setErro("Informe o nome.");
      return;
    }
    if (tipo === "entrega" && endereco.trim().length < 5) {
      setErro("Informe o endereço de entrega.");
      return;
    }
    setEnviando(true);
    try {
      const res = await api<{ identifier: string; total: number; pix_payload: string }>(
        "POST",
        `/api/public/pedidos${qs}`,
        {
          nome: nome.trim(),
          telefone,
          tipo_entrega: tipo,
          endereco: tipo === "entrega" ? endereco.trim() : "",
          bairro: tipo === "entrega" ? bairro : "",
          forma_pagamento: pagamento,
          observacoes: obs,
          itens: itens.map((i) => ({ produto_id: i.produto.id, quantidade: i.quantidade })),
        },
      );
      setFeito(res);
    } catch (e) {
      setErro(mensagemDeErro(e, "Não foi possível enviar o pedido."));
    } finally {
      setEnviando(false);
    }
  }

  if (feito) {
    return (
      <div class="shell">
        {loja?.marca !== false ? <p class="brand-mark">facin</p> : null}
        <h1 class="screen-title" style={{ marginTop: 16 }}>Pedido recebido</h1>
        <p style={{ color: "#4A4640" }}>
          Seu pedido <strong>{feito.identifier}</strong> totaliza{" "}
          <span class="font-mono">{formatBRL(feito.total)}</span>. Pagamento na entrega.
        </p>
        {feito.pix_payload && (
          <div class="card" style={{ marginTop: 16 }}>
            <p class="label">Pix copia e cola</p>
            <p class="font-mono" style={{ fontSize: 13, wordBreak: "break-all", margin: 0 }}>
              {feito.pix_payload}
            </p>
          </div>
        )}
        {loja?.marca !== false ? <p class="marca-linha">Pedido feito com o facin</p> : null}
        <a href="/" class="btn-secondary" style={{ marginTop: 24 }}>Voltar</a>
      </div>
    );
  }

  return (
    <div class="shell">
      <LojaBloco loja={loja} />
      {produtos.length > 0 ? <p class="item-meta">Passo {passo} de 3</p> : null}
      {falha ? <ErrorState message={falha} onRetry={carregar} /> : null}
      {carregando && produtos.length === 0 ? <p class="item-meta">Carregando…</p> : null}
      {erro ? <p class="pill pill-err" style={{ display: "block", margin: "12px 0" }}>{erro}</p> : null}

      {!carregando && produtos.length > 0 && passo === 1 && (
        <section>
          <h2 style={{ fontSize: 19, fontWeight: 600 }}>Escolha os produtos</h2>
          {produtos.map((p) => (
            <div key={p.id} class="card" style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                  <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>{p.description}</p>
                  <p class="font-mono" style={{ margin: "8px 0 0", fontWeight: 700 }}>{formatBRL(p.price)}</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button type="button" class="btn-secondary" style={{ width: 48, height: 48 }} onClick={() => setQ(p.id, -1)}>-</button>
                  <span class="font-mono" style={{ minWidth: 24, textAlign: "center" }}>{qty[p.id] ?? 0}</span>
                  <button type="button" class="btn-secondary" style={{ width: 48, height: 48 }} onClick={() => setQ(p.id, 1)}>+</button>
                </div>
              </div>
            </div>
          ))}
          <button
            type="button"
            class="btn-primary"
            disabled={itens.length === 0}
            onClick={() => { setErro(""); setPasso(2); }}
          >
            Continuar · {formatBRL(subtotal)}
          </button>
        </section>
      )}

      {produtos.length > 0 && passo === 2 && (
        <section>
          <h2 style={{ fontSize: 19, fontWeight: 600 }}>Entrega ou retirada</h2>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, margin: "16px 0" }}>
            <button
              type="button"
              class="btn-secondary"
              style={tipo === "entrega" ? { borderColor: "#12663D", background: "#E3F1EA", color: "#0D4F2F" } : undefined}
              onClick={() => setTipo("entrega")}
            >
              Entrega
            </button>
            <button
              type="button"
              class="btn-secondary"
              style={tipo === "retirada" ? { borderColor: "#12663D", background: "#E3F1EA", color: "#0D4F2F" } : undefined}
              onClick={() => setTipo("retirada")}
            >
              Retirada
            </button>
          </div>
          {tipo === "entrega" && (
            <>
              <label class="label" for="endereco">Endereço de entrega</label>
              <input id="endereco" class="field" value={endereco} onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} placeholder="Rua, número, complemento" />
              <label class="label" for="bairro" style={{ marginTop: 12 }}>Bairro</label>
              <select id="bairro" class="field" value={bairro} onChange={(e) => setBairro((e.target as HTMLSelectElement).value)}>
                <option value="">Selecione</option>
                {bairros.map((b) => (
                  <option key={b.id} value={b.nome}>{b.nome} · taxa {formatBRL(b.taxa_entrega)}</option>
                ))}
              </select>
            </>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 20 }}>
            <button type="button" class="btn-secondary" onClick={() => setPasso(1)}>Voltar</button>
            <button
              type="button"
              class="btn-primary"
              onClick={() => {
                if (tipo === "entrega" && endereco.trim().length < 5) {
                  setErro("Informe o endereço de entrega.");
                  return;
                }
                setErro("");
                setPasso(3);
              }}
            >
              Continuar
            </button>
          </div>
        </section>
      )}

      {produtos.length > 0 && passo === 3 && (
        <section>
          <h2 style={{ fontSize: 19, fontWeight: 600 }}>Confirmação</h2>
          <label class="label" for="nome">Nome</label>
          <input id="nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          <label class="label" for="tel" style={{ marginTop: 12 }}>Telefone com DDD</label>
          <input
            id="tel"
            class="field"
            value={telefone}
            onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))}
            placeholder="(81) 99999-0000"
            inputMode="tel"
          />
          <label class="label" for="pag" style={{ marginTop: 12 }}>Pagamento</label>
          <select id="pag" class="field" value={pagamento} onChange={(e) => setPagamento((e.target as HTMLSelectElement).value)}>
            <option value="pix_entrega">Pix na entrega</option>
            <option value="dinheiro">Dinheiro</option>
            <option value="cartao_entrega">Cartão na entrega</option>
          </select>
          <label class="label" for="obs" style={{ marginTop: 12 }}>Observações</label>
          <input id="obs" class="field" value={obs} onInput={(e) => setObs((e.target as HTMLInputElement).value)} placeholder="Opcional" />

          <div class="card" style={{ margin: "16px 0" }}>
            {itens.map((i) => (
              <p key={i.produto.id} style={{ margin: "0 0 6px", display: "flex", justifyContent: "space-between" }}>
                <span>{i.quantidade}× {i.produto.name}</span>
                <span class="font-mono">{formatBRL(i.produto.price * i.quantidade)}</span>
              </p>
            ))}
            {taxa > 0 && (
              <p style={{ margin: "0 0 6px", display: "flex", justifyContent: "space-between", color: "#4A4640" }}>
                <span>Taxa de entrega</span>
                <span class="font-mono">{formatBRL(taxa)}</span>
              </p>
            )}
            <p style={{ margin: "8px 0 0", display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 19 }}>
              <span>Total</span>
              <span class="font-mono">{formatBRL(total)}</span>
            </p>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <button type="button" class="btn-secondary" onClick={() => setPasso(2)}>Voltar</button>
            <button type="button" class="btn-primary" disabled={enviando} onClick={confirmar}>
              {enviando ? "Enviando…" : "Confirmar pedido"}
            </button>
          </div>
        </section>
      )}
      {loja && loja.marca !== false ? <p class="marca-linha">Pedido feito com o facin</p> : null}
    </div>
  );
}
