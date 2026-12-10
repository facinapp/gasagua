import { api } from "../api";
import { useLoad } from "../lib/use-load";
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

export function RetornoView({ onAuth }: { onAuth: () => void }) {
  const { data, erro, loading, reload } = useLoad(
    () => api<{ clientes: RetornoItem[]; retorno_dias: number }>("GET", "/api/retencao/voltar"),
    onAuth,
  );
  const lista = data?.clientes ?? [];
  return (
    <Screen
      title="Hora de voltar"
      lede={data ? `Quem está há ${data.retorno_dias} dias ou mais sem pedir.` : "Quem sumiu e pode receber um oi."}
    >
      {loading && !data ? <SkeletonList /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {!loading && !erro && lista.length === 0 ? (
        <EmptyState
          mark="Oi"
          title="Ninguém para chamar"
          text="Quando um cliente passar do prazo sem pedir, o nome e a mensagem aparecem aqui. O prazo mora em Ajustes."
        />
      ) : null}
      {lista.map((c) => (
        <Card key={c.cliente_id}>
          <p class="item-title">{c.cliente_name}</p>
          <p class="item-meta">{c.dias_sem_pedido} dias sem pedido</p>
          <p class="item-body">{c.mensagem}</p>
          {c.whatsapp_link ? (
            <a class="btn-secondary" href={c.whatsapp_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
