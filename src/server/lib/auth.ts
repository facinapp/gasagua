/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que a empresa ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todas as revendas, e o Access aceitava o tenant de qualquer header.
 *
 * O token do dono só vale se foi assinado com o `jwt_secret` deste tenant e
 * traz este tenant no claim.
 *
 * Equipe (atendente e entregador): entra com e-mail e senha, mas NUNCA
 * recebe o token do dono. O token dela é assinado com um segredo derivado
 * do segredo do tenant e do papel (`segredoEquipe`), que a guarda do dono
 * não aceita. Ele só abre a lista de rotas do papel (`ROTAS_EQUIPE`): o
 * entregador vê os pedidos e marca saída e entrega; o atendente também
 * lança pedido e consulta produtos, bairros e clientes. Caixa, plano,
 * pessoas, configurações e troca de endereço ficam só com o dono.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, generateJwtSecret } from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export type Papel = "dono" | "atendente" | "entregador";
export type PapelEquipe = Exclude<Papel, "dono">;

export interface OwnerClaims {
  tenant: string;
  papel: Papel;
  iss?: string;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

type Ctx = {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; method?: string; path?: string };
};

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/**
 * Primeiro PIN do tenant piloto (`default`), só numa instalação nova, quando
 * ainda não existe nenhuma linha em `owner_auth`. Revendas de verdade nascem
 * no cadastro já com a linha criada, então nunca passam por aqui, e ninguém
 * "reserva" ou toma uma revenda criando um PIN para ela.
 */
export async function podeCriarPrimeiroPin(tenant: string): Promise<boolean> {
  if (tenant !== DEFAULT_TENANT) return false;
  const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
  return (any?.count ?? 0) === 0;
}

/**
 * Cria o PIN do dono do piloto. `status` 404 quando o tenant não pode criar
 * PIN por aqui, 409 quando já existe acesso, 400 quando o PIN é inválido.
 * Nunca sobrescreve uma linha existente de `owner_auth`.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso desta revenda já está criado — entre com o PIN ou com a conta." };
  if (!(await podeCriarPrimeiroPin(tenant))) {
    return { ok: false, status: 404, error: "Revenda não encontrada. Para criar a sua, faça o cadastro com e-mail e senha." };
  }
  if (!isValidPin(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso desta revenda já está criado — entre com o PIN ou com a conta." };
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta revenda." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

function bearerDe(c: Ctx): string {
  const auth = c.req?.header?.("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

/**
 * Valida o token do DONO do tenant do pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do tenant do pedido passa; o token da
 * equipe nunca passa aqui.
 */
export async function verifyOwner(c: Ctx): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const token = bearerDe(c);
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  return { tenant, papel: "dono", iss: "facin" };
}

/* ---------- Equipe (atendente e entregador) ---------- */

/** Segredo do token da equipe: derivado do segredo do tenant e do papel. */
export function segredoEquipe(jwtSecret: string, papel: PapelEquipe): string {
  return `${jwtSecret}:equipe:${papel}`;
}

export function papelEquipe(valor: unknown): PapelEquipe | null {
  return valor === "atendente" || valor === "entregador" ? valor : null;
}

/** Token de 24h da equipe. Não abre nenhuma rota do dono fora de ROTAS_EQUIPE. */
export async function tokenDaEquipe(tenant: string, jwtSecret: string, papel: PapelEquipe): Promise<string> {
  return signOwnerToken(segredoEquipe(jwtSecret, papel), tenant, 24 * 60 * 60);
}

const ROTAS_ENTREGADOR: Array<[string, RegExp]> = [
  ["GET", /^\/api\/owner\/me$/],
  ["GET", /^\/api\/owner\/pedidos$/],
  ["GET", /^\/api\/owner\/pedidos\/\d+$/],
  ["PATCH", /^\/api\/owner\/pedidos\/\d+\/status$/],
];

/** Rotas que cada papel da equipe alcança. Todo o resto é só do dono. */
export const ROTAS_EQUIPE: Record<PapelEquipe, Array<[string, RegExp]>> = {
  entregador: ROTAS_ENTREGADOR,
  atendente: [
    ...ROTAS_ENTREGADOR,
    ["POST", /^\/api\/owner\/pedidos$/],
    ["GET", /^\/api\/owner\/produtos$/],
    ["GET", /^\/api\/owner\/bairros$/],
    ["GET", /^\/api\/owner\/clientes$/],
  ],
};

/** Status que o entregador pode marcar: saiu para entrega e entregue. */
export const STATUS_DO_ENTREGADOR = ["em_rota", "entregue"];

export function rotaDaEquipe(papel: PapelEquipe, method: string, path: string): boolean {
  return ROTAS_EQUIPE[papel].some(([m, re]) => m === method.toUpperCase() && re.test(path));
}

/** Token da equipe deste tenant, em qualquer rota. Só para a guarda decidir 401 ou 403. */
export async function verifyEquipe(c: Ctx): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const token = bearerDe(c);
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  for (const papel of ["atendente", "entregador"] as const) {
    if (await verifyOwnerToken(token, segredoEquipe(row.jwt_secret, papel), tenant)) {
      return { tenant, papel, iss: "equipe" };
    }
  }
  return null;
}

/**
 * Guarda de rota do dono: o token do dono, ou o da equipe quando a rota do
 * pedido está na lista do papel. Sem isso, null (a rota responde 401 ou,
 * com token da equipe, a guarda do index.ts responde 403).
 */
export async function requireOwner(c: Ctx): Promise<OwnerClaims | null> {
  const dono = await verifyOwner(c);
  if (dono) return dono;
  const equipe = await verifyEquipe(c);
  if (!equipe || equipe.papel === "dono") return null;
  if (!rotaDaEquipe(equipe.papel, c.req?.method ?? "GET", c.req?.path ?? "")) return null;
  return equipe;
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(c: Ctx): Promise<OwnerClaims | null> {
  return requireOwner(c);
}

/** Só o dono, nunca a equipe (plano, pessoas, senha, troca de endereço). */
export async function requireDono(c: Ctx): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * PIN de uma revenda que entrou pela conta (e-mail/Google): só com o token do
 * dono, e só quando ainda não há PIN. Trocar um PIN existente fica com o
 * suporte.
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 409; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para esta revenda." };
  return { ok: true };
}
