import { useState } from "preact/hooks";
import { api, type Pedido } from "../api";
import { formatBRL } from "../../shared/format";
import { statusClass, statusLabel } from "../lib/labels";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";
import { PedidoDetail } from "./pedido-detail";
import { PedidoNovo } from "./pedido-novo";

export function PedidosView({ onAuth, podeLancar = true }: { onAuth: () => void; podeLancar?: boolean }) {
  const { data, erro, loading, reload } = useLoad(
    () => api<{ pedidos: Pedido[] }>("GET", "/api/owner/pedidos"),
    onAuth,
  );
  const [tela, setTela] = useState<"lista" | "novo" | number>("lista");

  if (tela === "novo") {
    return <PedidoNovo onBack={() => setTela("lista")} onCreated={() => { setTela("lista"); reload(); }} onAuth={onAuth} />;
  }
  if (typeof tela === "number") {
    return <PedidoDetail id={tela} onBack={() => { setTela("lista"); reload(); }} onAuth={onAuth} />;
  }

  const pedidos = data?.pedidos ?? [];
  return (
    <Screen title="Pedidos" lede="Toque um pedido para ver o detalhe e avançar a entrega.">
      {podeLancar ? <button type="button" class="btn-primary" onClick={() => setTela("novo")}>Novo pedido</button> : null}
      {loading && !data ? <SkeletonList /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {!loading && !erro && pedidos.length === 0 ? (
        <EmptyState
          mark="PED"
          title="Nenhum pedido ainda"
          text="Quando alguém pedir pelo link, ou você lançar aqui, o pedido aparece nesta lista."
          actionLabel={podeLancar ? "Lançar pedido" : undefined}
          onAction={podeLancar ? () => setTela("novo") : undefined}
        />
      ) : null}
      {pedidos.map((p) => (
        <Card key={p.id} onClick={() => setTela(p.id)}>
          <div class="row-between">
            <div>
              <p class="item-title">{p.identifier}</p>
              <p class="item-meta">
                {p.cliente_name || "Cliente"}
                {p.nome_pedido && p.nome_pedido !== p.cliente_name ? ` (pediu como ${p.nome_pedido})` : ""}
                {p.tipo_entrega === "retirada" ? " · Retirada" : p.bairro ? ` · ${p.bairro}` : ""}
              </p>
            </div>
            <span class={statusClass(p.status)}>{statusLabel(p.status)}</span>
          </div>
          <p class="item-price font-mono">{formatBRL(p.total)}</p>
        </Card>
      ))}
    </Screen>
  );
}
