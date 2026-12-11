import { api } from "../api";
import { useLoad } from "../lib/use-load";
import type { Modulo } from "../modules";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

interface RetornoItem {
  cliente_id: number;
  cliente_name: string;
  dias_sem_pedido: number;
  mensagem: string;
  whatsapp_link: string;
}

export function RetornoView({ onAuth, onIr }: { onAuth: () => void; onIr: (modulo: Modulo) => void }) {
  const { data, erro, loading, reload } = useLoad(
    () => api<{
      bloqueado?: boolean;
      error?: string;
      proposta?: { texto: string };
      clientes: RetornoItem[];
      recompra?: RetornoItem[];
      retorno_dias: number;
    }>("GET", "/api/retencao/voltar"),
    onAuth,
  );
  const lista = data?.clientes ?? [];
  const recompra = data?.recompra ?? [];
  return (
    <Screen
      title="Hora de voltar"
      lede="Quem está perto de pedir de novo, e quem sumiu."
    >
      {loading && !data ? <SkeletonList /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {data?.bloqueado ? (
        <Card>
          <p class="item-title">Recompra e hora de voltar</p>
          <p class="item-body">
            A lista de quem está perto de acabar o gás ou a água, e a de quem pedia e parou,
            com a mensagem pronta para abrir no WhatsApp.
          </p>
          <p class="item-meta">{data.proposta?.texto}</p>
          <button type="button" class="btn-primary" style={{ marginTop: 12 }} onClick={() => onIr("ajustes")}>
            Ver o plano
          </button>
        </Card>
      ) : null}
      {data && !data.bloqueado && !erro ? (
        <>
          <h2 class="block-title">Perto de pedir</h2>
          {recompra.length === 0 ? (
            <p class="item-meta">Ninguém nesta janela agora.</p>
          ) : recompra.map((c) => (
            <Card key={`r-${c.cliente_id}`}>
              <p class="item-title">{c.cliente_name}</p>
              <p class="item-meta">{c.dias_sem_pedido} dias desde a última entrega</p>
              <p class="item-body">{c.mensagem}</p>
              {c.whatsapp_link ? (
                <a class="btn-secondary" href={c.whatsapp_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
              ) : null}
            </Card>
          ))}
          <h2 class="block-title">Sem pedir há {data.retorno_dias} dias</h2>
          {lista.length === 0 ? (
            <EmptyState
              mark="Oi"
              title="Ninguém para chamar"
              text="Quando um cliente passar do prazo sem pedir, o nome e a mensagem aparecem aqui. O prazo mora em Ajustes."
            />
          ) : lista.map((c) => (
            <Card key={c.cliente_id}>
              <p class="item-title">{c.cliente_name}</p>
              <p class="item-meta">{c.dias_sem_pedido} dias sem pedido</p>
              <p class="item-body">{c.mensagem}</p>
              {c.whatsapp_link ? (
                <a class="btn-secondary" href={c.whatsapp_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
              ) : null}
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}
