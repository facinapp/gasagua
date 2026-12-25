/**
 * Rotas públicas — catálogo e pedido, sem login.
 *
 * O tenant vem de `?tenant=` (vitrine /p/<slug>) ou do host.
 * Nada aqui toca dado de outro tenant.
 *
 * O gás vai até a casa do cliente: nenhuma rota daqui devolve endereço,
 * bairro, observações, nome ou telefone de cliente. O número do pedido
 * (PED-N) é sequencial e se adivinha, então acompanhar o pedido pede o
 * código E o telefone de quem pediu; só o código, ou só o telefone, não
 * mostra nada. Erros seguidos do mesmo IP bloqueiam a consulta.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import {
  LIMITE_IP, ipDoPedido, segundosBloqueado, registrarTentativa, mensagemBloqueio,
} from "../core/limite.ts";
import { createPedido } from "../lib/create-pedido.ts";
import { getPedidoByIdentifier, listPedidoItens } from "../lib/pedidos.ts";
import { carregarPedidoFila, gerarFilaParaPedido } from "../lib/lembretes.ts";
import { buildPixPayload } from "../core/pix.ts";
import { isValidPhoneBR, digitsOnly } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";
import { painelPlano } from "../lib/plg.ts";

export const publicRoutes = new Hono();

/**
 * Campos do pedido que a consulta pública devolve: número, status, forma de
 * entrega, valores e datas. Nunca endereço, bairro, observações, nome,
 * telefone ou id do cliente.
 */
function pedidoPublico(p: Record<string, unknown>) {
  return {
    identifier: p.identifier,
    status: p.status,
    tipo_entrega: p.tipo_entrega,
    taxa_entrega: p.taxa_entrega,
    total: p.total,
    forma_pagamento: p.forma_pagamento,
    pagamento_confirmado: p.pagamento_confirmado,
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

/** Pedido do código E do telefone, com limite de erros por IP. */
async function pedidoDoTelefone(
  c: Parameters<typeof ipDoPedido>[0],
  tenant: string,
  codigoRaw: string,
  telefoneRaw: string,
): Promise<{ pedido: Record<string, unknown> } | { error: string; status: 400 | 404 | 429 }> {
  const chave = `consulta:${ipDoPedido(c)}`;
  const espera = await segundosBloqueado([chave]);
  if (espera > 0) return { error: mensagemBloqueio(espera), status: 429 };
  const codigo = String(codigoRaw ?? "").trim().toUpperCase();
  if (!codigo || !isValidPhoneBR(telefoneRaw ?? "")) {
    return { error: "Informe o número do pedido e o telefone com DDD.", status: 400 };
  }
  const pedido = await getPedidoByIdentifier(tenant, codigo) as Record<string, unknown> | null;
  if (!pedido || digitsOnly(String(pedido.cliente_phone ?? "")) !== digitsOnly(telefoneRaw)) {
    await registrarTentativa(chave, LIMITE_IP);
    return { error: "Pedido não encontrado.", status: 404 };
  }
  return { pedido };
}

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
  const nomeLoja = nomeDaLoja(settings, tenant, c.env as Record<string, unknown>);
  return c.json({
    tenant,
    nome: (settings.nome || empresa?.nome || "").trim(),
    whatsapp,
    endereco: (settings.endereco || "").trim(),
    horarios: salvo ? settings.horarios : null,
    marca: plano.marca,
    pix: {
      configurado: pixDaLoja(settings, tenant, c.env as Record<string, unknown>, nomeLoja) !== null,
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
  const shopName = nomeDaLoja(settings, tenant, c.env as Record<string, unknown>);
  const fila = await carregarPedidoFila(tenant, Number(result.pedido.id));
  if (fila) await gerarFilaParaPedido(tenant, fila, shopName);

  let pixPayload = "";
  // Pix da própria revenda (Ajustes). O do Worker só vale no piloto.
  const pix = pixDaLoja(settings, tenant, c.env as Record<string, unknown>, shopName);
  if (pix && body.forma_pagamento === "pix_entrega") {
    pixPayload = buildPixPayload({ ...pix, valor: result.total, txid: result.identifier });
  }

  return c.json({
    identifier: result.identifier,
    pedido: result.pedido,
    itens: result.itens,
    total: result.total,
    pix_payload: pixPayload,
  }, 201);
});

// Acompanhar o pedido: código (PED-N) E telefone de quem pediu. Antes
// bastava o código, e a resposta trazia nome, telefone, endereço e
// observações — e PED-1, PED-2... se varre em segundos.
publicRoutes.get("/api/public/pedidos/:identifier", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const found = await pedidoDoTelefone(c, tenant, c.req.param("identifier"), c.req.query("telefone") ?? "");
  if ("error" in found) return c.json({ error: found.error }, found.status);
  const itens = await listPedidoItens(tenant, Number(found.pedido.id));
  return c.json({
    pedido: pedidoPublico(found.pedido),
    itens: (itens as Array<Record<string, unknown>>).map((i) => ({
      produto_name: i.produto_name, quantidade: i.quantidade, preco_unitario: i.preco_unitario,
    })),
  });
});

// "Meus pedidos": também com o código E o telefone. Só o telefone listava o
// histórico de qualquer número. O endereço salvo do cliente não sai mais
// por rota pública nenhuma (a antiga /api/public/cliente-endereco saiu).
publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const found = await pedidoDoTelefone(c, tenant, c.req.query("codigo") ?? "", c.req.query("telefone") ?? "");
  if ("error" in found) return c.json({ error: found.error }, found.status);
  return c.json({ pedidos: [pedidoPublico(found.pedido)] });
});
