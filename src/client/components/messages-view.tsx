/** Fila de WhatsApp + Hora de voltar + mensagem manual. */
import { useEffect, useState } from "preact/hooks";
import { api, type FilaItem } from "../api";

interface RetornoItem {
  cliente_id: number;
  cliente_name: string;
  dias_sem_pedido: number;
  mensagem: string;
  whatsapp_link: string;
}

export function MessagesView() {
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [voltar, setVoltar] = useState<RetornoItem[]>([]);
  const [template, setTemplate] = useState("Oi, {nome}! Precisa de gás ou água?");
  const [erro, setErro] = useState("");

  async function load() {
    try {
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes/fila");
      setFila(f.fila);
      const r = await api<{ clientes: RetornoItem[] }>("GET", "/api/retencao/voltar");
      setVoltar(r.clientes);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar.");
    }
  }

  useEffect(() => { load(); }, []);

  async function marcarEnviado(id: number) {
    await api("POST", `/api/lembretes/fila/${id}/enviado`);
    await load();
  }

  return (
    <div>
      <h2 style={{ fontSize: 19, fontWeight: 600 }}>Mensagens</h2>
      {erro && <p class="pill pill-err" style={{ display: "block" }}>{erro}</p>}

      <h3 style={{ fontSize: 16, fontWeight: 600, marginTop: 16 }}>Fila de hoje</h3>
      {fila.length === 0 && <p style={{ color: "#57534C" }}>Nada pendente.</p>}
      {fila.map((item) => (
        <div key={item.id} class="card" style={{ marginBottom: 10 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{item.cliente_name} · {item.identifier}</p>
          <p style={{ margin: "4px 0", color: "#57534C", fontSize: 13 }}>
            {item.tipo === "saida_entrega" ? "Saída para entrega" : "Confirmação"}
          </p>
          <p style={{ margin: "8px 0", fontSize: 14 }}>{item.mensagem}</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <a class="btn-primary" href={item.whatsapp_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
            <button type="button" class="btn-secondary" onClick={() => marcarEnviado(item.id)}>Marcar enviado</button>
          </div>
        </div>
      ))}

      <h3 style={{ fontSize: 16, fontWeight: 600, marginTop: 24 }}>Hora de voltar</h3>
      {voltar.length === 0 && <p style={{ color: "#57534C" }}>Nenhum cliente parado.</p>}
      {voltar.map((c) => (
        <div key={c.cliente_id} class="card" style={{ marginBottom: 10 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{c.cliente_name}</p>
          <p style={{ margin: "4px 0", color: "#57534C", fontSize: 13 }}>{c.dias_sem_pedido} dias sem pedido</p>
          <a class="btn-secondary" href={c.whatsapp_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
        </div>
      ))}

      <h3 style={{ fontSize: 16, fontWeight: 600, marginTop: 24 }}>Mensagem com {"{nome}"}</h3>
      <textarea
        class="field"
        style={{ height: 100, padding: 12, resize: "vertical" }}
        value={template}
        onInput={(e) => setTemplate((e.target as HTMLTextAreaElement).value)}
      />
      <p style={{ color: "#57534C", fontSize: 13 }}>
        Use no painel de clientes: toque em um cliente e envie com o nome preenchido.
      </p>
    </div>
  );
}
