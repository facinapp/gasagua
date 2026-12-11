/**
 * Mensagens por WhatsApp — disparo manual via wa.me, sem API paga.
 *
 * O facin NÃO envia sozinho: o dono toca "Enviar no WhatsApp" e o WhatsApp
 * abre no celular dele, com a mensagem pronta.
 */
import { digitsOnly } from "./format.ts";

export function primeiroNome(nome: string): string {
  return (nome ?? "").trim().split(/\s+/)[0] ?? "";
}

export function renderMensagem(template: string, nome: string): string {
  return (template ?? "").replace(/\{nome\}/g, primeiroNome(nome));
}

export function normalizePhoneWaMe(phone: string): string {
  const d = digitsOnly(phone);
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length === 12 || d.length === 13) return d.startsWith("55") ? d : "";
  return "";
}

export function waMeLink(phone: string, message: string): string {
  const digits = normalizePhoneWaMe(phone);
  if (!digits) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function formatDataBR(dateISO: string): string {
  const [y, m, d] = (dateISO ?? "").split("-");
  return d && m && y ? `${d}/${m}/${y}` : dateISO;
}

/** Confirmação do pedido (dono -> cliente), 1 toque no painel. */
export function confirmacaoPedidoMessage(opts: {
  shopName: string;
  clientName: string;
  identifier: string;
  total: string;
  tipoEntrega: string;
}): string {
  const entrega = opts.tipoEntrega === "retirada" ? "para retirada" : "com entrega";
  return (
    `Oi, ${primeiroNome(opts.clientName)}! Aqui é da ${opts.shopName}. ` +
    `Seu pedido ${opts.identifier} (${opts.total}) ${entrega} foi recebido. ` +
    `Qualquer coisa, responde aqui.`
  );
}

/** Aviso de saída para entrega. */
export function saidaEntregaMessage(opts: {
  shopName: string;
  clientName: string;
  identifier: string;
}): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}! Aqui é da ${opts.shopName}. ` +
    `Seu pedido ${opts.identifier} saiu para entrega. Em breve chega aí.`
  );
}

/** Quem está perto de pedir de novo (gás ou água acabando). */
export function recompraMessage(opts: {
  shopName: string;
  clientName: string;
}): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}! Aqui é da ${opts.shopName}. ` +
    `O gás ou a água deve estar acabando. Quer que eu separe o próximo pedido?`
  );
}

/** Mensagem de retorno para quem não pede há um tempo. */
export function retornoMessage(opts: {
  shopName: string;
  clientName: string;
  diasSemPedido: number;
}): string {
  const dias = opts.diasSemPedido >= 30
    ? `faz ${Math.round(opts.diasSemPedido / 30)} ${Math.round(opts.diasSemPedido / 30) === 1 ? "mês" : "meses"}`
    : `faz ${opts.diasSemPedido} dias`;
  return (
    `Oi, ${primeiroNome(opts.clientName)}! Aqui é da ${opts.shopName}. ${dias.charAt(0).toUpperCase()}${dias.slice(1)} que você não pede. ` +
    `Precisa de gás ou água essa semana?`
  );
}
