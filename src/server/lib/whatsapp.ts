/**
 * Mensagens de WhatsApp — só texto pronto + link wa.me.
 *
 * REGRA PERMANENTE: não há envio automático. O app monta a mensagem e
 * abre o wa.me no WhatsApp do celular do dono.
 */
import { digitsOnly } from "../../shared/format.ts";
import {
  confirmacaoPedidoMessage,
  saidaEntregaMessage,
  retornoMessage,
  waMeLink as sharedWaMe,
} from "../../shared/mensagens.ts";

export function waMeLink(phone: string, message: string): string {
  return sharedWaMe(phone, message);
}

export { confirmacaoPedidoMessage, saidaEntregaMessage, retornoMessage };

/** Link wa.me bruto a partir de dígitos (compat). */
export function waMeFromDigits(phone: string, message: string): string {
  const digits = digitsOnly(phone);
  const ddi = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${ddi}?text=${encodeURIComponent(message)}`;
}
