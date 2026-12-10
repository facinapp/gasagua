/**
 * Auth do dono — conta (e-mail/senha), PIN e Cloudflare Access.
 *
 * O PIN vive SÓ como hash (sal + SHA-256) na tabela `owner_auth` do D1.
 * O token da conta e o token do PIN são JWTs HMAC. A verificação usa o
 * `jwt_secret` da linha `owner_auth` do tenant resolvido (e, em seguida,
 * `FACIN_JWT_SECRET`, se o PIN de ambiente tiver assinado com ele).
 *
 * As rotas do dono aceitam QUALQUER credencial válida:
 *   - JWT do Cloudflare Access, quando o header é válido; ou
 *   - token do dono (conta ou PIN) cujo claim `tenant` é o tenant resolvido.
 * Sem credencial válida a resposta é 401. Não há modo aberto.
 *
 * Com CF_ACCESS_AUD="PREENCHER_APOS_ACCESS", o Access conta como desligado,
 * mas o token da conta ou do PIN continua obrigatório.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, isValidPin } from "./owner-crypto.ts";
import { verifyAccessRequest } from "./access.ts";
import { tenantId } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  email?: string;
  iss?: string;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

function envSecret(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_JWT_SECRET;
  return typeof env === "string" && env.length >= 16 ? env : null;
}

function envPin(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_OWNER_PIN;
  return typeof env === "string" && isValidPin(env) ? env : null;
}

export async function ownerHasPin(c: { env?: Record<string, unknown> }, tenant: string): Promise<boolean> {
  if (envPin(c)) return true;
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

export function accessConfigured(c: { env?: Record<string, unknown> }): boolean {
  const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
  const aud = c.env?.CF_ACCESS_AUD;
  return (
    typeof team === "string" && team.length > 0 &&
    typeof aud === "string" && aud.length > 0 && !aud.startsWith("PREENCHER_")
  );
}

export async function setupOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const existing = await getOwnerAuth(tenant);
  if (existing?.pin_hash) return { ok: false, error: "PIN já criado para esta empresa." };
  if (envPin(c)) return { ok: false, error: "PIN já criado para esta empresa." };
  const secret = crypto.randomUUID() + crypto.randomUUID();
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), secret],
  );
  return { ok: true };
}

export async function loginOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const env = envPin(c);
  if (env) {
    if (pin !== env) return { ok: false, error: "PIN incorreto." };
    const row = await getOwnerAuth(tenant);
    const secret = row?.jwt_secret || envSecret(c) || `facin:${tenant}:${env}`;
    return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
  }
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta empresa." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (!row.jwt_secret) return { ok: false, error: "Não foi possível entrar." };
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/**
 * Segredos que podem ter assinado o token deste tenant, nesta ordem:
 * o jwt_secret da linha owner_auth e, se existir, o segredo de ambiente
 * (PIN antigo assinado com FACIN_JWT_SECRET).
 */
async function ownerSecrets(
  c: { env?: Record<string, unknown> },
  tenant: string,
): Promise<string[]> {
  const row = await getOwnerAuth(tenant);
  const secrets: string[] = [];
  if (row?.jwt_secret) secrets.push(row.jwt_secret);
  const env = envSecret(c);
  if (env && !secrets.includes(env)) secrets.push(env);
  const pin = envPin(c);
  if (pin) {
    const derived = `facin:${tenant}:${pin}`;
    if (!secrets.includes(derived)) secrets.push(derived);
  }
  return secrets;
}

/** Bearer da conta ou do PIN. O claim `tenant` tem de ser o tenant resolvido. */
async function verifyOwnerBearer(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
  tenant: string,
): Promise<OwnerClaims | null> {
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  for (const secret of await ownerSecrets(c, tenant)) {
    if (await verifyOwnerToken(token, secret, tenant)) {
      return { tenant, iss: "pin" };
    }
  }
  return null;
}

/**
 * Credencial do dono: Access válido OU token da conta/PIN.
 * Sem credencial, null (a rota responde 401). Nunca modo aberto.
 */
export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  return verifyOwnerBearer(c, tenant);
}

export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Mesma regra de `requireOwner`: Access ou token do dono. Sem modo aberto. */
export async function requireOwnerStrict(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}
