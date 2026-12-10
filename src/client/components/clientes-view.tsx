import { useState } from "preact/hooks";
import { api, type Cliente } from "../api";
import type { Modulo } from "../modules";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";
import { ClienteDetail } from "./cliente-detail";

export function ClientesView({ onAuth, onIr }: { onAuth: () => void; onIr: (modulo: Modulo) => void }) {
  const { data, erro, loading, reload } = useLoad(
    () => api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes"),
    onAuth,
  );
  const [atual, setAtual] = useState<Cliente | null>(null);

  if (atual) {
    return <ClienteDetail cliente={atual} onBack={() => setAtual(null)} onSaved={() => { setAtual(null); reload(); }} />;
  }

  const clientes = data?.clientes ?? [];
  return (
    <Screen title="Clientes" lede="Quem já pediu. Toque para corrigir endereço ou o WhatsApp.">
      {loading && !data ? <SkeletonList /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {!loading && !erro && clientes.length === 0 ? (
        <EmptyState
          mark="Oi"
          title="Nenhum cliente ainda"
          text="O cliente entra nesta lista no primeiro pedido, pelo link ou lançado aqui."
          actionLabel="Lançar pedido"
          onAction={() => onIr("pedidos")}
        />
      ) : null}
      {clientes.map((c) => (
        <Card key={c.id} onClick={() => setAtual(c)}>
          <p class="item-title">{c.name}</p>
          <p class="item-meta">{c.phone}</p>
          {(c.endereco || c.bairro) ? <p class="item-meta">{[c.endereco, c.bairro].filter(Boolean).join(", ")}</p> : null}
          <div class="pills">
            {c.recorrente ? <span class="pill pill-ok">Pede todo mês</span> : null}
            {c.nao_receber_whatsapp ? <span class="pill pill-warn">Sem WhatsApp</span> : null}
          </div>
        </Card>
      ))}
    </Screen>
  );
}
