import { useState } from "preact/hooks";
import { api, type Produto } from "../api";
import { formatBRL } from "../../shared/format";
import { categoriaLabel } from "../lib/labels";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";
import { ProdutoForm } from "./produto-form";

export function ProdutosView({ onAuth }: { onAuth: () => void }) {
  const { data, erro, loading, reload } = useLoad(
    () => api<{ produtos: Produto[] }>("GET", "/api/owner/produtos"),
    onAuth,
  );
  const [tela, setTela] = useState<"lista" | "novo" | Produto>("lista");

  if (tela === "novo") {
    return <ProdutoForm produto={null} onBack={() => setTela("lista")} onSaved={() => { setTela("lista"); reload(); }} />;
  }
  if (tela !== "lista") {
    return <ProdutoForm produto={tela} onBack={() => setTela("lista")} onSaved={() => { setTela("lista"); reload(); }} />;
  }

  const produtos = data?.produtos ?? [];
  return (
    <Screen title="Produtos" lede="Preço, estoque e o que está à venda.">
      <button type="button" class="btn-primary" onClick={() => setTela("novo")}>Novo produto</button>
      {loading && !data ? <SkeletonList /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {!loading && !erro && produtos.length === 0 ? (
        <EmptyState
          mark="P13"
          title="Nenhum produto no depósito"
          text="Cadastre botijão, galão ou gelo para aparecer na página de pedido."
          actionLabel="Cadastrar produto"
          onAction={() => setTela("novo")}
        />
      ) : null}
      {produtos.map((p) => (
        <Card key={p.id} onClick={() => setTela(p)}>
          <div class="row-between">
            <div>
              <p class="item-title">{p.name}</p>
              <p class="item-meta">{categoriaLabel(p.category)} · estoque <span class="font-mono">{p.stock}</span></p>
            </div>
            <p class="item-price font-mono">{formatBRL(p.price)}</p>
          </div>
          {p.stock <= (p.low_stock_alert ?? 5) ? <span class="pill pill-warn">Estoque baixo</span> : null}
          {p.active === 0 ? <span class="pill">Fora de venda</span> : null}
        </Card>
      ))}
    </Screen>
  );
}
