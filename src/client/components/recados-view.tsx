import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Cliente } from "../api";
import { useLoad } from "../lib/use-load";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Field, TextArea } from "./ui/field";
import { Screen } from "./ui/screen";
import { SkeletonList } from "./ui/skeleton";

interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  status: string;
}

interface Envio {
  cliente_id: number;
  cliente_name: string;
  mensagem: string;
  whatsapp_link: string;
}

export function RecadosView({ onAuth }: { onAuth: () => void }) {
  const recados = useLoad(() => api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens"), onAuth);
  const clientes = useLoad(() => api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes"), onAuth);
  const [escrever, setEscrever] = useState(false);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("Oi, {nome}! Precisa de gás ou água?");
  const [ids, setIds] = useState<number[]>([]);
  const [erro, setErro] = useState("");
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [salvando, setSalvando] = useState(false);

  const lista = recados.data?.mensagens ?? [];
  const gente = (clientes.data?.clientes ?? []).filter((c) => !c.nao_receber_whatsapp);

  function toggle(id: number) {
    setIds((atual) => atual.includes(id) ? atual.filter((n) => n !== id) : [...atual, id]);
  }

  async function enviar() {
    setErro("");
    if (texto.trim().length < 2) {
      setErro("Escreva o recado.");
      return;
    }
    if (ids.length === 0) {
      setErro("Escolha ao menos um cliente.");
      return;
    }
    setSalvando(true);
    try {
      const res = await api<{ envios: Envio[] }>("POST", "/api/mensagens", {
        titulo: titulo.trim(),
        mensagem: texto.trim(),
        cliente_ids: ids,
      });
      setEnvios(res.envios);
      setEscrever(false);
      setIds([]);
      recados.reload();
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível guardar o recado."));
    } finally {
      setSalvando(false);
    }
  }

  if (escrever) {
    return (
      <Screen title="Novo recado" lede="Use {nome} para o primeiro nome. O envio abre no WhatsApp." onBack={() => setEscrever(false)}>
        {erro ? <p class="pill pill-err" style={{ display: "block" }}>{erro}</p> : null}
        <Field id="titulo-recado" label="Título" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        <TextArea id="texto-recado" label="Mensagem" value={texto} onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)} />
        {clientes.loading ? <SkeletonList rows={2} /> : null}
        {clientes.erro ? <ErrorState message={clientes.erro} onRetry={clientes.reload} /> : null}
        {!clientes.loading && gente.length === 0 ? (
          <EmptyState
            mark="Oi"
            title="Nenhum cliente para avisar"
            text="Quem pediu não receber WhatsApp, ou ainda não há clientes."
          />
        ) : null}
        {gente.map((c) => (
          <label key={c.id} class="check">
            <input type="checkbox" checked={ids.includes(c.id)} onChange={() => toggle(c.id)} />
            <span>{c.name}</span>
          </label>
        ))}
        <button type="button" class="btn-primary" disabled={salvando} onClick={enviar}>
          {salvando ? "Salvando…" : "Preparar WhatsApp"}
        </button>
      </Screen>
    );
  }

  return (
    <Screen title="Recados" lede="Avisos escritos por você, com o nome de cada cliente.">
      <button type="button" class="btn-primary" onClick={() => setEscrever(true)}>Escrever recado</button>
      {envios.length > 0 ? (
        <Card>
          <p class="item-title">Pronto para enviar</p>
          {envios.map((e) => (
            <a key={e.cliente_id} class="btn-secondary" style={{ marginTop: 8 }} href={e.whatsapp_link} target="_blank" rel="noreferrer">
              {e.cliente_name}
            </a>
          ))}
        </Card>
      ) : null}
      {recados.loading && !recados.data ? <SkeletonList /> : null}
      {recados.erro ? <ErrorState message={recados.erro} onRetry={recados.reload} /> : null}
      {!recados.loading && !recados.erro && lista.length === 0 ? (
        <EmptyState
          mark="Oi"
          title="Nenhum recado ainda"
          text="Escreva um aviso e escolha os clientes. O WhatsApp abre com o texto pronto."
          actionLabel="Escrever recado"
          onAction={() => setEscrever(true)}
        />
      ) : null}
      {lista.map((m) => (
        <Card key={m.id}>
          <p class="item-title">{m.titulo || "Recado"}</p>
          <p class="item-body">{m.mensagem}</p>
        </Card>
      ))}
    </Screen>
  );
}
