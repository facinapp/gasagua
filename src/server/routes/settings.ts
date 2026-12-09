/**
 * Configurações — expediente, WhatsApp, endereço, retorno.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, saveSettings, parseHorarios, defaultSettings } from "../lib/settings.ts";

export const settingsRoutes = new Hono();

settingsRoutes.get("/api/settings", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json(settings);
});

settingsRoutes.put("/api/settings", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const current = await getSettings(tenant);
  const horarios = body.horarios !== undefined ? parseHorarios(body.horarios) : current.horarios;
  if (body.horarios !== undefined && !horarios) {
    return c.json({ error: "Horários inválidos." }, 400);
  }
  const retorno = body.retorno_dias !== undefined ? Number(body.retorno_dias) : current.retorno_dias;
  if (!Number.isInteger(retorno) || retorno < 1 || retorno > 365) {
    return c.json({ error: "Dias de retorno inválidos." }, 400);
  }
  const next = {
    ...defaultSettings(),
    ...current,
    nome: body.nome !== undefined ? String(body.nome) : current.nome,
    whatsapp: body.whatsapp !== undefined ? String(body.whatsapp) : current.whatsapp,
    endereco: body.endereco !== undefined ? String(body.endereco) : current.endereco,
    horarios: horarios ?? current.horarios,
    retorno_dias: retorno,
    estoque_alerta_padrao: body.estoque_alerta_padrao !== undefined
      ? Number(body.estoque_alerta_padrao)
      : current.estoque_alerta_padrao,
  };
  await saveSettings(tenant, next);
  return c.json(next);
});
