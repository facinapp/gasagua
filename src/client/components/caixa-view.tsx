import { useEffect, useState } from "preact/hooks";
import { api, type Caixa, type PlanoPainel } from "../api";
import { formatBRL } from "../../shared/format";
import { formaLabel } from "../lib/labels";
import { useLoad } from "../lib/use-load";
import { CaixaLancamento } from "./caixa-lancamento";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

export function CaixaView({ onAuth }: { onAuth: () => void }) {
  const plano = useLoad(() => api<PlanoPainel>("GET", "/api/owner/plano"), onAuth);
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [qs, setQs] = useState("");
  const { data, erro, loading, reload } = useLoad(
    () => api<Caixa & { bloqueado?: boolean; error?: string }>(
      "GET",
      qs ? `/api/owner/caixa?${qs}` : "/api/owner/caixa",
    ),
    onAuth,
  );
  useEffect(() => { reload(); }, [qs]);
  const [novo, setNovo] = useState(false);
  if (novo) {
    return <CaixaLancamento onBack={() => setNovo(false)} onSaved={() => { setNovo(false); reload(); }} />;
  }

  const movimentos = data?.movimentos ?? [];
  return (
    <Screen title="Caixa" lede="O que entrou e saiu hoje, com os pedidos entregues.">
      {plano.data?.recursos.caixaPeriodo ? (
        <>
          <div class="btn-row">
            <input class="field font-mono" aria-label="De" placeholder="AAAA-MM-DD" value={de} onInput={(e) => setDe((e.target as HTMLInputElement).value)} />
            <input class="field font-mono" aria-label="Até" placeholder="AAAA-MM-DD" value={ate} onInput={(e) => setAte((e.target as HTMLInputElement).value)} />
          </div>
          <button type="button" class="btn-secondary" onClick={() => setQs(`de=${de}&ate=${ate}`)}>Ver período</button>
        </>
      ) : (
        <p class="item-meta">O fechamento de vários dias faz parte do plano pago. Hoje continua aqui.</p>
      )}
      <button type="button" class="btn-primary" onClick={() => setNovo(true)}>Lançar no caixa</button>
      {data?.bloqueado ? <p class="pill pill-warn" style={{ display: "block" }}>{data.error}</p> : null}
      {loading && !data ? <SkeletonList rows={2} /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {data && !erro && !data.bloqueado ? (
        <>
          <Card>
            <p class="stat-label">Saldo</p>
            <p class="stat font-mono">{formatBRL(Number(data.saldo ?? 0))}</p>
            <p class="item-meta">Entradas <span class="font-mono">{formatBRL(Number(data.total_entradas ?? 0))}</span></p>
            <p class="item-meta">Saídas <span class="font-mono">{formatBRL(Number(data.total_saidas ?? 0))}</span></p>
            <p class="item-meta">Pedidos entregues <span class="font-mono">{data.pedidos_entregues ?? 0}</span></p>
          </Card>
          {data.por_forma && Object.keys(data.por_forma).length > 0 ? (
            <Card>
              {Object.entries(data.por_forma).map(([forma, valor]) => (
                <p key={forma} class="row-between" style={{ margin: "6px 0" }}>
                  <span>{formaLabel(forma)}</span>
                  <span class="font-mono">{formatBRL(Number(valor))}</span>
                </p>
              ))}
            </Card>
          ) : null}
          {movimentos.length === 0 ? (
            <EmptyState
              mark="R$"
              title="Nenhum lançamento avulso"
              text="Combustível, troco e outras saídas do dia ficam registrados aqui."
              actionLabel="Lançar agora"
              onAction={() => setNovo(true)}
            />
          ) : movimentos.map((m) => (
            <Card key={m.id}>
              <div class="row-between">
                <div>
                  <p class="item-title">{m.descricao || (m.tipo === "saida" ? "Saída" : "Entrada")}</p>
                  <p class="item-meta">{formaLabel(m.forma_pagamento)}</p>
                </div>
                <p class="item-price font-mono">{m.tipo === "saida" ? "−" : "+"}{formatBRL(m.valor)}</p>
              </div>
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}
