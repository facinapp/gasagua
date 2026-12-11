/**
 * Lista "Hora de voltar" — clientes sem pedido há tempo.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings } from "../lib/settings.ts";
import { listarRecompra, listarRetorno } from "../lib/retencao.ts";
import { recompraMessage, retornoMessage, waMeLink } from "../../shared/mensagens.ts";
import { painelPlano } from "../lib/plg.ts";

export const retencaoRoutes = new Hono();

retencaoRoutes.get("/api/retencao/voltar", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const plano = await painelPlano(tenant);
  const settings = await getSettings(tenant);
  if (!plano.recursos.retorno) {
    return c.json({
      bloqueado: true,
      retorno_dias: settings.retorno_dias,
      clientes: [],
      recompra: [],
      error: "A lista de recompra e a hora de voltar fazem parte do plano pago.",
      proposta: plano.proposta,
    });
  }
  const hoje = new Date().toISOString().slice(0, 10);
  const lista = await listarRetorno(tenant, settings.retorno_dias, hoje);
  const perto = await listarRecompra(tenant, settings.retorno_dias, hoje);
  const shopName = settings.nome || (c.env?.FACIN_SHOP_NAME as string) || "Gás e Água Piloto";
  return c.json({
    bloqueado: false,
    retorno_dias: settings.retorno_dias,
    clientes: lista.map((r) => {
      const mensagem = retornoMessage({
        shopName,
        clientName: r.cliente_name,
        diasSemPedido: r.dias_sem_pedido,
      });
      return { ...r, mensagem, whatsapp_link: waMeLink(r.cliente_phone, mensagem) };
    }),
    recompra: perto.map((r) => {
      const mensagem = recompraMessage({ shopName, clientName: r.cliente_name });
      return { ...r, mensagem, whatsapp_link: waMeLink(r.cliente_phone, mensagem) };
    }),
  });
});
