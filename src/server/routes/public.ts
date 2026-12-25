/**
 * Rotas públicas — catálogo e pedido, sem login.
 *
 * O tenant vem de `?tenant=` (vitrine /p/<slug>) ou do host.
 * Nada aqui toca dado de outro tenant.
 *
 * O gás vai até a casa do cliente: nenhuma rota daqui devolve endereço,
 * bairro, observações, nome ou telefone de cliente (nem na resposta do
 * próprio pedido: o telefone de um cliente já cadastrado não traz o nome
 * da ficha dele). O código do pedido tem número sequencial e um sufixo
 * aleatório (`PED-123-K7Q2MX`, lib/identifiers.ts); acompanhar o pedido pede
 * o código E o telefone de quem pediu; só o código, ou só o telefone, não
 * mostra nada. Código antigo, só com o número, não se consulta mais aqui.
 *
 * Limites (core/limite.ts, `tentar`): pedido novo, LIMITE_PUBLICO por IP em
 * cada revenda (`pub:<tenant>:<ip>`), contado só depois de o pedido passar
 * na validação (erro de formulário não pesa em quem divide o IP); sem teto
 * por loja, que deixaria qualquer um travar a revenda de fora. No máximo 10
 * unidades de cada produto (somando as linhas) e 20 no pedido. Consulta,
 * LIMITE_CONSULTA por IP em cada revenda (`consulta:<tenant>:<ip>`),
 * contando acerto e erro. Revenda que não existe dá 404 antes de ler plano
 * ou criar linha.
 * A vitrine mostra se o produto tem estoque, não quantas unidades.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId, tenantDaQueryInvalido, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { getSettings, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import {
  LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, mensagemBloqueio,
} from "../core/limite.ts";
import { createPedido } from "../lib/create-pedido.ts";
import { getPedidoByIdentifier, listPedidoItens } from "../lib/pedidos.ts";
import { codigoAntigo, codigoPublicoValido } from "../lib/identifiers.ts";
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

/** Revenda existe? O piloto `default` sempre; as outras, com linha em `tenants`. */
async function revendaExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  return !!(await get("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]));
}

// Endereço inventado não lê plano nem cria linha nenhuma (antes cada slug
// chutado em /api/public/loja ganhava uma linha em tenant_plano).
publicRoutes.use("/api/public/*", async (c, next) => {
  // `?tenant=` inválido não cai no piloto `default`: 404.
  if (tenantDaQueryInvalido(c)) return c.json({ error: "Revenda não encontrada." }, 404);
  if (!(await revendaExiste(tenantId(c)))) return c.json({ error: "Revenda não encontrada." }, 404);
  await next();
});

/** Pedido do código E do telefone, com limite de consultas por IP. */
async function pedidoDoTelefone(
  c: Parameters<typeof ipDoPedido>[0],
  tenant: string,
  codigoRaw: string,
  telefoneRaw: string,
): Promise<{ pedido: Record<string, unknown> } | { error: string; status: 400 | 404 | 429 }> {
  // Conta toda consulta, certa ou errada, antes de procurar.
  const espera = await tentar([[`consulta:${tenant}:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
  if (espera > 0) return { error: mensagemBloqueio(espera), status: 429 };
  const codigo = String(codigoRaw ?? "").trim().toUpperCase();
  if (!codigo || !isValidPhoneBR(telefoneRaw ?? "")) {
    return { error: "Informe o número do pedido e o telefone com DDD.", status: 400 };
  }
  // Só o formato novo, com sufixo aleatório: o antigo (PED-N) se adivinha.
  if (codigoAntigo(codigo)) {
    return { error: "Este pedido é de antes da atualização. Para saber dele, fale com a revenda pelo WhatsApp.", status: 404 };
  }
  if (!codigoPublicoValido(codigo)) return { error: "Pedido não encontrado.", status: 404 };
  const pedido = await getPedidoByIdentifier(tenant, codigo) as Record<string, unknown> | null;
  if (!pedido || digitsOnly(String(pedido.cliente_phone ?? "")) !== digitsOnly(telefoneRaw)) {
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
    `SELECT id, name, description, category, price, unit, stock > 0 AS disponivel
     FROM produtos WHERE tenant_id = ? AND active = 1 ORDER BY category, name`,
    [tenant],
  );
  // Nunca o custo nem o estoque exato: só se tem ou não.
  return c.json({ produtos: rows.map((p) => ({ ...p, disponivel: !!(p as { disponivel: unknown }).disponivel })) });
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
  const chave = `pub:${tenant}:${ipDoPedido(c)}`;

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
    // Conta só o pedido que passou na validação (erro de formulário não pesa
    // no limite de quem divide o IP), antes de gravar qualquer linha.
    aposValidar: async () => {
      const espera = await tentar([[chave, LIMITE_PUBLICO]]);
      return espera > 0 ? { status: 429 as const, error: mensagemBloqueio(espera) } : null;
    },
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
    // Sem cliente_name/cliente_phone/cliente_id: com o telefone de um
    // cliente já cadastrado, a resposta trazia o nome da ficha dele.
    pedido: pedidoPublico(result.pedido),
    itens: (result.itens as Array<Record<string, unknown>>).map((i) => ({
      produto_name: i.produto_name, quantidade: i.quantidade, preco_unitario: i.preco_unitario,
    })),
    total: result.total,
    pix_payload: pixPayload,
  }, 201);
});

// Acompanhar o pedido: código (PED-N-XXXXXX) E telefone de quem pediu.
// Antes bastava o código, e a resposta trazia nome, telefone, endereço e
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
