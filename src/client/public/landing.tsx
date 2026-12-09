/** Landing do gás e água — vitrine + entrada do pedido. */
import { useEffect, useState } from "preact/hooks";
import { api, type Produto } from "../api";
import { formatBRL } from "../../shared/format";

export function Landing() {
  const [nome, setNome] = useState("Gás e Água Piloto");
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [erro, setErro] = useState("");

  useEffect(() => {
    api<{ nome: string }>("GET", "/api/public/loja")
      .then((d) => setNome(d.nome || "Gás e Água Piloto"))
      .catch(() => {});
    api<{ produtos: Produto[] }>("GET", "/api/public/produtos")
      .then((d) => setProdutos(d.produtos))
      .catch((e) => setErro(e.message));
  }, []);

  return (
    <div class="shell">
      <header style={{ padding: "24px 0 8px" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D", letterSpacing: "-0.02em" }}>facin</p>
        <h1 style={{ margin: "12px 0 8px", fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
          {nome}
        </h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 17 }}>
          Peça gás e água com entrega. Escolha os produtos, informe o endereço e confirme no celular.
        </p>
      </header>

      <a href="/pedir" class="btn-primary" style={{ margin: "20px 0" }}>
        Fazer um pedido
      </a>

      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

      <h2 style={{ fontSize: 19, margin: "28px 0 12px", fontWeight: 600 }}>Catálogo</h2>
      {produtos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum produto cadastrado ainda.</p>}
      {produtos.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{p.name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{p.description}</p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
              {formatBRL(p.price)}
            </p>
          </div>
        </div>
      ))}

      <div class="card" style={{ marginTop: 28, background: "#E3F1EA", border: "none" }}>
        <p style={{ margin: 0, fontWeight: 600 }}>Preço na tela, pagamento na entrega.</p>
        <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 15 }}>
          Pix, dinheiro ou cartão na entrega. Sem cadastro.
        </p>
      </div>

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14 }}>
        <p style={{ margin: 0 }}>gasagua.facin.app é a plataforma de pedidos e entrega para gás e água.</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
          {" · "}
          <a href="/painel" style={{ color: "#12663D" }}>Painel do dono</a>
        </p>
      </footer>
    </div>
  );
}
