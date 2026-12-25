/**
 * Configurações — expediente, WhatsApp, endereço, retorno e o Pix da
 * própria revenda. Só o dono.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, saveSettings, parseHorarios, defaultSettings, chavePixValida } from "../lib/settings.ts";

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
  let pixChave = current.pix_chave;
  // Pix da própria revenda: CPF/CNPJ, celular +55, e-mail ou chave aleatória.
  if (body.pix_chave !== undefined) {
    pixChave = String(body.pix_chave ?? "").trim();
    if (!chavePixValida(pixChave)) {
      return c.json({ error: "Chave Pix inválida. Use CPF ou CNPJ (só números), celular com +55, e-mail ou a chave aleatória." }, 400);
    }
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
    pix_chave: pixChave,
    pix_nome: typeof body.pix_nome === "string" ? body.pix_nome.trim().slice(0, 25) : current.pix_nome,
    pix_cidade: typeof body.pix_cidade === "string" ? body.pix_cidade.trim().slice(0, 15) : current.pix_cidade,
  };
  await saveSettings(tenant, next);
  return c.json(next);
});
