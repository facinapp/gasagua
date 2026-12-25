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
 * do segredo do tenant, do papel, do id da conta e do hash da senha
 * (`segredoEquipe`), que a guarda do dono não aceita. Por isso ele cai
 * sozinho quando a pessoa sai da equipe, muda de papel ou troca a senha.
 * Ele só abre a lista de rotas do papel (`ROTAS_EQUIPE`): o entregador vê
 * os pedidos em andamento e marca saída e entrega; o atendente também
 * lança pedido e consulta produtos, bairros e clientes. Caixa, plano,
 * pessoas, configurações e troca de endereço ficam só com o dono.
 */
import { get, query, run } from "../db.ts";
import {
  signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret,
} from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export type Papel = "dono" | "atendente" | "entregador";
export type PapelEquipe = Exclude<Papel, "dono">;

export interface OwnerClaims {
  tenant: string;
  papel: Papel;
  iss?: string;
  /** Conta da equipe (tenant_contas.id). Só no token da equipe. */
  contaId?: number;
}

export { isValidPin, isValidPinNovo };

/** Mensagem do PIN novo (criar ou trocar). O login aceita os antigos de 4 dígitos. */
export const ERRO_PIN_NOVO = "PIN inválido. Use de 6 a 8 dígitos.";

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

/** Comparação em tempo constante (não vaza o tamanho do prefixo certo). */
function iguais(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * O pedido traz o segredo do suporte (`x-facin-suporte` igual a
 * FACIN_SUPORTE_TOKEN)? Sem o segredo configurado no Worker, nunca.
 */
export function pedidoDoSuporte(c: Ctx): boolean {
  const segredo = c.env?.FACIN_SUPORTE_TOKEN;
  if (typeof segredo !== "string" || !segredo) return false;
  return iguais(segredo, c.req?.header?.("x-facin-suporte") ?? "");
}

/**
 * Primeiro PIN do tenant piloto (`default`), só numa instalação nova, quando
 * ainda não existe nenhuma linha em `owner_auth`, e só pelo suporte (header
 * `x-facin-suporte` com FACIN_SUPORTE_TOKEN): num banco sem conta nenhuma, o
 * primeiro anônimo criava o PIN do piloto. Revendas de verdade nascem no
 * cadastro já com a linha criada, então nunca passam por aqui, e ninguém
 * "reserva" ou toma uma revenda criando um PIN para ela.
 */
export async function podeCriarPrimeiroPin(tenant: string, c?: Ctx): Promise<boolean> {
  if (tenant !== DEFAULT_TENANT) return false;
  if (!c || !pedidoDoSuporte(c)) return false;
  const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
  return (any?.count ?? 0) === 0;
}

/**
 * Cria o PIN do dono do piloto. `status` 404 quando o tenant não pode criar
 * PIN por aqui, 409 quando já existe acesso, 400 quando o PIN é inválido.
 * Nunca sobrescreve uma linha existente de `owner_auth`.
 */
export async function setupOwnerPin(
  c: Ctx,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso desta revenda já está criado — entre com o PIN ou com a conta." };
  if (!(await podeCriarPrimeiroPin(tenant, c))) {
    return { ok: false, status: 404, error: "Revenda não encontrada. Para criar a sua, faça o cadastro com e-mail e senha." };
  }
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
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

/** Conta da equipe que assina o token: id, papel e hash da senha. */
export interface ContaEquipe {
  id: number;
  papel: PapelEquipe;
  senha_hash: string;
}

/**
 * Segredo do token da equipe: derivado do segredo do tenant, do papel, da
 * conta e do hash da senha. Apagar a conta, mudar o papel ou trocar a senha
 * invalida o token antigo sem precisar de lista de tokens.
 */
export function segredoEquipe(jwtSecret: string, conta: ContaEquipe): string {
  return `${jwtSecret}:equipe:${conta.papel}:${conta.id}:${conta.senha_hash}`;
}

/** Papel da equipe. Qualquer outro valor (inclusive desconhecido) não é equipe. */
export function papelEquipe(valor: unknown): PapelEquipe | null {
  return valor === "atendente" || valor === "entregador" ? valor : null;
}

/**
 * Conta de dono: só `dono`, vazio ou NULL (contas antigas, de antes da
 * coluna). Um papel desconhecido não vira dono: o login recusa.
 */
export function papelDono(valor: unknown): boolean {
  return valor === null || valor === undefined || valor === "" || valor === "dono";
}

/** Token de 24h da equipe. Não abre nenhuma rota do dono fora de ROTAS_EQUIPE. */
export async function tokenDaEquipe(tenant: string, jwtSecret: string, conta: ContaEquipe): Promise<string> {
  return signOwnerToken(segredoEquipe(jwtSecret, conta), tenant, 24 * 60 * 60);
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

/**
 * Pedidos que o entregador enxerga: os em preparo e em rota, e os entregues
 * hoje. O histórico (com nome, telefone e endereço de todo cliente que já
 * pediu) fica com o dono e o atendente. Trecho de SQL sobre o alias `p`.
 */
export const RECORTE_ENTREGADOR =
  "(p.status IN ('em_preparo', 'em_rota') OR (p.status = 'entregue' AND date(p.updated_at) = date('now')))";

export function rotaDaEquipe(papel: PapelEquipe, method: string, path: string): boolean {
  return ROTAS_EQUIPE[papel].some(([m, re]) => m === method.toUpperCase() && re.test(path));
}

/**
 * Token da equipe deste tenant, em qualquer rota. Só para a guarda decidir
 * 401 ou 403. Confere contra as contas da equipe que existem AGORA: conta
 * apagada, papel trocado ou senha trocada não passam.
 */
export async function verifyEquipe(c: Ctx): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const token = bearerDe(c);
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  const contas = await query<{ id: number; papel: string; senha_hash: string }>(
    "SELECT id, papel, senha_hash FROM tenant_contas WHERE tenant_id = ? AND papel IN ('atendente', 'entregador') AND senha_hash <> ''",
    [tenant],
  ).catch(() => []);
  for (const conta of contas) {
    const papel = papelEquipe(conta.papel);
    if (!papel) continue;
    if (await verifyOwnerToken(token, segredoEquipe(row.jwt_secret, { id: conta.id, papel, senha_hash: conta.senha_hash }), tenant)) {
      return { tenant, papel, iss: "equipe", contaId: conta.id };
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
 * dono, e só quando ainda não há PIN. Trocar um PIN existente é por
 * `trocarPin`, que pede o PIN atual ou a senha da conta.
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 409; error?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para esta revenda." };
  return { ok: true };
}

/**
 * Troca o segredo que assina os tokens do tenant (depois de trocar senha).
 * Todo token antigo, do dono e da equipe, deixa de valer. Devolve o novo.
 */
export async function girarSegredo(tenant: string): Promise<string> {
  const novo = generateJwtSecret();
  await run("UPDATE owner_auth SET jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ?", [novo, tenant]);
  return novo;
}

/**
 * Além do token, quem troca PIN ou senha do dono prova que é o dono: o PIN
 * da revenda ou a senha de uma conta de dono dela. `sem_como` quando a
 * revenda não tem nem PIN nem conta de dono com senha (conta só do Google):
 * aí não há o que pedir além do token.
 */
export async function provaDoDono(
  tenant: string,
  atual: { pin?: string; senha?: string },
): Promise<"confere" | "nao_confere" | "sem_como"> {
  const row = await getOwnerAuth(tenant);
  const donos = (await query<{ senha_hash: string; papel: string | null }>(
    "SELECT senha_hash, papel FROM tenant_contas WHERE tenant_id = ? AND senha_hash <> ''",
    [tenant],
  )).filter((conta) => papelDono(conta.papel));
  if (!row?.pin_hash && donos.length === 0) return "sem_como";
  if (row?.pin_hash && atual.pin && isValidPin(atual.pin) && await verifyPin(atual.pin, row.pin_hash)) return "confere";
  if (atual.senha) {
    for (const conta of donos) if (await verifyPin(atual.senha, conta.senha_hash)) return "confere";
  }
  return "nao_confere";
}

/**
 * Troca (ou cria) o PIN do dono. Já havendo PIN, pede o PIN atual OU a senha
 * de uma conta de dono da revenda: só o token (de um aparelho esquecido
 * aberto, ou roubado) não basta para trocar o PIN e tirar o dono. Quem chama
 * confere o token do dono e conta a tentativa no limite. Troca o segredo do
 * tenant: todo token antigo, do dono e da equipe, cai. Devolve o segredo novo.
 */
export async function trocarPin(
  tenant: string,
  pinNovo: string,
  atual: { pin?: string; senha?: string },
): Promise<{ ok: true; segredo: string } | { ok: false; status: 400 | 401; error: string }> {
  if (!isValidPinNovo(pinNovo)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  if (row.pin_hash && (await provaDoDono(tenant, atual)) !== "confere") {
    return { ok: false, status: 401, error: "Informe o PIN atual ou a senha da conta." };
  }
  const segredo = generateJwtSecret();
  await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ?",
    [await hashPin(pinNovo), segredo, tenant],
  );
  return { ok: true, segredo };
}
