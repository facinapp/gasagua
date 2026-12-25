import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Pedido, type PedidoItem } from "../api";
import { formatBRL } from "../../shared/format";
import { formaLabel, NEXT_STATUS, statusClass, statusLabel } from "../lib/labels";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

export function PedidoDetail({
  id,
  onBack,
  onAuth,
}: {
  id: number;
  onBack: () => void;
  onAuth: () => void;
}) {
  const { data, erro, loading, reload } = useLoad(
    () => api<{ pedido: Pedido; itens: PedidoItem[] }>("GET", `/api/owner/pedidos/${id}`),
    onAuth,
  );
  const [acaoErro, setAcaoErro] = useState("");
  const [aguarde, setAguarde] = useState(false);

  async function mudar(status: string, forma?: string) {
    setAcaoErro("");
    setAguarde(true);
    try {
      const body: Record<string, unknown> = { status };
      if (status === "entregue") body.forma_pagamento = forma || data?.pedido.forma_pagamento || "dinheiro";
      await api("PATCH", `/api/owner/pedidos/${id}/status`, body);
      reload();
    } catch (err) {
      setAcaoErro(mensagemDeErro(err, "Não foi possível atualizar o pedido."));
    } finally {
      setAguarde(false);
    }
  }

  const pedido = data?.pedido;
  const proximo = pedido ? NEXT_STATUS[pedido.status] : "";

  return (
    <Screen title={pedido?.identifier || "Pedido"} onBack={onBack}>
      {loading && !data ? <SkeletonList rows={2} /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {acaoErro ? <p class="pill pill-err" style={{ display: "block" }}>{acaoErro}</p> : null}
      {pedido ? (
        <>
          <Card>
            <div class="row-between">
              <div>
                <p class="item-title">{pedido.cliente_name || "Cliente"}</p>
                <p class="item-meta">{pedido.cliente_phone}</p>
                {pedido.nome_pedido && pedido.nome_pedido !== pedido.cliente_name ? (
                  <p class="item-meta">Pediu como “{pedido.nome_pedido}”, diferente da ficha deste telefone. Confirme antes de sair.</p>
                ) : null}
              </div>
              <span class={statusClass(pedido.status)}>{statusLabel(pedido.status)}</span>
            </div>
            <p class="item-price font-mono">{formatBRL(pedido.total)}</p>
            <p class="item-meta">
              {pedido.tipo_entrega === "retirada"
                ? "Retirada"
                : `Entrega${pedido.endereco ? `: ${pedido.endereco}` : ""}${pedido.bairro ? `, ${pedido.bairro}` : ""}`}
            </p>
            {pedido.forma_pagamento ? <p class="item-meta">{formaLabel(pedido.forma_pagamento)}</p> : null}
            {pedido.observacoes ? <p class="item-meta">{pedido.observacoes}</p> : null}
          </Card>
          {(data?.itens.length ?? 0) > 0 ? (
            <Card>
              {data?.itens.map((item) => (
                <p key={item.id} class="row-between" style={{ margin: "6px 0" }}>
                  <span>{item.quantidade}× {item.produto_name || "Item"}</span>
                  <span class="font-mono">{formatBRL(item.preco_unitario * item.quantidade)}</span>
                </p>
              ))}
            </Card>
          ) : null}
          {proximo ? (
            <button type="button" class="btn-primary" disabled={aguarde} onClick={() => mudar(proximo)}>
              {statusLabel(proximo)}
            </button>
          ) : null}
          {pedido.status !== "cancelado" && pedido.status !== "entregue" ? (
            <button type="button" class="btn-secondary" disabled={aguarde} onClick={() => mudar("cancelado")}>
              Cancelar pedido
            </button>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
