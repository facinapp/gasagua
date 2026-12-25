/**
 * Rotas do dono — painel, PIN, pedidos, produtos, clientes, caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio tenant (ou
 * o da equipe, só nas rotas do papel — ver lib/auth.ts).
 * O login por PIN tem limite de tentativas por tenant e por IP.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import {
  requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin,
  ownerHasPin, criarPinDaConta, verifyOwner, STATUS_DO_ENTREGADOR, RECORTE_ENTREGADOR,
  requireDono, trocarPin,
} from "../lib/auth.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { signOwnerToken } from "../core/cripto.ts";
import { getSettings, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import {
  canTransition, caixaDoDia, resumoDoDia, getPedido, listPedidoItens,
  devolverEstoque, isValidFormaPagamento, applyStockDecrement,
} from "../lib/pedidos.ts";
import { createPedido } from "../lib/create-pedido.ts";
import { carregarPedidoFila, gerarFilaParaPedido, cancelarFilaPendente } from "../lib/lembretes.ts";
import { recorrenciaCliente } from "../lib/retencao.ts";
import { buildPixPayload } from "../core/pix.ts";
import { ensureSeeded } from "../seed.ts";
import { caixaNoPeriodo, contarEntrega, diaEmSaoPaulo, painelPlano, podeCriarBairro } from "../lib/plg.ts";
import { isValidDateBR } from "../../shared/format.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return requireOwner(c);
}

// Sem token, o setup só cria o primeiro PIN do piloto (`default`) numa
// instalação nova. Uma revenda cadastrada só cria o PIN já logada na conta.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const pin = String(body?.pin ?? "");
  if (await verifyOwner(c as never)) {
    const result = await criarPinDaConta(tenant, pin);
    if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
    return c.json({ ok: true });
  }
  if (await ownerHasPin(c, tenant)) {
    return c.json({ error: "PIN já criado para esta revenda — entre com o PIN." }, 409);
  }
  const result = await setupOwnerPin(c as never, tenant, pin);
  if (!result.ok) {
    if (result.status === 409) return c.json({ error: "Entre com a conta da revenda para criar o PIN." }, 401);
    return c.json({ error: result.error }, result.status ?? 400);
  }
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const chaveConta = `pin:${tenant}`;
  // Conta a tentativa ANTES de conferir o PIN: uma rajada em paralelo não
  // passa do limite (antes, 30 PINs ao mesmo tempo eram todos conferidos).
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

// Trocar (ou criar) o PIN: só o dono, e com o PIN atual ou a senha da conta
// quando já há PIN. O token da equipe nunca chega aqui (requireDono). Errar o
// PIN atual conta no mesmo limite do login por PIN.
ownerRoutes.post("/api/owner/pin", async (c) => {
  const tenant = tenantId(c as never);
  if (!(await requireDono(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { pin?: string; pin_atual?: string; senha_atual?: string } | null;
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await trocarPin(tenant, String(body?.pin ?? ""), {
    pin: body?.pin_atual ? String(body.pin_atual) : undefined,
    senha: body?.senha_atual ? String(body.senha_atual) : undefined,
  });
  if (!result.ok) return c.json({ error: result.error }, result.status);
  await limparTentativas(chaveConta);
  // Segredo novo: os tokens antigos caem; o dono segue com este.
  return c.json({ ok: true, token: await signOwnerToken(result.segredo, tenant, 24 * 60 * 60), tenant });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, papel: owner.papel, iss: owner.iss ?? null });
});

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  return c.json({
    ...resumo,
    shopName: nomeDaLoja(settings, tenant, c.env as Record<string, unknown>),
  });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const de = c.req.query("de") ?? "";
  const ate = c.req.query("ate") ?? "";
  if (de || ate) {
    if (!isValidDateBR(de) || !isValidDateBR(ate) || de > ate) {
      return c.json({ error: "Informe o período com datas válidas." }, 400);
    }
    const hoje = diaEmSaoPaulo(new Date());
    if (!(de === ate && de === hoje)) {
      const plano = await painelPlano(tenant);
      if (!plano.recursos.caixaPeriodo) {
        return c.json({
          bloqueado: true,
          error: "Fechar o caixa por período faz parte do plano pago.",
          proposta: plano.proposta,
        });
      }
    }
    return c.json(await caixaNoPeriodo(tenant, de, ate));
  }
  const data = c.req.query("data") ?? todayISO();
  return c.json(await caixaDoDia(tenant, data));
});

ownerRoutes.post("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    tipo?: string; forma_pagamento?: string; valor?: number; descricao?: string; data?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const tipo = body.tipo === "saida" ? "saida" : "entrada";
  const valor = Number(body.valor ?? 0);
  if (!(valor > 0)) return c.json({ error: "Informe um valor maior que zero." }, 400);
  const forma = String(body.forma_pagamento ?? "dinheiro");
  const data = body.data ?? todayISO();
  const inserted = await run(
    `INSERT INTO caixa_movimentos (tenant_id, data, tipo, forma_pagamento, valor, descricao)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tenant, data, tipo, forma, valor, String(body.descricao ?? "").trim()],
  );
  return c.json({ ok: true, id: inserted.lastInsertRowid }, 201);
});

ownerRoutes.get("/api/owner/pedidos", async (c) => {
  const quem = await guard(c);
  if (!quem) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const status = c.req.query("status");
  const data = c.req.query("data");
  let sql = `SELECT p.*, c.name as cliente_name, c.phone as cliente_phone
             FROM pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
             WHERE p.tenant_id = ?`;
  const params: unknown[] = [tenant];
  // O entregador só vê o que está para sair, em rota e o entregue hoje; o
  // histórico com nome, telefone e endereço de todo cliente é do dono.
  if (quem.papel === "entregador") sql += ` AND ${RECORTE_ENTREGADOR}`;
  if (status) { sql += " AND p.status = ?"; params.push(status); }
  if (data) { sql += " AND date(p.created_at) = ?"; params.push(data); }
  sql += " ORDER BY p.id DESC LIMIT 100";
  return c.json({ pedidos: await query(sql, params) });
});

/** O entregador alcança este pedido? (ver RECORTE_ENTREGADOR) */
async function pedidoDoEntregador(tenant: string, id: number): Promise<boolean> {
  const row = await get(
    `SELECT p.id FROM pedidos p WHERE p.tenant_id = ? AND p.id = ? AND ${RECORTE_ENTREGADOR}`,
    [tenant, id],
  );
  return !!row;
}

ownerRoutes.get("/api/owner/pedidos/:id", async (c) => {
  const quem = await guard(c);
  if (!quem) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  if (quem.papel === "entregador" && !(await pedidoDoEntregador(tenant, id))) {
    return c.json({ error: "Pedido não encontrado." }, 404);
  }
  const pedido = await getPedido(tenant, id);
  if (!pedido) return c.json({ error: "Pedido não encontrado." }, 404);
  const itens = await listPedidoItens(tenant, id);
  return c.json({ pedido, itens });
});

ownerRoutes.post("/api/owner/pedidos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await createPedido(tenant, {
    nome: String(body.nome ?? ""),
    telefone: String(body.telefone ?? ""),
    tipo_entrega: String(body.tipo_entrega ?? "entrega"),
    endereco: body.endereco as string | undefined,
    bairro: body.bairro as string | undefined,
    forma_pagamento: String(body.forma_pagamento ?? ""),
    observacoes: body.observacoes as string | undefined,
    itens: ((body.itens as Array<{ produto_id?: number; quantidade?: number }>) ?? []).map((i) => ({
      produto_id: Number(i.produto_id ?? 0),
      quantidade: Number(i.quantidade ?? 0),
    })),
    origem: "painel",
  });
  if (!result.ok) return c.json({ error: result.error }, result.status);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(settings, tenant, c.env as Record<string, unknown>);
  const fila = await carregarPedidoFila(tenant, Number(result.pedido.id));
  if (fila) await gerarFilaParaPedido(tenant, fila, shopName);
  return c.json(result, 201);
});

ownerRoutes.patch("/api/owner/pedidos/:id/status", async (c) => {
  const quem = await guard(c);
  if (!quem) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    status?: string; forma_pagamento?: string; pagamento_confirmado?: boolean;
  } | null;
  if (quem.papel === "entregador" && !(await pedidoDoEntregador(tenant, id))) {
    return c.json({ error: "Pedido não encontrado." }, 404);
  }
  const pedido = await getPedido(tenant, id) as { status: string; forma_pagamento: string } | null;
  if (!pedido) return c.json({ error: "Pedido não encontrado." }, 404);
  const next = String(body?.status ?? "");
  // O entregador só marca a saída e a entrega; cancelar e preparar ficam
  // com o dono e o atendente.
  if (quem.papel === "entregador" && !STATUS_DO_ENTREGADOR.includes(next)) {
    return c.json({ error: "O entregador só marca saída para entrega e entregue." }, 403);
  }
  if (!canTransition(pedido.status, next)) {
    return c.json({ error: `Não dá para ir de ${pedido.status} para ${next}.` }, 400);
  }
  if (next === "entregue") {
    const forma = body?.forma_pagamento || pedido.forma_pagamento;
    if (!isValidFormaPagamento(forma)) {
      return c.json({ error: "Informe a forma de pagamento para entregar." }, 400);
    }
    await run(
      `UPDATE pedidos SET status = ?, forma_pagamento = ?, pagamento_confirmado = 1,
       updated_at = datetime('now') WHERE tenant_id = ? AND id = ?`,
      [next, forma, tenant, id],
    );
    await cancelarFilaPendente(tenant, id);
    await contarEntrega(tenant, id);
  } else if (next === "cancelado") {
    await devolverEstoque(tenant, id);
    await run(
      `UPDATE pedidos SET status = 'cancelado', updated_at = datetime('now')
       WHERE tenant_id = ? AND id = ?`,
      [tenant, id],
    );
    await cancelarFilaPendente(tenant, id);
  } else {
    await run(
      `UPDATE pedidos SET status = ?, updated_at = datetime('now')
       WHERE tenant_id = ? AND id = ?`,
      [next, tenant, id],
    );
  }
  return c.json({ pedido: await getPedido(tenant, id) });
});

ownerRoutes.get("/api/owner/produtos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  return c.json({
    produtos: await query(
      "SELECT * FROM produtos WHERE tenant_id = ? ORDER BY category, name",
      [tenant],
    ),
  });
});

ownerRoutes.post("/api/owner/produtos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || !String(body.name ?? "").trim()) {
    return c.json({ error: "Informe o nome do produto." }, 400);
  }
  const inserted = await run(
    `INSERT INTO produtos (tenant_id, name, description, category, price, cost, stock, low_stock_alert, unit, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      tenant,
      String(body.name).trim(),
      String(body.description ?? "").trim(),
      String(body.category ?? "").trim(),
      Number(body.price ?? 0),
      Number(body.cost ?? 0),
      Number(body.stock ?? 0),
      Number(body.low_stock_alert ?? 5),
      String(body.unit ?? "un"),
    ],
  );
  return c.json({ id: inserted.lastInsertRowid }, 201);
});

ownerRoutes.patch("/api/owner/produtos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const existing = await get("SELECT id FROM produtos WHERE tenant_id = ? AND id = ?", [tenant, id]);
  if (!existing) return c.json({ error: "Produto não encontrado." }, 404);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  await run(
    `UPDATE produtos SET
       name = COALESCE(?, name), description = COALESCE(?, description),
       category = COALESCE(?, category), price = COALESCE(?, price),
       cost = COALESCE(?, cost), stock = COALESCE(?, stock),
       low_stock_alert = COALESCE(?, low_stock_alert), unit = COALESCE(?, unit),
       active = COALESCE(?, active), updated_at = datetime('now')
     WHERE tenant_id = ? AND id = ?`,
    [
      body.name !== undefined ? String(body.name) : null,
      body.description !== undefined ? String(body.description) : null,
      body.category !== undefined ? String(body.category) : null,
      body.price !== undefined ? Number(body.price) : null,
      body.cost !== undefined ? Number(body.cost) : null,
      body.stock !== undefined ? Number(body.stock) : null,
      body.low_stock_alert !== undefined ? Number(body.low_stock_alert) : null,
      body.unit !== undefined ? String(body.unit) : null,
      body.active !== undefined ? (body.active ? 1 : 0) : null,
      tenant, id,
    ],
  );
  return c.json({ produto: await get("SELECT * FROM produtos WHERE tenant_id = ? AND id = ?", [tenant, id]) });
});

ownerRoutes.post("/api/owner/produtos/:id/estoque", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { delta?: number } | null;
  const produto = await get<{ stock: number }>(
    "SELECT stock FROM produtos WHERE tenant_id = ? AND id = ?", [tenant, id],
  );
  if (!produto) return c.json({ error: "Produto não encontrado." }, 404);
  const delta = Number(body?.delta ?? 0);
  if (!Number.isInteger(delta) || delta === 0) {
    return c.json({ error: "Informe a quantidade (positiva ou negativa)." }, 400);
  }
  if (delta < 0) {
    const next = applyStockDecrement(produto.stock, Math.abs(delta));
    if (next === null) return c.json({ error: "Estoque insuficiente." }, 409);
    await run(
      "UPDATE produtos SET stock = ?, updated_at = datetime('now') WHERE tenant_id = ? AND id = ?",
      [next, tenant, id],
    );
    return c.json({ stock: next });
  }
  const next = produto.stock + delta;
  await run(
    "UPDATE produtos SET stock = ?, updated_at = datetime('now') WHERE tenant_id = ? AND id = ?",
    [next, tenant, id],
  );
  return c.json({ stock: next });
});

ownerRoutes.get("/api/owner/clientes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const clientes = await query(
    "SELECT * FROM clientes WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  const withRec: unknown[] = [];
  for (const cl of clientes as Array<{ id: number }>) {
    const rec = await recorrenciaCliente(tenant, cl.id);
    withRec.push({ ...cl, ...rec });
  }
  return c.json({ clientes: withRec });
});

ownerRoutes.patch("/api/owner/clientes/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const existing = await get("SELECT id FROM clientes WHERE tenant_id = ? AND id = ?", [tenant, id]);
  if (!existing) return c.json({ error: "Cliente não encontrado." }, 404);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  await run(
    `UPDATE clientes SET
       name = COALESCE(?, name), phone = COALESCE(?, phone),
       endereco = COALESCE(?, endereco), bairro = COALESCE(?, bairro),
       nao_receber_whatsapp = COALESCE(?, nao_receber_whatsapp),
       updated_at = datetime('now')
     WHERE tenant_id = ? AND id = ?`,
    [
      body.name !== undefined ? String(body.name) : null,
      body.phone !== undefined ? String(body.phone) : null,
      body.endereco !== undefined ? String(body.endereco) : null,
      body.bairro !== undefined ? String(body.bairro) : null,
      body.nao_receber_whatsapp !== undefined ? (body.nao_receber_whatsapp ? 1 : 0) : null,
      tenant, id,
    ],
  );
  return c.json({ cliente: await get("SELECT * FROM clientes WHERE tenant_id = ? AND id = ?", [tenant, id]) });
});

ownerRoutes.get("/api/owner/bairros", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  return c.json({
    bairros: await query("SELECT * FROM bairros WHERE tenant_id = ? ORDER BY nome", [tenant]),
  });
});

ownerRoutes.post("/api/owner/bairros", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { nome?: string; taxa_entrega?: number } | null;
  if (!body?.nome?.trim()) return c.json({ error: "Informe o nome do bairro." }, 400);
  const vaga = await podeCriarBairro(tenant);
  if (!vaga.ok) return c.json({ error: vaga.error }, 403);
  const inserted = await run(
    "INSERT INTO bairros (tenant_id, nome, taxa_entrega) VALUES (?, ?, ?)",
    [tenant, body.nome.trim(), Number(body.taxa_entrega ?? 0)],
  );
  return c.json({ id: inserted.lastInsertRowid }, 201);
});

ownerRoutes.patch("/api/owner/bairros/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  await run(
    `UPDATE bairros SET
       nome = COALESCE(?, nome), taxa_entrega = COALESCE(?, taxa_entrega),
       ativo = COALESCE(?, ativo), updated_at = datetime('now')
     WHERE tenant_id = ? AND id = ?`,
    [
      body.nome !== undefined ? String(body.nome) : null,
      body.taxa_entrega !== undefined ? Number(body.taxa_entrega) : null,
      body.ativo !== undefined ? (body.ativo ? 1 : 0) : null,
      tenant, id,
    ],
  );
  return c.json({ bairro: await get("SELECT * FROM bairros WHERE tenant_id = ? AND id = ?", [tenant, id]) });
});

ownerRoutes.get("/api/owner/pix", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const env = c.env as Record<string, unknown>;
  const pix = pixDaLoja(settings, tenant, env, nomeDaLoja(settings, tenant, env));
  const valor = Number(c.req.query("valor") ?? 0);
  const txid = c.req.query("txid") ?? "FACIN";
  if (!pix) {
    return c.json({ configurado: false, payload: "" });
  }
  return c.json({
    configurado: true,
    payload: buildPixPayload({ ...pix, valor, txid }),
  });
});
