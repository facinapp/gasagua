import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Produto } from "../api";
import { Field } from "./ui/field";
import { Screen } from "./ui/screen";

const VAZIO = {
  name: "",
  description: "",
  category: "gas",
  price: "",
  cost: "",
  stock: "",
  low_stock_alert: "5",
  unit: "un",
};

export function ProdutoForm({
  produto,
  onBack,
  onSaved,
}: {
  produto: Produto | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(() => produto ? {
    name: produto.name,
    description: produto.description ?? "",
    category: produto.category || "gas",
    price: String(produto.price ?? ""),
    cost: String(produto.cost ?? ""),
    stock: String(produto.stock ?? ""),
    low_stock_alert: String(produto.low_stock_alert ?? 5),
    unit: produto.unit || "un",
  } : VAZIO);
  const [ativo, setAtivo] = useState(produto ? produto.active !== 0 : true);
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [salvando, setSalvando] = useState(false);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function salvar() {
    setErro("");
    setMsg("");
    if (form.name.trim().length < 2) {
      setErro("Informe o nome do produto.");
      return;
    }
    const price = Number(form.price.replace(",", "."));
    if (!(price >= 0)) {
      setErro("Informe o preço.");
      return;
    }
    const body = {
      name: form.name.trim(),
      description: form.description.trim(),
      category: form.category,
      price,
      cost: Number(form.cost.replace(",", ".")) || 0,
      stock: Number(form.stock) || 0,
      low_stock_alert: Number(form.low_stock_alert) || 0,
      unit: form.unit.trim() || "un",
      active: ativo,
    };
    setSalvando(true);
    try {
      if (produto) await api("PATCH", `/api/owner/produtos/${produto.id}`, body);
      else await api("POST", "/api/owner/produtos", body);
      setMsg("Produto salvo.");
      onSaved();
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível salvar o produto."));
    } finally {
      setSalvando(false);
    }
  }

  async function ajustar(delta: number) {
    if (!produto) return;
    setErro("");
    try {
      await api("POST", `/api/owner/produtos/${produto.id}/estoque`, { delta });
      setMsg(delta > 0 ? "Entrada lançada no estoque." : "Saída lançada no estoque.");
      onSaved();
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível ajustar o estoque."));
    }
  }

  return (
    <Screen title={produto ? "Editar produto" : "Novo produto"} onBack={onBack}>
      {erro ? <p class="pill pill-err" style={{ display: "block" }}>{erro}</p> : null}
      {msg ? <p class="pill pill-ok" style={{ display: "block" }}>{msg}</p> : null}
      <Field id="nome-prod" label="Nome" value={form.name} onInput={(e) => set("name", (e.target as HTMLInputElement).value)} />
      <Field id="desc-prod" label="Descrição" value={form.description} onInput={(e) => set("description", (e.target as HTMLInputElement).value)} />
      <div class="field-block">
        <label class="label" for="cat-prod">Tipo</label>
        <select id="cat-prod" class="field" value={form.category} onChange={(e) => set("category", (e.target as HTMLSelectElement).value)}>
          <option value="gas">Gás</option>
          <option value="agua">Água</option>
          <option value="gelo">Gelo</option>
        </select>
      </div>
      <Field id="preco-prod" label="Preço" inputMode="decimal" class="field font-mono" value={form.price} onInput={(e) => set("price", (e.target as HTMLInputElement).value)} />
      <Field id="custo-prod" label="Custo" inputMode="decimal" value={form.cost} onInput={(e) => set("cost", (e.target as HTMLInputElement).value)} />
      <Field id="estoque-prod" label="Estoque" inputMode="numeric" value={form.stock} onInput={(e) => set("stock", (e.target as HTMLInputElement).value)} />
      <Field id="alerta-prod" label="Avisar quando chegar a" inputMode="numeric" value={form.low_stock_alert} onInput={(e) => set("low_stock_alert", (e.target as HTMLInputElement).value)} />
      <Field id="un-prod" label="Unidade" value={form.unit} onInput={(e) => set("unit", (e.target as HTMLInputElement).value)} />
      <label class="check">
        <input type="checkbox" checked={ativo} onChange={(e) => setAtivo((e.target as HTMLInputElement).checked)} />
        <span>Produto à venda</span>
      </label>
      <button type="button" class="btn-primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando…" : "Salvar produto"}
      </button>
      {produto ? (
        <div class="btn-row">
          <button type="button" class="btn-secondary" onClick={() => ajustar(-1)}>Tirar 1</button>
          <button type="button" class="btn-secondary" onClick={() => ajustar(1)}>Pôr 1</button>
        </div>
      ) : null}
    </Screen>
  );
}
