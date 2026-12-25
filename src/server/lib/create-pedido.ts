/**
 * Criação de pedido — usada pela página pública e pelo painel.
 *
 * Valida telefone com DDD, endereço quando for entrega, baixa estoque
 * sem deixar negativo e grava o pedido com status `recebido`.
 *
 * A baixa é uma instrução só por item (`stock = stock - ?` com
 * `stock >= ?`): dois pedidos ao mesmo tempo não vendem o mesmo botijão.
 * O pedido público tem teto de unidades por produto (somando as linhas do
 * mesmo produto) e por pedido, e não diz quanto há em estoque.
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidPhoneBR, formatPhoneBR } from "../../shared/format.ts";
import { nextPedidoIdentifier } from "./identifiers.ts";
import {
  applyStockDecrement,
  isValidFormaPagamento,
  isValidTipoEntrega,
} from "./pedidos.ts";
import { podeCriarPedido } from "./plg.ts";

export interface PedidoItemInput {
  produto_id: number;
  quantidade: number;
}

export interface CreatePedidoInput {
  nome: string;
  telefone: string;
  tipo_entrega: string;
  endereco?: string;
  bairro?: string;
  forma_pagamento: string;
  observacoes?: string;
  itens: PedidoItemInput[];
  origem?: string;
  /**
   * Chamado depois de validar tudo e antes de gravar qualquer linha (pedido
   * público: o limite por IP conta só pedido que ia ser criado, nunca erro de
   * formulário). Devolve a recusa (429) ou null para seguir.
   */
  aposValidar?: () => Promise<{ status: 429; error: string } | null>;
}

/** Pedido público: até 10 unidades de cada produto. Mais que isso, pelo WhatsApp da revenda. */
export const MAX_UNIDADES_PUBLICO = 10;
/** Pedido público: até 10 linhas de produto. */
export const MAX_ITENS_PUBLICO = 10;
/** Pedido público: até 20 unidades no pedido inteiro, somando todos os produtos. */
export const MAX_UNIDADES_PEDIDO_PUBLICO = 20;

export type CreatePedidoResult =
  | { ok: true; pedido: Record<string, unknown>; itens: unknown[]; identifier: string; total: number }
  | { ok: false; status: 400 | 403 | 409 | 429; error: string };

/** 409 de estoque. Na vitrine pública, sem dizer quantas unidades há. */
function estoqueInsuficiente(nome: string, stock: number, publico: boolean): CreatePedidoResult {
  return {
    ok: false,
    status: 409,
    error: publico ? `Estoque insuficiente de ${nome}.` : `Estoque insuficiente de ${nome}. Disponível: ${stock}.`,
  };
}

export async function createPedido(tenant: string, input: CreatePedidoInput): Promise<CreatePedidoResult> {
  const trava = await podeCriarPedido(tenant);
  if (!trava.ok) return { ok: false, status: 403, error: trava.error };
  const nome = (input.nome ?? "").trim();
  if (nome.length < 2) return { ok: false, status: 400, error: "Informe o nome." };
  if (!isValidPhoneBR(input.telefone ?? "")) {
    return { ok: false, status: 400, error: "Informe o telefone com DDD, ex.: (11) 99999-0000." };
  }
  if (!isValidTipoEntrega(input.tipo_entrega)) {
    return { ok: false, status: 400, error: "Escolha entrega ou retirada." };
  }
  if (!isValidFormaPagamento(input.forma_pagamento)) {
    return { ok: false, status: 400, error: "Escolha a forma de pagamento." };
  }

  const endereco = (input.endereco ?? "").trim();
  const bairroNome = (input.bairro ?? "").trim();
  if (input.tipo_entrega === "entrega") {
    if (endereco.length < 5) {
      return { ok: false, status: 400, error: "Informe o endereço de entrega." };
    }
  }

  const publico = (input.origem ?? "pedido_publico") === "pedido_publico";
  const itensRaw = Array.isArray(input.itens) ? input.itens : [];
  if (itensRaw.length === 0) {
    return { ok: false, status: 400, error: "Escolha ao menos um produto." };
  }
  if (publico && itensRaw.length > MAX_ITENS_PUBLICO) {
    return { ok: false, status: 400, error: `Escolha até ${MAX_ITENS_PUBLICO} produtos por pedido.` };
  }

  // Soma as linhas do mesmo produto antes do teto: antes o mesmo produto em
  // 10 linhas de 10 unidades passava (100 por pedido, estoque zerado em 3).
  const porProduto = new Map<number, number>();
  for (const item of itensRaw) {
    const produtoId = Number(item.produto_id);
    const quantidade = Number(item.quantidade);
    if (!Number.isInteger(produtoId) || produtoId <= 0) {
      return { ok: false, status: 400, error: "Produto inválido." };
    }
    if (!Number.isInteger(quantidade) || quantidade <= 0) {
      return { ok: false, status: 400, error: "Quantidade inválida." };
    }
    porProduto.set(produtoId, (porProduto.get(produtoId) ?? 0) + quantidade);
  }
  if (publico) {
    const unidades = [...porProduto.values()].reduce((a, b) => a + b, 0);
    if (unidades > MAX_UNIDADES_PEDIDO_PUBLICO) {
      return {
        ok: false,
        status: 400,
        error: `Pelo site, até ${MAX_UNIDADES_PEDIDO_PUBLICO} unidades por pedido. Para mais, fale com a revenda pelo WhatsApp.`,
      };
    }
  }

  const resolved: Array<{ produto_id: number; quantidade: number; preco: number; name: string }> = [];
  for (const [produtoId, quantidade] of porProduto) {
    if (publico && quantidade > MAX_UNIDADES_PUBLICO) {
      return {
        ok: false,
        status: 400,
        error: `Pelo site, até ${MAX_UNIDADES_PUBLICO} unidades de cada produto. Para mais, fale com a revenda pelo WhatsApp.`,
      };
    }
    const produto = await get<{ id: number; name: string; price: number; stock: number; active: number }>(
      "SELECT id, name, price, stock, active FROM produtos WHERE tenant_id = ? AND id = ?",
      [tenant, produtoId],
    );
    if (!produto || produto.active !== 1) {
      return { ok: false, status: 400, error: "Produto não encontrado ou indisponível." };
    }
    if (applyStockDecrement(produto.stock, quantidade) === null) {
      return estoqueInsuficiente(produto.name, produto.stock, publico);
    }
    resolved.push({
      produto_id: produto.id,
      quantidade,
      preco: produto.price,
      name: produto.name,
    });
  }

  let taxaEntrega = 0;
  if (input.tipo_entrega === "entrega" && bairroNome) {
    const bairro = await get<{ taxa_entrega: number; ativo: number }>(
      "SELECT taxa_entrega, ativo FROM bairros WHERE tenant_id = ? AND lower(nome) = lower(?) LIMIT 1",
      [tenant, bairroNome],
    );
    if (bairro && bairro.ativo === 1) {
      taxaEntrega = bairro.taxa_entrega;
    }
  }

  if (input.aposValidar) {
    const recusa = await input.aposValidar();
    if (recusa) return { ok: false, status: recusa.status, error: recusa.error };
  }

  const subtotal = resolved.reduce((acc, i) => acc + i.preco * i.quantidade, 0);
  const total = Math.round((subtotal + taxaEntrega) * 100) / 100;
  const phone = formatPhoneBR(input.telefone);
  const phoneDigits = digitsOnly(input.telefone);

  // Cliente: reutiliza pelo telefone ou cria.
  const clientes = await query<{ id: number; phone: string }>(
    "SELECT id, phone FROM clientes WHERE tenant_id = ?",
    [tenant],
  );
  const existing = clientes.find((c) => digitsOnly(c.phone) === phoneDigits);
  let clienteId: number;
  if (existing && publico) {
    // Pedido público: quem digita o telefone de um cliente já cadastrado não
    // mexe na ficha dele (nem nome, nem endereço, nem campo vazio). O nome
    // e o endereço deste pedido ficam no próprio pedido.
    clienteId = existing.id;
  } else if (existing) {
    clienteId = existing.id;
    await run(
      `UPDATE clientes SET name = ?, endereco = CASE WHEN ? != '' THEN ? ELSE endereco END,
       bairro = CASE WHEN ? != '' THEN ? ELSE bairro END, updated_at = datetime('now')
       WHERE tenant_id = ? AND id = ?`,
      [nome, endereco, endereco, bairroNome, bairroNome, tenant, clienteId],
    );
  } else {
    const inserted = await run(
      "INSERT INTO clientes (tenant_id, name, phone, endereco, bairro) VALUES (?, ?, ?, ?, ?)",
      [tenant, nome, phone, endereco, bairroNome],
    );
    clienteId = Number(inserted.lastInsertRowid);
  }

  // Baixa estoque numa instrução por item: só baixa se ainda houver. Se um
  // item acabou no meio (outro pedido ao mesmo tempo), devolve os já baixados.
  const baixados: typeof resolved = [];
  for (const item of resolved) {
    const res = await run(
      "UPDATE produtos SET stock = stock - ?, updated_at = datetime('now') WHERE tenant_id = ? AND id = ? AND stock >= ?",
      [item.quantidade, tenant, item.produto_id, item.quantidade],
    );
    if (!res.changes) {
      for (const feito of baixados) {
        await run(
          "UPDATE produtos SET stock = stock + ?, updated_at = datetime('now') WHERE tenant_id = ? AND id = ?",
          [feito.quantidade, tenant, feito.produto_id],
        );
      }
      const agora = await get<{ stock: number }>("SELECT stock FROM produtos WHERE tenant_id = ? AND id = ?", [tenant, item.produto_id]);
      return estoqueInsuficiente(item.name, agora?.stock ?? 0, publico);
    }
    baixados.push(item);
  }

  const identifier = await nextPedidoIdentifier();
  const inserted = await run(
    `INSERT INTO pedidos (
       tenant_id, identifier, cliente_id, tipo_entrega, endereco, bairro,
       taxa_entrega, status, origem, observacoes, total, forma_pagamento, nome_pedido
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'recebido', ?, ?, ?, ?, ?)`,
    [
      tenant, identifier, clienteId, input.tipo_entrega, endereco, bairroNome,
      taxaEntrega, input.origem ?? "pedido_publico",
      (input.observacoes ?? "").trim(), total, input.forma_pagamento, nome,
    ],
  );
  const pedidoId = Number(inserted.lastInsertRowid);

  for (const item of resolved) {
    await run(
      "INSERT INTO pedido_itens (tenant_id, pedido_id, produto_id, quantidade, preco_unitario) VALUES (?, ?, ?, ?, ?)",
      [tenant, pedidoId, item.produto_id, item.quantidade, item.preco],
    );
  }

  const pedido = await get(
    `SELECT p.*, c.name as cliente_name, c.phone as cliente_phone
     FROM pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.id = ?`,
    [tenant, pedidoId],
  );
  const itens = await query(
    `SELECT i.*, pr.name as produto_name FROM pedido_itens i
     JOIN produtos pr ON pr.id = i.produto_id AND pr.tenant_id = i.tenant_id
     WHERE i.tenant_id = ? AND i.pedido_id = ?`,
    [tenant, pedidoId],
  );

  return {
    ok: true,
    pedido: pedido as Record<string, unknown>,
    itens,
    identifier,
    total,
  };
}
