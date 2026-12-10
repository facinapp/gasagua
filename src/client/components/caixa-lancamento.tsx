import { useState } from "preact/hooks";
import { api, mensagemDeErro } from "../api";
import { Field } from "./ui/field";
import { Screen } from "./ui/screen";

export function CaixaLancamento({ onBack, onSaved }: { onBack: () => void; onSaved: () => void }) {
  const [tipo, setTipo] = useState<"entrada" | "saida">("saida");
  const [valor, setValor] = useState("");
  const [forma, setForma] = useState("dinheiro");
  const [descricao, setDescricao] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setErro("");
    const n = Number(valor.replace(",", "."));
    if (!(n > 0)) {
      setErro("Informe um valor maior que zero.");
      return;
    }
    setSalvando(true);
    try {
      await api("POST", "/api/owner/caixa", {
        tipo,
        valor: n,
        forma_pagamento: forma,
        descricao: descricao.trim(),
      });
      onSaved();
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível lançar no caixa."));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Screen title="Lançamento" lede="Entrada ou saída que não veio de um pedido." onBack={onBack}>
      {erro ? <p class="pill pill-err" style={{ display: "block" }}>{erro}</p> : null}
      <div class="segment">
        <button type="button" class={tipo === "entrada" ? "active" : ""} onClick={() => setTipo("entrada")}>Entrada</button>
        <button type="button" class={tipo === "saida" ? "active" : ""} onClick={() => setTipo("saida")}>Saída</button>
      </div>
      <Field id="valor-caixa" label="Valor" inputMode="decimal" value={valor} onInput={(e) => setValor((e.target as HTMLInputElement).value)} />
      <div class="field-block">
        <label class="label" for="forma-caixa">Forma</label>
        <select id="forma-caixa" class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
          <option value="dinheiro">Dinheiro</option>
          <option value="pix_entrega">Pix</option>
          <option value="cartao_entrega">Cartão</option>
        </select>
      </div>
      <Field id="desc-caixa" label="Descrição" value={descricao} onInput={(e) => setDescricao((e.target as HTMLInputElement).value)} />
      <button type="button" class="btn-primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando…" : "Lançar no caixa"}
      </button>
    </Screen>
  );
}
