/**
 * Rotas públicas — catálogo e pedido, sem login.
 *
 * O tenant vem de `?tenant=` (vitrine /p/<slug>) ou do host.
 * Nada aqui toca dado de outro tenant.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings } from "../lib/settings.ts";
import { createPedido } from "../lib/create-pedido.ts";
import { getPedidoByIdentifier, listPedidoItens } from "../lib/pedidos.ts";
import { carregarPedidoFila, gerarFilaParaPedido } from "../lib/lembretes.ts";
import { buildPixPayload } from "../core/pix.ts";
import { isValidPhoneBR, digitsOnly } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";
import { painelPlano } from "../lib/plg.ts";

export const publicRoutes = new Hono();

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const salvo = await get<{ whatsapp: string }>(
    "SELECT whatsapp FROM configuracoes WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  const empresa = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  const whatsapp = (settings.whatsapp || empresa?.whatsapp || "").trim();
  const plano = await painelPlano(tenant);
  return c.json({
    tenant,
    nome: (settings.nome || empresa?.nome || "").trim(),
    whatsapp,
    endereco: (settings.endereco || "").trim(),
    horarios: salvo ? settings.horarios : null,
    marca: plano.marca,
    pix: {
      configurado: Boolean(c.env?.FACIN_PIX_CHAVE && c.env?.FACIN_PIX_NOME && c.env?.FACIN_PIX_CIDADE),
    },
  });
});

publicRoutes.get("/api/public/produtos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    `SELECT id, name, description, category, price, stock, unit
     FROM produtos WHERE tenant_id = ? AND active = 1 ORDER BY category, name`,
    [tenant],
  );
  return c.json({ produtos: rows });
});

publicRoutes.get("/api/public/bairros", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    `SELECT id, nome, taxa_entrega FROM bairros
     WHERE tenant_id = ? AND ativo = 1 ORDER BY nome`,
    [tenant],
  );
  return c.json({ bairros: rows });
});

publicRoutes.post("/api/public/pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; tipo_entrega?: string;
    endereco?: string; bairro?: string; forma_pagamento?: string;
    observacoes?: string;
    itens?: Array<{ produto_id?: number; quantidade?: number }>;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);

  const result = await createPedido(tenant, {
    nome: String(body.nome ?? ""),
    telefone: String(body.telefone ?? ""),
    tipo_entrega: String(body.tipo_entrega ?? ""),
    endereco: body.endereco,
    bairro: body.bairro,
    forma_pagamento: String(body.forma_pagamento ?? ""),
    observacoes: body.observacoes,
    itens: (body.itens ?? []).map((i) => ({
      produto_id: Number(i.produto_id ?? 0),
      quantidade: Number(i.quantidade ?? 0),
    })),
  });
  if (!result.ok) return c.json({ error: result.error }, result.status);

  const settings = await getSettings(tenant);
  const shopName = settings.nome || (c.env?.FACIN_SHOP_NAME as string) || "Gás e Água Piloto";
  const fila = await carregarPedidoFila(tenant, Number(result.pedido.id));
  if (fila) await gerarFilaParaPedido(tenant, fila, shopName);

  let pixPayload = "";
  const chave = c.env?.FACIN_PIX_CHAVE as string | undefined;
  const nomePix = c.env?.FACIN_PIX_NOME as string | undefined;
  const cidade = c.env?.FACIN_PIX_CIDADE as string | undefined;
  if (chave && nomePix && cidade && body.forma_pagamento === "pix_entrega") {
    pixPayload = buildPixPayload({
      chave, nome: nomePix, cidade, valor: result.total, txid: result.identifier,
    });
  }

  return c.json({
    identifier: result.identifier,
    pedido: result.pedido,
    itens: result.itens,
    total: result.total,
    pix_payload: pixPayload,
  }, 201);
});

publicRoutes.get("/api/public/pedidos/:identifier", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = c.req.param("identifier");
  const pedido = await getPedidoByIdentifier(tenant, identifier);
  if (!pedido) return c.json({ error: "Pedido não encontrado." }, 404);
  const itens = await listPedidoItens(tenant, Number((pedido as { id: number }).id));
  return c.json({ pedido, itens });
});

publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = c.req.query("telefone") ?? "";
  if (!isValidPhoneBR(telefone)) {
    return c.json({ error: "Informe o telefone com DDD." }, 400);
  }
  const digits = digitsOnly(telefone);
  const clientes = await query<{ id: number; phone: string }>(
    "SELECT id, phone FROM clientes WHERE tenant_id = ?",
    [tenant],
  );
  const cliente = clientes.find((cl) => digitsOnly(cl.phone) === digits);
  if (!cliente) return c.json({ pedidos: [] });
  const pedidos = await query(
    `SELECT id, identifier, status, total, tipo_entrega, forma_pagamento, created_at
     FROM pedidos WHERE tenant_id = ? AND cliente_id = ? ORDER BY id DESC LIMIT 20`,
    [tenant, cliente.id],
  );
  return c.json({ pedidos });
});

publicRoutes.get("/api/public/cliente-endereco", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = c.req.query("telefone") ?? "";
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const digits = digitsOnly(telefone);
  const clientes = await query<{ id: number; name: string; phone: string; endereco: string; bairro: string }>(
    "SELECT id, name, phone, endereco, bairro FROM clientes WHERE tenant_id = ?",
    [tenant],
  );
  const cliente = clientes.find((cl) => digitsOnly(cl.phone) === digits);
  if (!cliente) return c.json({ cliente: null });
  return c.json({ cliente });
});
