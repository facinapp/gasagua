/**
 * Fila de WhatsApp MANUAL — padrão de nascimento do facin.
 *
 * Tipos:
 *   - confirmacao: pedido acabou de ser criado
 *   - saida_entrega: aviso de que o pedido saiu para entrega
 *
 * Opt-out: cliente com `nao_receber_whatsapp` não gera linha nenhuma.
 */
import { get, query, run } from "../db.ts";
import { confirmacaoPedidoMessage, saidaEntregaMessage, waMeLink } from "../../shared/mensagens.ts";
import { formatBRL } from "../../shared/format.ts";

export type TipoFila = "confirmacao" | "saida_entrega";

export interface FilaItem {
  id: number;
  pedido_id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  tipo: TipoFila;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
}

export interface PedidoFila {
  id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  total: number;
  tipo_entrega: string;
  status: string;
  nao_receber_whatsapp: number;
}

export async function carregarPedidoFila(tenant: string, pedidoId: number): Promise<PedidoFila | null> {
  const row = await get<PedidoFila>(
    `SELECT p.id, p.identifier, p.cliente_id, p.total, p.tipo_entrega, p.status,
            c.name as cliente_name, c.phone as cliente_phone,
            COALESCE(c.nao_receber_whatsapp, 0) as nao_receber_whatsapp
     FROM pedidos p
     JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.id = ?`,
    [tenant, pedidoId],
  );
  return row ?? null;
}

export async function gerarFilaParaPedido(
  tenant: string,
  pedido: PedidoFila,
  shopName: string,
): Promise<void> {
  if (pedido.nao_receber_whatsapp) return;
  if (pedido.status === "cancelado" || pedido.status === "entregue") return;

  const confirmacao = confirmacaoPedidoMessage({
    shopName,
    clientName: pedido.cliente_name,
    identifier: pedido.identifier,
    total: formatBRL(pedido.total),
    tipoEntrega: pedido.tipo_entrega,
  });
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, pedido_id, tipo, mensagem, enviar_apos, status)
     VALUES (?, ?, 'confirmacao', ?, datetime('now'), 'pendente')`,
    [tenant, pedido.id, confirmacao],
  );

  if (pedido.tipo_entrega === "entrega") {
    const saida = saidaEntregaMessage({
      shopName,
      clientName: pedido.cliente_name,
      identifier: pedido.identifier,
    });
    await run(
      `INSERT OR IGNORE INTO lembretes_fila (tenant_id, pedido_id, tipo, mensagem, enviar_apos, status)
       VALUES (?, ?, 'saida_entrega', ?, datetime('now'), 'pendente')`,
      [tenant, pedido.id, saida],
    );
  }
}

export async function limparFilaPendente(tenant: string, pedidoId: number): Promise<void> {
  await run(
    `UPDATE lembretes_fila SET status = 'cancelado'
     WHERE tenant_id = ? AND pedido_id = ? AND status = 'pendente'`,
    [tenant, pedidoId],
  );
}

export async function cancelarFilaPendente(tenant: string, pedidoId: number): Promise<void> {
  return limparFilaPendente(tenant, pedidoId);
}

export async function listarFila(tenant: string): Promise<FilaItem[]> {
  const rows = await query<{
    id: number; pedido_id: number; identifier: string; cliente_id: number;
    cliente_name: string; cliente_phone: string; tipo: TipoFila;
    mensagem: string; enviar_apos: string; status: string;
  }>(
    `SELECT l.id, l.pedido_id, p.identifier, p.cliente_id,
            c.name as cliente_name, c.phone as cliente_phone,
            l.tipo, l.mensagem, l.enviar_apos, l.status
     FROM lembretes_fila l
     JOIN pedidos p ON p.id = l.pedido_id AND p.tenant_id = l.tenant_id
     JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = l.tenant_id
     WHERE l.tenant_id = ? AND l.status = 'pendente'
       AND COALESCE(c.nao_receber_whatsapp, 0) = 0
     ORDER BY l.id ASC`,
    [tenant],
  );
  return rows.map((r) => ({
    ...r,
    whatsapp_link: waMeLink(r.cliente_phone, r.mensagem),
  }));
}

export async function marcarFilaEnviada(tenant: string, id: number): Promise<boolean> {
  const row = await get<{ id: number }>(
    "SELECT id FROM lembretes_fila WHERE tenant_id = ? AND id = ? AND status = 'pendente'",
    [tenant, id],
  );
  if (!row) return false;
  await run(
    `UPDATE lembretes_fila SET status = 'enviado', enviado_em = datetime('now')
     WHERE tenant_id = ? AND id = ?`,
    [tenant, id],
  );
  return true;
}
