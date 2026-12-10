import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Bairro } from "../api";
import { Field } from "./ui/field";
import { Screen } from "./ui/screen";

export function BairroForm({
  bairro,
  onBack,
  onSaved,
}: {
  bairro: Bairro | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [nome, setNome] = useState(bairro?.nome ?? "");
  const [taxa, setTaxa] = useState(bairro ? String(bairro.taxa_entrega) : "");
  const [ativo, setAtivo] = useState(bairro ? bairro.ativo !== 0 : true);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setErro("");
    if (nome.trim().length < 2) {
      setErro("Informe o nome do bairro.");
      return;
    }
    const taxaNum = Number(taxa.replace(",", ".")) || 0;
    setSalvando(true);
    try {
      if (bairro) {
        await api("PATCH", `/api/owner/bairros/${bairro.id}`, { nome: nome.trim(), taxa_entrega: taxaNum, ativo });
      } else {
        await api("POST", "/api/owner/bairros", { nome: nome.trim(), taxa_entrega: taxaNum });
      }
      onSaved();
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível salvar o bairro."));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Screen title={bairro ? "Editar bairro" : "Novo bairro"} lede="A taxa entra no total quando a entrega é neste bairro." onBack={onBack}>
      {erro ? <p class="pill pill-err" style={{ display: "block" }}>{erro}</p> : null}
      <Field id="nome-bairro" label="Bairro" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
      <Field id="taxa-bairro" label="Taxa de entrega" inputMode="decimal" value={taxa} onInput={(e) => setTaxa((e.target as HTMLInputElement).value)} />
      {bairro ? (
        <label class="check">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo((e.target as HTMLInputElement).checked)} />
          <span>Entrega neste bairro</span>
        </label>
      ) : null}
      <button type="button" class="btn-primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando…" : "Salvar bairro"}
      </button>
    </Screen>
  );
}
