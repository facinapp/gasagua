/**
 * Tenancy facin — nível 2 (dentro do produto).
 *
 * Nível 1 é duro e não está aqui: 1 subdomínio = 1 produto = 1 Worker + 1 D1.
 * `gasagua.facin.app` só enxerga o D1 `db-gasagua`.
 *
 * Nível 2 é este arquivo: dentro do D1 do produto, cada empresa cliente é
 * um `tenant_id`, e TODA query é filtrada por ele. O tenant do pedido vem,
 * nesta ordem:
 *   1. variável de contexto `tenantId` (definida pelo middleware);
 *   2. parâmetro `?tenant=` da URL (cadastro e vitrine no staging);
 *   3. header `x-facin-tenant` (painel do dono e testes multi-tenant);
 *   4. variável de ambiente `FACIN_TENANT_ID` (um tenant por deploy);
 *   5. `default` — o tenant do piloto.
 */

export const DEFAULT_TENANT = "default";

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function resolveTenantId(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  get?: (key: string) => unknown;
}): string {
  try {
    const fromContext = c.get?.("tenantId");
    if (typeof fromContext === "string" && TENANT_RE.test(fromContext)) return fromContext;
  } catch { /* contexto sem tenant — segue */ }
  try {
    // Link digitado com maiúscula ou espaço (`?tenant=Gas-Do-Ze`) é o mesmo
    // endereço: antes caía no piloto `default`.
    const fromQuery = c.req?.query?.("tenant");
    const normalizado = typeof fromQuery === "string" ? fromQuery.trim().toLowerCase() : "";
    if (normalizado && TENANT_RE.test(normalizado)) return normalizado;
  } catch { /* sem query — segue */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
  const fromEnv = c.env?.FACIN_TENANT_ID;
  if (typeof fromEnv === "string" && TENANT_RE.test(fromEnv)) return fromEnv;
  return DEFAULT_TENANT;
}

export function tenantId(c: Parameters<typeof resolveTenantId>[0]): string {
  return resolveTenantId(c);
}

export function productFromHost(host: string | undefined): string {
  if (!host) return "gasagua";
  const clean = host.split(":")[0].toLowerCase();
  if (clean.endsWith(".facin.app")) return clean.slice(0, -".facin.app".length) || "gasagua";
  return "gasagua";
}

export function slugifyTenant(nome: string): string {
  const slug = (nome ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return slug;
}

export function isValidTenantSlug(slug: string): boolean {
  return TENANT_RE.test(slug ?? "") && slug !== "default";
}

/** `?tenant=` veio e não é um endereço válido (nem depois de normalizar)? */
export function tenantDaQueryInvalido(c: { req?: { query?: (name: string) => string | undefined | null } }): boolean {
  const q = c.req?.query?.("tenant");
  if (typeof q !== "string" || q === "") return false;
  return !TENANT_RE.test(q.trim().toLowerCase());
}
