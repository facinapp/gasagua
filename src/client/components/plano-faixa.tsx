import { api, type PlanoPainel } from "../api";
import { useLoad } from "../lib/use-load";

/** Uso do mês, teto e o aviso de 72 horas. Sempre visível no painel. */
export function PlanoFaixa({ onAuth }: { onAuth: () => void }) {
  const { data } = useLoad(() => api<PlanoPainel>("GET", "/api/owner/plano"), onAuth);
  if (!data) return null;
  const tom = data.bloqueiaNovosPedidos ? "block" : data.emCarencia ? "warn" : "ok";
  const pct = data.teto ? Math.min(100, Math.round((data.pedidosEntregues / data.teto) * 100)) : 100;
  return (
    <section class={`plano-faixa plano-${tom}`} aria-live="polite">
      <p class="plano-kicker">{data.plano === "pago" ? "Plano pago" : "Plano grátis"}</p>
      {data.plano === "pago" ? (
        <p class="plano-texto">
          <strong class="font-mono">{data.pedidosEntregues}</strong> pedidos entregues neste mês, sem teto.
        </p>
      ) : (
        <p class="plano-texto">
          <strong class="font-mono">{data.pedidosEntregues}</strong> de {data.teto} pedidos entregues neste mês.
        </p>
      )}
      {data.teto ? (
        <div class="meter" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {data.emCarencia ? (
        <p class="plano-texto">
          A rota chegou no teto. Até {data.carenciaAteTexto} os pedidos novos continuam entrando.
          Depois disso, pedido novo fica pausado até o mês virar ou até o plano pago.
          O que já está em rota segue, e o caixa continua aberto.
        </p>
      ) : null}
      {data.bloqueiaNovosPedidos ? (
        <p class="plano-texto">
          Pedido novo está pausado neste mês. O aviso de 72 horas terminou.
          Pedido em preparo ou em rota segue até a entrega. O histórico e o caixa continuam abertos.
        </p>
      ) : null}
    </section>
  );
}
