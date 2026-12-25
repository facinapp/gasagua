/**
 * Plano da revenda: leitura, rota do mês e pessoas do painel.
 *
 * O plano pago vem do thelinkpays (lib/thelinkpays.ts) ou do suporte do
 * facin (/api/suporte/plano, com segredo próprio). O dono nunca se promove
 * ao pago nem ganha pessoas extras pelo painel. Plano e pessoas são só do
 * dono: o token da equipe não abre estas rotas.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireDono as requireOwner } from "../lib/auth.ts";
import { hashPin } from "../core/cripto.ts";
import {
  definirPlano, painelPlano, podeAdicionarPessoa, resumoRota, type PlanoCodigo,
} from "../lib/plg.ts";

export const plgRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

plgRoutes.get("/api/owner/plano", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json(await painelPlano(tenantId(c)));
});

/** Lê plano e pessoas extras do corpo. Erro de validação vira string. */
function lerPlano(body: { plano?: string; usuarios_extras?: number } | null):
  { plano: PlanoCodigo; extras?: number } | string {
  const plano = body?.plano === "pago" ? "pago" : body?.plano === "gratis" ? "gratis" : "";
  if (!plano) return "Informe o plano: grátis ou pago.";
  const extras = body?.usuarios_extras === undefined ? undefined : Number(body.usuarios_extras);
  if (extras !== undefined && (!Number.isInteger(extras) || extras < 0 || extras > 30)) {
    return "Informe as pessoas extras entre 0 e 30.";
  }
  return { plano, extras };
}

// O dono só volta para o grátis. O pago e as pessoas extras custam
// dinheiro: vêm da assinatura no thelinkpays ou do suporte, nunca daqui
// (antes qualquer dono fazia {plano:"pago"} e furava o teto de pedidos).
plgRoutes.post("/api/owner/plano", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { plano?: string; usuarios_extras?: number } | null;
  const lido = lerPlano(body);
  if (typeof lido === "string") return c.json({ error: lido }, 400);
  const atual = await painelPlano(tenantId(c));
  if (lido.plano === "pago" || (lido.extras !== undefined && lido.extras !== atual.usuarios.extras)) {
    return c.json({ error: "O plano pago é assinado pelo botão Assinar o plano pago. Para pessoas extras, fale com o suporte." }, 403);
  }
  return c.json(await definirPlano(tenantId(c), "gratis", atual.usuarios.extras));
});

/** Comparação em tempo constante para o segredo do suporte. */
function segredoConfere(esperado: string, recebido: string): boolean {
  const a = new TextEncoder().encode(esperado);
  const b = new TextEncoder().encode(recebido);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * Ativação manual do plano pelo suporte do facin (nunca pelo dono).
 * Protegida pelo segredo FACIN_SUPORTE_TOKEN no header `x-facin-suporte`;
 * sem o segredo configurado no Worker, a rota fica desligada (503).
 * A revenda vem de `?tenant=` ou `x-facin-tenant` e tem de existir.
 */
plgRoutes.post("/api/suporte/plano", async (c) => {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  const esperado = typeof segredo === "string" ? segredo : "";
  if (!esperado) return c.json({ error: "A ativação manual do plano não está ligada neste ambiente." }, 503);
  if (!segredoConfere(esperado, c.req.header("x-facin-suporte") ?? "")) {
    return c.json({ error: "Acesso do suporte inválido." }, 401);
  }
  const tenant = tenantId(c as never);
  const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
  if (!existe) return c.json({ error: "Revenda não encontrada." }, 404);
  const body = await c.req.json().catch(() => null) as { plano?: string; usuarios_extras?: number } | null;
  const lido = lerPlano(body);
  if (typeof lido === "string") return c.json({ error: lido }, 400);
  const atual = await painelPlano(tenant);
  return c.json(await definirPlano(tenant, lido.plano, lido.extras ?? atual.usuarios.extras));
});

plgRoutes.get("/api/owner/rota", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const plano = await painelPlano(tenant);
  if (!plano.recursos.rota) {
    return c.json({
      bloqueado: true,
      error: "O resumo da rota por período faz parte do plano pago.",
      proposta: plano.proposta,
    });
  }
  const de = c.req.query("de") ?? "";
  const ate = c.req.query("ate") ?? "";
  const resumo = await resumoRota(tenant, de, ate);
  if (!resumo.ok) return c.json({ error: resumo.error }, 400);
  return c.json({ bloqueado: false, ...resumo });
});

plgRoutes.get("/api/owner/pessoas", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const plano = await painelPlano(tenant);
  const pessoas = await query(
    `SELECT id, email, nome, COALESCE(papel, 'dono') as papel
     FROM tenant_contas WHERE tenant_id = ? ORDER BY id`,
    [tenant],
  );
  return c.json({
    pessoas,
    usados: plano.usuarios.usados,
    limite: plano.usuarios.limite,
    podeAdicionar: plano.usuarios.usados < plano.usuarios.limite,
  });
});

plgRoutes.post("/api/owner/pessoas", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const vaga = await podeAdicionarPessoa(tenant);
  if (!vaga.ok) return c.json({ error: vaga.error }, 403);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; email?: string; senha?: string; papel?: string;
  } | null;
  const nome = String(body?.nome ?? "").trim();
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const papel = body?.papel === "atendente" ? "atendente" : "entregador";
  if (nome.length < 2) return c.json({ error: "Informe o nome." }, 400);
  if (!EMAIL_RE.test(email)) return c.json({ error: "Informe um e-mail válido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa ter ao menos 6 caracteres." }, 400);
  const existe = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?",
    [email],
  );
  if (existe) {
    return c.json({ error: existe.tenant_id === tenant
      ? "Este e-mail já está nesta revenda."
      : "Este e-mail já está em outra empresa." }, 409);
  }
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, papel) VALUES (?, ?, ?, ?, ?)",
    [tenant, email, nome, await hashPin(senha), papel],
  );
  return c.json({ ok: true }, 201);
});

/**
 * Tira alguém da equipe (atendente ou entregador). O token dessa pessoa cai
 * na hora: ele é assinado com o id da conta (lib/auth.ts). A conta do dono
 * não sai por aqui.
 */
plgRoutes.delete("/api/owner/pessoas/:id", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const conta = await get<{ papel: string | null }>(
    "SELECT papel FROM tenant_contas WHERE tenant_id = ? AND id = ?",
    [tenant, id],
  );
  if (!conta) return c.json({ error: "Pessoa não encontrada." }, 404);
  if (conta.papel !== "atendente" && conta.papel !== "entregador") {
    return c.json({ error: "A conta do dono não sai por aqui. Fale com o suporte." }, 403);
  }
  await run("DELETE FROM tenant_contas WHERE tenant_id = ? AND id = ?", [tenant, id]);
  return c.json({ ok: true });
});
