/**
 * Mensagens manuais do dono — template com {nome}, disparo via wa.me.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { renderMensagem, waMeLink } from "../../shared/mensagens.ts";

export const mensagensRoutes = new Hono();

mensagensRoutes.get("/api/mensagens", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  return c.json({
    mensagens: await query(
      "SELECT * FROM mensagens_agendadas WHERE tenant_id = ? ORDER BY id DESC",
      [tenant],
    ),
  });
});

mensagensRoutes.post("/api/mensagens", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    titulo?: string; mensagem?: string; cliente_ids?: number[];
  } | null;
  if (!body || !String(body.mensagem ?? "").trim()) {
    return c.json({ error: "Informe a mensagem." }, 400);
  }
  const inserted = await run(
    `INSERT INTO mensagens_agendadas (tenant_id, titulo, mensagem, tipo, status)
     VALUES (?, ?, ?, 'manual', 'agendada')`,
    [tenant, String(body.titulo ?? "").trim(), String(body.mensagem).trim()],
  );
  const mensagemId = Number(inserted.lastInsertRowid);
  const ids = Array.isArray(body.cliente_ids) ? body.cliente_ids.filter((n) => Number.isInteger(n)) : [];
  const envios: Array<{ cliente_id: number; cliente_name: string; cliente_phone: string; mensagem: string; whatsapp_link: string }> = [];
  for (const clienteId of ids) {
    const cliente = await get<{ id: number; name: string; phone: string; nao_receber_whatsapp: number }>(
      "SELECT id, name, phone, COALESCE(nao_receber_whatsapp, 0) as nao_receber_whatsapp FROM clientes WHERE tenant_id = ? AND id = ?",
      [tenant, clienteId],
    );
    if (!cliente || cliente.nao_receber_whatsapp) continue;
    await run(
      "INSERT INTO mensagem_envios (tenant_id, mensagem_id, cliente_id, status) VALUES (?, ?, ?, 'pendente')",
      [tenant, mensagemId, clienteId],
    );
    const texto = renderMensagem(String(body.mensagem), cliente.name);
    envios.push({
      cliente_id: cliente.id,
      cliente_name: cliente.name,
      cliente_phone: cliente.phone,
      mensagem: texto,
      whatsapp_link: waMeLink(cliente.phone, texto),
    });
  }
  return c.json({ id: mensagemId, envios }, 201);
});

mensagensRoutes.post("/api/mensagens/envios/:id/enviado", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const row = await get("SELECT id FROM mensagem_envios WHERE tenant_id = ? AND id = ?", [tenant, id]);
  if (!row) return c.json({ error: "Envio não encontrado." }, 404);
  await run(
    `UPDATE mensagem_envios SET status = 'enviado', enviado_em = datetime('now')
     WHERE tenant_id = ? AND id = ?`,
    [tenant, id],
  );
  return c.json({ ok: true });
});
