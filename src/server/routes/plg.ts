/**
 * Plano da revenda: leitura, ativação manual, rota do mês e pessoas do painel.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { hashPin } from "../lib/owner-crypto.ts";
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

plgRoutes.post("/api/owner/plano", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { plano?: string; usuarios_extras?: number } | null;
  const plano = body?.plano === "pago" ? "pago" : body?.plano === "gratis" ? "gratis" : "";
  if (!plano) return c.json({ error: "Informe o plano: grátis ou pago." }, 400);
  const extras = body?.usuarios_extras === undefined ? undefined : Number(body.usuarios_extras);
  if (extras !== undefined && (!Number.isInteger(extras) || extras < 0 || extras > 30)) {
    return c.json({ error: "Informe as pessoas extras entre 0 e 30." }, 400);
  }
  const atual = await painelPlano(tenantId(c));
  const next = await definirPlano(
    tenantId(c),
    plano as PlanoCodigo,
    extras === undefined ? atual.usuarios.extras : extras,
  );
  return c.json(next);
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
