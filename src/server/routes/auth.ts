/**
 * Auth de tenants — cadastro de empresas, login e Access.
 */
import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug } from "../lib/tenancy.ts";
import { verifyAccessRequest } from "../lib/access.ts";
import { requireOwner } from "../lib/auth.ts";
import { signOwnerToken, hashPin, verifyPin } from "../lib/owner-crypto.ts";
import { seedTenant } from "../seed.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function tenantSecret(tenant: string): Promise<string> {
  const row = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (row?.jwt_secret) return row.jwt_secret;
  const secret = crypto.randomUUID() + crypto.randomUUID();
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, secret],
  );
  return secret;
}

async function issueToken(tenant: string): Promise<string> {
  const secret = await tenantSecret(tenant);
  return signOwnerToken(secret, tenant, 24 * 60 * 60);
}

function parseGoogleIdToken(idToken: string): { sub?: string; email?: string; name?: string } | null {
  try {
    const parts = idToken.split(".");
    if (parts.length !== 3) return null;
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (ch) => ch.charCodeAt(0)),
      ),
    ) as { sub?: string; email?: string; name?: string };
    return payload;
  } catch {
    return null;
  }
}

async function findOrCreateTenantForEmail(
  email: string, nomeEmpresa: string, googleSub?: string,
): Promise<{ tenant: string; created: boolean }> {
  const existing = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (existing?.tenant_id) {
    if (googleSub) {
      await run("UPDATE tenant_contas SET google_sub = ? WHERE email = ?", [googleSub, email]);
    }
    return { tenant: existing.tenant_id, created: false };
  }
  let slug = slugifyTenant(nomeEmpresa) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `gasagua-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  while (await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [candidate]).catch(() => null)) {
    candidate = `${slug}-${n++}`;
  }
  await run("INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeEmpresa]);
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, '', ?)",
    [candidate, email, nomeEmpresa, googleSub ?? ""],
  );
  await seedTenant(candidate);
  return { tenant: candidate, created: true };
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_empresa?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const email = String(body.email ?? "").trim().toLowerCase();
  const senha = String(body.senha ?? "");
  const nomeEmpresa = String(body.nome_empresa ?? body.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "Informe um e-mail válido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa ter ao menos 6 caracteres." }, 400);
  if (nomeEmpresa.length < 2) return c.json({ error: "Informe o nome da empresa." }, 400);
  const exists = await get("SELECT id FROM tenant_contas WHERE email = ?", [email]).catch(() => null);
  if (exists) return c.json({ error: "Este e-mail já está cadastrado." }, 409);
  const { tenant } = await findOrCreateTenantForEmail(email, nomeEmpresa);
  await run(
    "UPDATE tenant_contas SET senha_hash = ?, nome = ? WHERE email = ?",
    [await hashPin(senha), nomeEmpresa, email],
  );
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant, created: true }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const email = String(body.email ?? "").trim().toLowerCase();
  const senha = String(body.senha ?? "");
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash) return c.json({ error: "E-mail ou senha incorretos." }, 401);
  if (!(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  return c.json({ ok: true, token: await issueToken(conta.tenant_id), tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_empresa?: string } | null;
  const claims = parseGoogleIdToken(String(body?.id_token ?? ""));
  if (!claims?.email || !claims.sub) return c.json({ error: "Token Google inválido." }, 400);
  const nome = String(body?.nome_empresa ?? claims.name ?? claims.email.split("@")[0]);
  const { tenant, created } = await findOrCreateTenantForEmail(claims.email.toLowerCase(), nome, claims.sub);
  return c.json({ ok: true, token: await issueToken(tenant), tenant, created });
});

authRoutes.post("/api/auth/access/token", async (c) => {
  const access = await verifyAccessRequest(c);
  if (!access) return c.json({ error: "Access não autenticado." }, 401);
  const { tenant, created } = await findOrCreateTenantForEmail(
    access.email.toLowerCase(), access.email.split("@")[0],
  );
  return c.json({ ok: true, token: await issueToken(tenant), tenant, created });
});

authRoutes.post("/api/auth/access/cadastro", async (c) => {
  const access = await verifyAccessRequest(c);
  if (!access) return c.json({ error: "Access não autenticado." }, 401);
  const body = await c.req.json().catch(() => null) as { nome_empresa?: string } | null;
  const nome = String(body?.nome_empresa ?? "").trim() || access.email.split("@")[0];
  const { tenant, created } = await findOrCreateTenantForEmail(access.email.toLowerCase(), nome);
  return c.json({ ok: true, token: await issueToken(tenant), tenant, created });
});

authRoutes.post("/api/auth/senha", async (c) => {
  const owner = await requireOwner(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email)) return c.json({ error: "Informe um e-mail válido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa ter ao menos 6 caracteres." }, 400);
  const conta = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?",
    [email],
  ).catch(() => null);
  if (conta && conta.tenant_id !== owner.tenant) {
    return c.json({ error: "Este e-mail já está em outra empresa." }, 409);
  }
  const hash = await hashPin(senha);
  if (conta) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [hash, email]);
  } else {
    await run(
      "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, ?, '')",
      [owner.tenant, email, email, hash],
    );
  }
  return c.json({ ok: true });
});

authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) {
    return c.json({ error: "Slug inválido. Use letras, números e hífen." }, 400);
  }
  if (slug === tenant) return c.json({ ok: true, tenant });
  const taken = await get("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [slug]).catch(() => null);
  if (taken) return c.json({ error: "Este link já está em uso." }, 409);

  // Atualiza o tenant_id em todas as tabelas do tenant atual.
  const tables = [
    "tenants", "tenant_contas", "owner_auth", "configuracoes", "produtos",
    "clientes", "bairros", "pedidos", "pedido_itens", "caixa_movimentos",
    "lembretes_fila", "mensagens_agendadas", "mensagem_envios",
  ];
  await run("INSERT INTO tenants (tenant_id, nome, whatsapp) SELECT ?, nome, whatsapp FROM tenants WHERE tenant_id = ?", [slug, tenant]);
  for (const table of tables) {
    if (table === "tenants") continue;
    try {
      await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
    } catch { /* tabela pode não ter linhas */ }
  }
  await run("DELETE FROM tenants WHERE tenant_id = ?", [tenant]);
  return c.json({ ok: true, tenant: slug });
});
