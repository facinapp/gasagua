/**
 * Fila de WhatsApp manual — confirmação e saída para entrega.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { listarFila, marcarFilaEnviada } from "../lib/lembretes.ts";

export const lembretesRoutes = new Hono();

lembretesRoutes.get("/api/lembretes/fila", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  return c.json({ fila: await listarFila(tenant) });
});

lembretesRoutes.post("/api/lembretes/fila/:id/enviado", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const ok = await marcarFilaEnviada(tenant, id);
  if (!ok) return c.json({ error: "Item não encontrado." }, 404);
  return c.json({ ok: true });
});
