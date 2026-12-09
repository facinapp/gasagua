/**
 * Lista "Hora de voltar" — clientes sem pedido há tempo.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings } from "../lib/settings.ts";
import { listarRetorno } from "../lib/retencao.ts";
import { retornoMessage, waMeLink } from "../../shared/mensagens.ts";

export const retencaoRoutes = new Hono();

retencaoRoutes.get("/api/retencao/voltar", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const hoje = new Date().toISOString().slice(0, 10);
  const lista = await listarRetorno(tenant, settings.retorno_dias, hoje);
  const shopName = settings.nome || (c.env?.FACIN_SHOP_NAME as string) || "Gás e Água Piloto";
  return c.json({
    retorno_dias: settings.retorno_dias,
    clientes: lista.map((r) => {
      const mensagem = retornoMessage({
        shopName,
        clientName: r.cliente_name,
        diasSemPedido: r.dias_sem_pedido,
      });
      return { ...r, mensagem, whatsapp_link: waMeLink(r.cliente_phone, mensagem) };
    }),
  });
});
