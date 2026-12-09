/**
 * Regras de domínio do pedido — funções puras + helpers de banco.
 *
 * Status:
 *   recebido -> em_preparo -> em_rota -> entregue
 *   recebido/em_preparo/em_rota -> cancelado
 */

import { get, query, run } from "../db.ts";

export const PEDIDO_STATUSES = [
  "recebido",
  "em_preparo",
  "em_rota",
  "entregue",
  "cancelado",
] as const;

export type PedidoStatus = (typeof PEDIDO_STATUSES)[number];

export const PEDIDO_STATUS_LABELS: Record<PedidoStatus, string> = {
  recebido: "Recebido",
  em_preparo: "Em preparo",
  em_rota: "Em rota",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

export function pedidoStatusLabel(status: string): string {
  return (PEDIDO_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

const TRANSITIONS: Record<PedidoStatus, PedidoStatus[]> = {
  recebido: ["em_preparo", "cancelado"],
  em_preparo: ["em_rota", "cancelado"],
  em_rota: ["entregue", "cancelado"],
  entregue: [],
  cancelado: [],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = (TRANSITIONS as Record<string, string[]>)[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

export const FORMAS_PAGAMENTO = ["pix_entrega", "dinheiro", "cartao_entrega"] as const;

export function isValidFormaPagamento(value: string | undefined | null): boolean {
  return !!value && (FORMAS_PAGAMENTO as readonly string[]).includes(value);
}

export const TIPOS_ENTREGA = ["entrega", "retirada"] as const;

export function isValidTipoEntrega(value: string | undefined | null): boolean {
  return !!value && (TIPOS_ENTREGA as readonly string[]).includes(value);
}

/**
 * Baixa de estoque — pura, para testar sem banco.
 * Devolve o novo estoque, ou null quando a baixa deixaria negativo.
 */
export function applyStockDecrement(currentStock: number, quantity: number): number | null {
  if (!Number.isInteger(quantity) || quantity <= 0) return null;
  const next = currentStock - quantity;
  return next < 0 ? null : next;
}

export function applyStockReturn(currentStock: number, quantity: number): number {
  return currentStock + Math.max(0, quantity);
}

export function isLowStock(stock: number, alert: number): boolean {
  return stock <= alert;
}

export interface CaixaPedidoRow {
  forma_pagamento: string;
  total: number;
}

export interface CaixaMovimentoRow {
  tipo: string;
  forma_pagamento: string;
  valor: number;
}

export interface CaixaResumo {
  total_entradas: number;
  total_saidas: number;
  saldo: number;
  por_forma: Record<string, number>;
  pedidos_entregues: number;
}

/** Soma pedidos entregues + movimentos avulsos do dia. */
export function summarizeCaixa(
  pedidos: CaixaPedidoRow[],
  movimentos: CaixaMovimentoRow[],
): CaixaResumo {
  const resumo: CaixaResumo = {
    total_entradas: 0,
    total_saidas: 0,
    saldo: 0,
    por_forma: {},
    pedidos_entregues: pedidos.length,
  };
  for (const p of pedidos) {
    const total = p.total ?? 0;
    resumo.total_entradas += total;
    const forma = p.forma_pagamento || "sem_pagamento";
    resumo.por_forma[forma] = (resumo.por_forma[forma] ?? 0) + total;
  }
  for (const m of movimentos) {
    const valor = m.valor ?? 0;
    if (m.tipo === "saida") {
      resumo.total_saidas += valor;
    } else {
      resumo.total_entradas += valor;
      const forma = m.forma_pagamento || "dinheiro";
      resumo.por_forma[forma] = (resumo.por_forma[forma] ?? 0) + valor;
    }
  }
  resumo.saldo = resumo.total_entradas - resumo.total_saidas;
  return resumo;
}

export async function getPedido(tenant: string, id: number) {
  return get(
    `SELECT p.*, c.name as cliente_name, c.phone as cliente_phone
     FROM pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.id = ?`,
    [tenant, id],
  );
}

export async function getPedidoByIdentifier(tenant: string, identifier: string) {
  return get(
    `SELECT p.*, c.name as cliente_name, c.phone as cliente_phone
     FROM pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.identifier = ?`,
    [tenant, identifier],
  );
}

export async function listPedidoItens(tenant: string, pedidoId: number) {
  return query(
    `SELECT i.*, pr.name as produto_name
     FROM pedido_itens i
     JOIN produtos pr ON pr.id = i.produto_id AND pr.tenant_id = i.tenant_id
     WHERE i.tenant_id = ? AND i.pedido_id = ?`,
    [tenant, pedidoId],
  );
}

export async function listPedidosHoje(tenant: string, dataISO: string) {
  return query(
    `SELECT p.*, c.name as cliente_name, c.phone as cliente_phone
     FROM pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND date(p.created_at) = ?
     ORDER BY p.id DESC`,
    [tenant, dataISO],
  );
}

export async function caixaDoDia(tenant: string, dataISO: string) {
  const pedidos = await query<CaixaPedidoRow>(
    `SELECT forma_pagamento, total FROM pedidos
     WHERE tenant_id = ? AND status = 'entregue' AND date(created_at) = ?`,
    [tenant, dataISO],
  );
  const movimentos = await query<CaixaMovimentoRow>(
    `SELECT tipo, forma_pagamento, valor FROM caixa_movimentos
     WHERE tenant_id = ? AND data = ?`,
    [tenant, dataISO],
  );
  return {
    data: dataISO,
    ...summarizeCaixa(pedidos, movimentos),
    movimentos: await query(
      `SELECT * FROM caixa_movimentos WHERE tenant_id = ? AND data = ? ORDER BY id`,
      [tenant, dataISO],
    ),
  };
}

export async function resumoDoDia(tenant: string, dataISO: string) {
  const pedidos = await listPedidosHoje(tenant, dataISO);
  const porStatus: Record<string, number> = {};
  for (const p of pedidos as Array<{ status: string }>) {
    porStatus[p.status] = (porStatus[p.status] ?? 0) + 1;
  }
  const estoqueBaixo = await query(
    `SELECT id, name, stock, low_stock_alert FROM produtos
     WHERE tenant_id = ? AND active = 1 AND stock <= low_stock_alert
     ORDER BY stock ASC`,
    [tenant],
  );
  const caixa = await caixaDoDia(tenant, dataISO);
  return {
    data: dataISO,
    total_pedidos: pedidos.length,
    por_status: porStatus,
    estoque_baixo: estoqueBaixo,
    caixa,
  };
}

/** Devolve itens ao estoque ao cancelar. */
export async function devolverEstoque(tenant: string, pedidoId: number): Promise<void> {
  const itens = await query<{ produto_id: number; quantidade: number }>(
    "SELECT produto_id, quantidade FROM pedido_itens WHERE tenant_id = ? AND pedido_id = ?",
    [tenant, pedidoId],
  );
  for (const item of itens) {
    const produto = await get<{ stock: number }>(
      "SELECT stock FROM produtos WHERE tenant_id = ? AND id = ?",
      [tenant, item.produto_id],
    );
    if (!produto) continue;
    const next = applyStockReturn(produto.stock, item.quantidade);
    await run(
      "UPDATE produtos SET stock = ?, updated_at = datetime('now') WHERE tenant_id = ? AND id = ?",
      [next, tenant, item.produto_id],
    );
  }
}
