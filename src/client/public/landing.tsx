/** Página inicial: a empresa, os preços e o caminho do pedido. */
import { api, type Loja, type Produto } from "../api";
import { formatBRL } from "../../shared/format";
import { useLoad } from "../lib/use-load";
import { LojaBloco } from "./loja-bloco";
import { Card } from "../components/ui/card";
import { ErrorState } from "../components/ui/error-state";
import { SkeletonList } from "../components/ui/skeleton";

export function Landing() {
  const loja = useLoad(() => api<Loja>("GET", "/api/public/loja"));
  const produtos = useLoad(() => api<{ produtos: Produto[] }>("GET", "/api/public/produtos"));
  const lista = produtos.data?.produtos ?? [];

  return (
    <div class="shell">
      {loja.loading && !loja.data ? <SkeletonList rows={2} /> : <LojaBloco loja={loja.data} />}
      {loja.erro ? <ErrorState message={loja.erro} onRetry={loja.reload} /> : null}

      <p class="lede" style={{ marginTop: 8 }}>
        Peça gás e água com entrega. Escolha os produtos, informe o endereço e confirme.
      </p>

      {lista.length > 0 ? (
        <a href="/pedir" class="btn-primary" style={{ marginTop: 20 }}>Fazer um pedido</a>
      ) : null}

      {produtos.loading && !produtos.data ? <SkeletonList /> : null}
      {produtos.erro ? <ErrorState message={produtos.erro} onRetry={produtos.reload} /> : null}

      {lista.length > 0 ? (
        <section style={{ marginTop: 28 }}>
          <h2 class="block-title">Produtos e preços</h2>
          <div class="stack">
            {lista.map((p) => (
              <Card key={p.id}>
                <div class="row-between">
                  <div>
                    <p class="item-title">{p.name}</p>
                    {p.description ? <p class="item-meta">{p.description}</p> : null}
                  </div>
                  <p class="item-price font-mono">{formatBRL(p.price)}</p>
                </div>
              </Card>
            ))}
          </div>
        </section>
      ) : null}

      {loja.data && loja.data.marca !== false ? <p class="marca-linha">Pedido feito com o facin</p> : null}
      <footer class="site-footer">
        <p style={{ margin: 0 }}>Pedidos e entrega de gás e água.</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade">Política de Privacidade</a>
          {" · "}
          <a href="/painel">Entrar</a>
        </p>
      </footer>
    </div>
  );
}
