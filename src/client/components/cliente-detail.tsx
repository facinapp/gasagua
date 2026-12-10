import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Cliente } from "../api";
import { formatPhoneBR } from "../../shared/format";
import { Field } from "./ui/field";
import { Screen } from "./ui/screen";

export function ClienteDetail({
  cliente,
  onBack,
  onSaved,
}: {
  cliente: Cliente;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(cliente.name);
  const [phone, setPhone] = useState(cliente.phone);
  const [endereco, setEndereco] = useState(cliente.endereco);
  const [bairro, setBairro] = useState(cliente.bairro);
  const [semZap, setSemZap] = useState(!!cliente.nao_receber_whatsapp);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setErro("");
    if (name.trim().length < 2) {
      setErro("Informe o nome.");
      return;
    }
    setSalvando(true);
    try {
      await api("PATCH", `/api/owner/clientes/${cliente.id}`, {
        name: name.trim(),
        phone,
        endereco: endereco.trim(),
        bairro: bairro.trim(),
        nao_receber_whatsapp: semZap,
      });
      onSaved();
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível salvar o cliente."));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Screen title={cliente.name || "Cliente"} lede="Os dados valem para o próximo pedido e para o WhatsApp." onBack={onBack}>
      {erro ? <p class="pill pill-err" style={{ display: "block" }}>{erro}</p> : null}
      <Field id="nome-cli" label="Nome" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      <Field id="tel-cli" label="Telefone" inputMode="tel" value={phone} onInput={(e) => setPhone(formatPhoneBR((e.target as HTMLInputElement).value))} />
      <Field id="end-cli" label="Endereço" value={endereco} onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} />
      <Field id="bairro-cli" label="Bairro" value={bairro} onInput={(e) => setBairro((e.target as HTMLInputElement).value)} />
      <label class="check">
        <input type="checkbox" checked={semZap} onChange={(e) => setSemZap((e.target as HTMLInputElement).checked)} />
        <span>Não receber WhatsApp</span>
      </label>
      {cliente.recorrente ? <p class="pill pill-ok" style={{ display: "inline-flex" }}>Pede todo mês</p> : null}
      <button type="button" class="btn-primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando…" : "Salvar cliente"}
      </button>
    </Screen>
  );
}
