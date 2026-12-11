import { useState } from "preact/hooks";
import { api, type Bairro, type PlanoPainel } from "../api";
import { formatBRL } from "../../shared/format";
import { useLoad } from "../lib/use-load";
import { BairroForm } from "./bairro-form";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

export function BairrosView({ onAuth }: { onAuth: () => void }) {
  const { data, erro, loading, reload } = useLoad(
    () => api<{ bairros: Bairro[] }>("GET", "/api/owner/bairros"),
    onAuth,
  );
  const plano = useLoad(() => api<PlanoPainel>("GET", "/api/owner/plano"), onAuth);
  const [tela, setTela] = useState<"lista" | "novo" | Bairro>("lista");

  if (tela === "novo") {
    return <BairroForm bairro={null} onBack={() => setTela("lista")} onSaved={() => { setTela("lista"); reload(); }} />;
  }
  if (tela !== "lista") {
    return <BairroForm bairro={tela} onBack={() => setTela("lista")} onSaved={() => { setTela("lista"); reload(); }} />;
  }

  const bairros = data?.bairros ?? [];
  const limite = plano.data?.bairros.limite;
  const noTeto = limite != null && (plano.data?.bairros.usados ?? 0) >= limite;
  const lede = limite == null
    ? "Área sem teto. A taxa de cada bairro continua livre."
    : `${plano.data?.bairros.usados ?? bairros.length} de ${limite} bairros no plano grátis.`;
  return (
    <Screen title="Bairros" lede={lede}>
      {noTeto ? (
        <Card>
          <p class="item-title">Área no teto</p>
          <p class="item-meta">O plano pago libera bairro novo, sem pacote avulso. A ativação é manual e ainda não cobra. Os bairros que já existem continuam editáveis.</p>
        </Card>
      ) : (
        <button type="button" class="btn-primary" onClick={() => setTela("novo")}>Novo bairro</button>
      )}
      {loading && !data ? <SkeletonList /> : null}
      {erro ? <ErrorState message={erro} onRetry={reload} /> : null}
      {!loading && !erro && bairros.length === 0 ? (
        <EmptyState
          mark="Rua"
          title="Nenhum bairro com entrega"
          text="Cadastre os bairros e a taxa. Sem isso, a entrega sai sem taxa."
          actionLabel="Cadastrar bairro"
          onAction={() => setTela("novo")}
        />
      ) : null}
      {bairros.map((b) => (
        <Card key={b.id} onClick={() => setTela(b)}>
          <div class="row-between">
            <div>
              <p class="item-title">{b.nome}</p>
              {b.ativo === 0 ? <span class="pill">Pausado</span> : null}
            </div>
            <p class="item-price font-mono">{formatBRL(b.taxa_entrega)}</p>
          </div>
        </Card>
      ))}
    </Screen>
  );
}
