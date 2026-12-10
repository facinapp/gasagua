import { useEffect } from "preact/hooks";
import { api, type Produto, type Resumo } from "../api";
import { formatBRL } from "../../shared/format";
import type { Modulo } from "../modules";
import { dataPorExtenso, statusLabel } from "../lib/labels";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

export function HojeView({
  onShopName,
  onIr,
  onAuth,
}: {
  onShopName: (nome: string) => void;
  onIr: (modulo: Modulo) => void;
  onAuth: () => void;
}) {
  const { data, erro, loading, reload } = useLoad(
    () => api<Resumo>("GET", "/api/owner/resumo"),
    onAuth,
  );

  useEffect(() => {
    if (data?.shopName) onShopName(String(data.shopName));
  }, [data?.shopName]);

  return (
    <Screen title="Hoje" lede={dataPorExtenso()}>
      {loading && !data ? <SkeletonList rows={3} /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {data && !erro ? (
        <>
          <div class="stat-grid">
            <Card>
              <p class="stat-label">Pedidos</p>
              <p class="stat font-mono">{data.total_pedidos ?? 0}</p>
            </Card>
            <Card>
              <p class="stat-label">Caixa</p>
              <p class="stat font-mono">{formatBRL(Number(data.caixa?.saldo ?? 0))}</p>
            </Card>
          </div>
          {data.por_status && Object.keys(data.por_status).length > 0 ? (
            <Card>
              {Object.entries(data.por_status).map(([status, qtd]) => (
                <p key={status} class="row-between" style={{ margin: "6px 0" }}>
                  <span>{statusLabel(status)}</span>
                  <span class="font-mono">{qtd}</span>
                </p>
              ))}
            </Card>
          ) : null}
          {Array.isArray(data.estoque_baixo) && data.estoque_baixo.length > 0 ? (
            <Card tone="warn">
              <p class="item-title">Estoque baixo</p>
              {(data.estoque_baixo as Produto[]).map((p) => (
                <p key={p.id} class="item-meta">{p.name}: <span class="font-mono">{p.stock}</span></p>
              ))}
              <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={() => onIr("produtos")}>
                Ver produtos
              </button>
            </Card>
          ) : null}
          <button type="button" class="btn-primary" onClick={() => onIr("pedidos")}>Ver pedidos</button>
          <a class="btn-secondary" href="/pedir">Página de pedido</a>
        </>
      ) : null}
    </Screen>
  );
}
