/**
 * Retenção — lista "Hora de voltar" e recorrência do cliente.
 *
 * Tudo manual: o lembrete de retorno é uma mensagem pronta via wa.me.
 */
import { get, query } from "../db.ts";

export interface RetornoRow {
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  ultimo_pedido: string;
  dias_sem_pedido: number;
}

export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  return listarPorFaixa(tenant, retornoDias, 100000, hojeISO);
}

async function listarPorFaixa(
  tenant: string,
  minDias: number,
  maxDias: number,
  hojeISO: string,
): Promise<RetornoRow[]> {
  const rows = await query<{
    cliente_id: number; cliente_name: string; cliente_phone: string; ultimo_pedido: string;
  }>(
    `SELECT p.cliente_id, c.name as cliente_name, c.phone as cliente_phone,
            MAX(date(p.created_at)) as ultimo_pedido
     FROM pedidos p
     JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.status = 'entregue'
       AND COALESCE(c.nao_receber_whatsapp, 0) = 0
     GROUP BY p.cliente_id`,
    [tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of rows) {
    const ultima = new Date(`${r.ultimo_pedido}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < minDias || dias >= maxDias) continue;
    const aberto = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM pedidos
       WHERE tenant_id = ? AND cliente_id = ?
         AND status IN ('recebido', 'em_preparo', 'em_rota')`,
      [tenant, r.cliente_id],
    );
    if ((aberto?.count ?? 0) > 0) continue;
    out.push({
      cliente_id: r.cliente_id,
      cliente_name: r.cliente_name,
      cliente_phone: r.cliente_phone,
      ultimo_pedido: r.ultimo_pedido,
      dias_sem_pedido: dias,
    });
  }
  return out.sort((a, b) => b.dias_sem_pedido - a.dias_sem_pedido);
}

/** Quem está na janela de pedir de novo, antes de sumir. */
export async function listarRecompra(
  tenant: string,
  retornoDias: number,
  hojeISO: string,
): Promise<RetornoRow[]> {
  const inicio = Math.max(1, Math.floor(retornoDias * 0.6));
  return listarPorFaixa(tenant, inicio, retornoDias, hojeISO);
}

/** Cliente que pede todo mês: pelo menos 2 meses distintos com pedido entregue. */
export async function recorrenciaCliente(tenant: string, clienteId: number): Promise<{
  pedidos_entregues: number;
  meses_distintos: number;
  recorrente: boolean;
}> {
  const total = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM pedidos
     WHERE tenant_id = ? AND cliente_id = ? AND status = 'entregue'`,
    [tenant, clienteId],
  );
  const meses = await get<{ count: number }>(
    `SELECT COUNT(DISTINCT substr(created_at, 1, 7)) as count FROM pedidos
     WHERE tenant_id = ? AND cliente_id = ? AND status = 'entregue'`,
    [tenant, clienteId],
  );
  const pedidos = total?.count ?? 0;
  const mesesDistintos = meses?.count ?? 0;
  return {
    pedidos_entregues: pedidos,
    meses_distintos: mesesDistintos,
    recorrente: mesesDistintos >= 2 && pedidos >= 2,
  };
}
