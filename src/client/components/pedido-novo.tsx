import { useMemo, useState } from "preact/hooks";
import { api, mensagemDeErro, type Bairro, type Produto } from "../api";
import { formatBRL, formatPhoneBR, isValidPhoneBR } from "../../shared/format";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Field } from "./ui/field";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

export function PedidoNovo({ onBack, onCreated, onAuth }: {
  onBack: () => void;
  onCreated: () => void;
  onAuth: () => void;
}) {
  const produtos = useLoad(() => api<{ produtos: Produto[] }>("GET", "/api/owner/produtos"), onAuth);
  const bairros = useLoad(() => api<{ bairros: Bairro[] }>("GET", "/api/owner/bairros"), onAuth);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [tipo, setTipo] = useState<"entrega" | "retirada">("entrega");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState("");
  const [pagamento, setPagamento] = useState("dinheiro");
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  const lista = produtos.data?.produtos.filter((p) => p.active !== 0) ?? [];
  const itens = useMemo(
    () => lista.filter((p) => (qty[p.id] ?? 0) > 0),
    [lista, qty],
  );
  const taxa = tipo === "entrega"
    ? bairros.data?.bairros.find((b) => b.nome === bairro)?.taxa_entrega ?? 0
    : 0;
  const total = itens.reduce((acc, p) => acc + p.price * (qty[p.id] ?? 0), 0) + taxa;

  async function salvar() {
    setErro("");
    if (nome.trim().length < 2) {
      setErro("Informe o nome de quem recebe.");
      return;
    }
    if (!isValidPhoneBR(telefone)) {
      setErro("Informe o telefone com DDD.");
      return;
    }
    if (tipo === "entrega" && endereco.trim().length < 5) {
      setErro("Informe o endereço de entrega.");
      return;
    }
    if (itens.length === 0) {
      setErro("Escolha ao menos um produto.");
      return;
    }
    setEnviando(true);
    try {
      await api("POST", "/api/owner/pedidos", {
        nome: nome.trim(),
        telefone,
        tipo_entrega: tipo,
        endereco: tipo === "entrega" ? endereco.trim() : "",
        bairro: tipo === "entrega" ? bairro : "",
        forma_pagamento: pagamento,
        observacoes: obs,
        itens: itens.map((p) => ({ produto_id: p.id, quantidade: qty[p.id] })),
      });
      onCreated();
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível lançar o pedido."));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Screen title="Novo pedido" lede="Lançamento feito aqui na empresa." onBack={onBack}>
      {produtos.loading ? <SkeletonList rows={3} /> : null}
      {produtos.erro ? <ErrorState message={produtos.erro} onRetry={produtos.reload} /> : null}
      {!produtos.loading && !produtos.erro && lista.length === 0 ? (
        <EmptyState
          mark="P13"
          title="Nenhum produto ativo"
          text="Cadastre um produto antes de lançar o pedido."
          actionLabel="Voltar"
          onAction={onBack}
        />
      ) : null}
      {lista.length > 0 ? (
        <>
          {lista.map((p) => (
            <Card key={p.id}>
              <div class="row-between">
                <div>
                  <p class="item-title">{p.name}</p>
                  <p class="item-price font-mono">{formatBRL(p.price)}</p>
                </div>
                <div class="qty">
                  <button type="button" class="qty-btn" onClick={() => setQty((q) => ({ ...q, [p.id]: Math.max(0, (q[p.id] ?? 0) - 1) }))}>−</button>
                  <span class="font-mono">{qty[p.id] ?? 0}</span>
                  <button type="button" class="qty-btn" onClick={() => setQty((q) => ({ ...q, [p.id]: (q[p.id] ?? 0) + 1 }))}>+</button>
                </div>
              </div>
            </Card>
          ))}
          <div class="segment">
            <button type="button" class={tipo === "entrega" ? "active" : ""} onClick={() => setTipo("entrega")}>Entrega</button>
            <button type="button" class={tipo === "retirada" ? "active" : ""} onClick={() => setTipo("retirada")}>Retirada</button>
          </div>
          <Field id="nome-pedido" label="Nome" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          <Field id="tel-pedido" label="Telefone com DDD" inputMode="tel" value={telefone} onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))} />
          {tipo === "entrega" ? (
            <>
              <Field id="end-pedido" label="Endereço" value={endereco} onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} />
              <div class="field-block">
                <label class="label" for="bairro-pedido">Bairro</label>
                <select id="bairro-pedido" class="field" value={bairro} onChange={(e) => setBairro((e.target as HTMLSelectElement).value)}>
                  <option value="">Sem bairro na lista</option>
                  {(bairros.data?.bairros ?? []).filter((b) => b.ativo !== 0).map((b) => (
                    <option key={b.id} value={b.nome}>{b.nome} · taxa {formatBRL(b.taxa_entrega)}</option>
                  ))}
                </select>
              </div>
            </>
          ) : null}
          <div class="field-block">
            <label class="label" for="pag-pedido">Pagamento</label>
            <select id="pag-pedido" class="field" value={pagamento} onChange={(e) => setPagamento((e.target as HTMLSelectElement).value)}>
              <option value="dinheiro">Dinheiro</option>
              <option value="pix_entrega">Pix na entrega</option>
              <option value="cartao_entrega">Cartão na entrega</option>
            </select>
          </div>
          <Field id="obs-pedido" label="Observação" value={obs} onInput={(e) => setObs((e.target as HTMLInputElement).value)} />
          <p class="row-between item-title"><span>Total</span><span class="font-mono">{formatBRL(total)}</span></p>
          {erro ? <p class="pill pill-err" style={{ display: "block" }}>{erro}</p> : null}
          <button type="button" class="btn-primary" disabled={enviando} onClick={salvar}>
            {enviando ? "Salvando…" : "Lançar pedido"}
          </button>
        </>
      ) : null}
    </Screen>
  );
}
