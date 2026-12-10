import { useState } from "preact/hooks";
import { api, mensagemDeErro, type FilaItem } from "../api";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

export function WhatsappView({ onAuth }: { onAuth: () => void }) {
  const { data, erro, loading, reload } = useLoad(
    () => api<{ fila: FilaItem[] }>("GET", "/api/lembretes/fila"),
    onAuth,
  );
  const [acaoErro, setAcaoErro] = useState("");

  async function marcar(id: number) {
    setAcaoErro("");
    try {
      await api("POST", `/api/lembretes/fila/${id}/enviado`);
      reload();
    } catch (err) {
      setAcaoErro(mensagemDeErro(err, "Não foi possível marcar como enviado."));
    }
  }

  const fila = data?.fila ?? [];
  return (
    <Screen title="WhatsApp" lede="A fila abre no seu celular. Nada é enviado sozinho.">
      {loading && !data ? <SkeletonList /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {acaoErro ? <p class="pill pill-err" style={{ display: "block" }}>{acaoErro}</p> : null}
      {!loading && !erro && fila.length === 0 ? (
        <EmptyState
          mark="Oi"
          title="Nada na fila"
          text="Quando entra um pedido de quem aceita WhatsApp, a mensagem fica aqui pronta para você tocar e enviar."
        />
      ) : null}
      {fila.map((item) => (
        <Card key={item.id}>
          <p class="item-title">{item.cliente_name}</p>
          <p class="item-meta">{item.identifier} · {item.tipo === "saida_entrega" ? "Saiu para entrega" : "Pedido recebido"}</p>
          <p class="item-body">{item.mensagem}</p>
          <div class="btn-row">
            {item.whatsapp_link ? (
              <a class="btn-primary" href={item.whatsapp_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
            ) : <span class="item-meta">Telefone sem DDD</span>}
            <button type="button" class="btn-secondary" onClick={() => marcar(item.id)}>Marcar enviado</button>
          </div>
        </Card>
      ))}
    </Screen>
  );
}
