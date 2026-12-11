import { useEffect, useState } from "preact/hooks";
import { api, type PlanoPainel } from "../api";
import { formatBRL } from "../../shared/format";
import { diaHojeSP, inicioDoMes } from "../lib/labels";
import { useLoad } from "../lib/use-load";
import type { Modulo } from "../modules";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

interface Rota {
  bloqueado?: boolean;
  error?: string;
  proposta?: { texto: string };
  pedidos: number;
  ticketMedio: number;
  porBairro: Array<{ bairro: string; pedidos: number; total: number }>;
  produtos: Array<{ nome: string; quantidade: number; total: number }>;
  diasDePico: Array<{ dia: string; pedidos: number }>;
}

export function RotaView({ onAuth, onIr }: { onAuth: () => void; onIr: (modulo: Modulo) => void }) {
  const plano = useLoad(() => api<PlanoPainel>("GET", "/api/owner/plano"), onAuth);
  const hoje = diaHojeSP();
  const [de, setDe] = useState(inicioDoMes(hoje));
  const [ate, setAte] = useState(hoje);
  const [consulta, setConsulta] = useState({ de: inicioDoMes(hoje), ate: hoje });
  const rota = useLoad(
    () => api<Rota>("GET", `/api/owner/rota?de=${consulta.de}&ate=${consulta.ate}`),
    onAuth,
  );
  useEffect(() => {
    rota.reload();
  }, [consulta.de, consulta.ate]);

  if (plano.data && !plano.data.recursos.rota) {
    return (
      <Screen title="Rota do mês" lede="Onde a entrega rende, o que mais sai e os dias cheios.">
        <Card>
          <p class="item-title">Resumo por período</p>
          <p class="item-body">
            Pedidos por bairro, produtos mais vendidos, ticket médio e os dias de pico.
            Serve para calibrar a taxa e ver onde a rota cresce.
          </p>
          <p class="item-meta">{plano.data.proposta.texto}</p>
          <button type="button" class="btn-primary" style={{ marginTop: 12 }} onClick={() => onIr("ajustes")}>
            Ver o plano
          </button>
        </Card>
      </Screen>
    );
  }

  const dados = rota.data?.bloqueado ? null : rota.data;
  return (
    <Screen title="Rota do mês" lede="Pedidos entregues no período. O que ainda está na rua não entra.">
      <div class="btn-row">
        <input class="field font-mono" aria-label="De" type="text" inputMode="numeric" value={de} onInput={(e) => setDe((e.target as HTMLInputElement).value)} />
        <input class="field font-mono" aria-label="Até" type="text" inputMode="numeric" value={ate} onInput={(e) => setAte((e.target as HTMLInputElement).value)} />
      </div>
      <button type="button" class="btn-secondary" onClick={() => setConsulta({ de, ate })}>Ver período</button>
      {(plano.loading || rota.loading) && !dados ? <SkeletonList rows={3} /> : null}
      {rota.erro ? <ErrorState message={rota.erro} onRetry={rota.reload} /> : null}
      {dados && dados.pedidos === 0 ? (
        <EmptyState
          mark="Rota"
          title="Nenhuma entrega neste período"
          text="Quando um pedido for marcado como entregue, ele aparece aqui por bairro e por produto."
        />
      ) : null}
      {dados && dados.pedidos > 0 ? (
        <>
          <div class="stat-grid">
            <Card>
              <p class="stat-label">Entregas</p>
              <p class="stat font-mono">{dados.pedidos}</p>
            </Card>
            <Card>
              <p class="stat-label">Ticket médio</p>
              <p class="stat font-mono">{formatBRL(Number(dados.ticketMedio ?? 0))}</p>
            </Card>
          </div>
          <Card>
            <p class="item-title">Por bairro</p>
            {dados.porBairro.map((b) => (
              <p key={b.bairro} class="row-between" style={{ margin: "8px 0 0" }}>
                <span>{b.bairro} <span class="item-meta">{b.pedidos}</span></span>
                <span class="font-mono">{formatBRL(Number(b.total ?? 0))}</span>
              </p>
            ))}
          </Card>
          <Card>
            <p class="item-title">Mais vendidos</p>
            {dados.produtos.map((p) => (
              <p key={p.nome} class="row-between" style={{ margin: "8px 0 0" }}>
                <span>{p.nome} <span class="item-meta">{p.quantidade}</span></span>
                <span class="font-mono">{formatBRL(Number(p.total ?? 0))}</span>
              </p>
            ))}
          </Card>
          <Card>
            <p class="item-title">Dias de pico</p>
            {dados.diasDePico.map((d) => (
              <p key={d.dia} class="row-between" style={{ margin: "8px 0 0" }}>
                <span class="font-mono">{d.dia.split("-").reverse().join("/")}</span>
                <span class="font-mono">{d.pedidos}</span>
              </p>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
