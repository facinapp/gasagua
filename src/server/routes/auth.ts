/**
 * Auth de tenants — cadastro de revendas, login e Google.
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta da revenda (e-mail + senha),
 *     o tenant com slug único e o seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant. A conta do
 *     dono recebe o token do dono; atendente e entregador recebem o token
 *     da equipe, que só abre as rotas do papel (lib/auth.ts).
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta só pelo google_sub. Um e-mail que já tem conta sem Google
 *     recebe 409 (entre com a senha): ligar pelo e-mail entregava a pessoa
 *     a quem cadastrou o e-mail dela antes. Primeira vez cria o tenant.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/senha: o dono troca a senha de uma conta da revenda
 *     (ou cria a conta do dono, se ainda não existe). Senha de dono pede,
 *     além do token, o PIN da empresa ou a senha atual. Gente nova da equipe
 *     só por /api/owner/pessoas, que confere as vagas do plano. Troca o
 *     segredo do tenant: todo token antigo cai, e a resposta traz um novo.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant. Endereço em uso (por
 *     qualquer tabela, não só `tenants`) dá 409; nada do endereço novo é
 *     apagado, a não ser a linha de plano grátis que uma visita criou.
 *
 * Limites (core/limite.ts, `tentar`: conta antes de conferir, então pedidos
 * em paralelo não furam): login com 5 tentativas por e-mail ou 20 por IP em
 * 15 min bloqueia; cadastro (e-mail ou Google) no máximo 5 por IP por hora.
 *
 * O token é um JWT HMAC com o segredo do tenant (`owner_auth.jwt_secret`),
 * criado junto com a conta. Não existe mais entrada pelo Cloudflare Access.
 */
import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { requireDono, papelEquipe, papelDono, tokenDaEquipe, girarSegredo, provaDoDono } from "../lib/auth.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { painelPlano } from "../lib/plg.ts";
import { planoThelinkpays, sincronizarPlano, thelinkpaysLigado } from "../lib/thelinkpays.ts";
import { seedTenant } from "../seed.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Tabelas com tenant_id que acompanham a troca de slug: TODAS, inclusive
 * plano, uso do mês e configurações (senão o plano pago e o contador do mês
 * ficavam no endereço antigo e o teto de 200 pedidos zerava).
 */
export const TABELAS_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes", "produtos", "clientes",
  "bairros", "pedidos", "pedido_itens", "caixa_movimentos", "lembretes_fila",
  "mensagens_agendadas", "mensagem_envios", "tenant_plano", "uso_mensal", "uso_evento",
] as const;

/**
 * Linha de plano que nasce sozinha (leitura do plano de um endereço sem
 * revenda): grátis, sem extras, sem carência. É a única linha de um
 * endereço que pode ser apagada para dar lugar a uma revenda.
 */
const PLANO_SOLTO = "plano = 'gratis' AND usuarios_extras = 0 AND origem = 'manual' AND carencia_mes = ''";

/**
 * Endereço em uso: tem linha em `tenants` ou em QUALQUER tabela da revenda.
 * Uma revenda antiga do piloto (PIN pelo setup antigo, dados por ?tenant=)
 * pode não ter linha em `tenants`: olhar só ali entregava os dados dela a
 * quem pegasse o endereço, ou apagava tudo na troca.
 */
async function slugEmUso(slug: string): Promise<boolean> {
  if (slug === DEFAULT_TENANT) return true;
  if (await get("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [slug])) return true;
  // Endereço que uma revenda já usou e trocou: reservado para sempre.
  if (await get("SELECT slug FROM slugs_antigos WHERE slug = ?", [slug])) return true;
  for (const tabela of TABELAS_TENANT) {
    const filtro = tabela === "tenant_plano" ? ` AND NOT (${PLANO_SOLTO})` : "";
    const row = await get(`SELECT tenant_id FROM ${tabela} WHERE tenant_id = ?${filtro} LIMIT 1`, [slug]);
    if (row) return true;
  }
  return false;
}

/** Apaga só a linha de plano solta de um endereço livre (ver PLANO_SOLTO). */
async function limparPlanoSolto(slug: string): Promise<void> {
  await run(`DELETE FROM tenant_plano WHERE tenant_id = ? AND ${PLANO_SOLTO}`, [slug]);
}

async function tenantSecret(tenant: string): Promise<string> {
  const row = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (row?.jwt_secret) return row.jwt_secret;
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, generateJwtSecret()],
  );
  const criado = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  );
  return criado!.jwt_secret;
}

async function issueToken(tenant: string): Promise<string> {
  const secret = await tenantSecret(tenant);
  return signOwnerToken(secret, tenant, 24 * 60 * 60);
}

/**
 * Cria a revenda nova num endereço LIVRE (nunca num em uso: segue para
 * `-2`, `-3`...). O e-mail já foi conferido como livre por quem chama.
 */
async function criarRevenda(email: string, nomeEmpresa: string, googleSub?: string): Promise<string | null> {
  let slug = slugifyTenant(nomeEmpresa) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `gasagua-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  for (;;) {
    if (!(await slugEmUso(candidate))) {
      await limparPlanoSolto(candidate);
      // Dois cadastros ao mesmo tempo no mesmo nome: só um fica com o endereço.
      const res = await run("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeEmpresa]);
      if (res.changes) break;
    }
    candidate = `${slug}-${n++}`;
  }
  // Dois cadastros ao mesmo tempo com o mesmo e-mail: o segundo não cria a
  // conta (e-mail é UNIQUE) e devolve o endereço que acabou de reservar, em
  // vez de 500 com uma linha solta em `tenants`.
  const conta = await run(
    "INSERT OR IGNORE INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub, papel) VALUES (?, ?, ?, '', ?, 'dono')",
    [candidate, email, nomeEmpresa, googleSub ?? ""],
  );
  if (!conta.changes) {
    await run("DELETE FROM tenants WHERE tenant_id = ?", [candidate]);
    return null;
  }
  // O segredo do token nasce junto com a revenda: ninguém cria o acesso
  // dela de fora (o /api/owner/setup não vale para revenda cadastrada).
  await tenantSecret(candidate);
  await seedTenant(candidate);
  return candidate;
}

/** Token da conta: o do dono para `dono`, o da equipe para atendente/entregador. */
async function tokenDaConta(conta: { id: number; tenant_id: string; papel: string | null; senha_hash: string }):
  Promise<{ token: string; papel: string } | null> {
  const papel = papelEquipe(conta.papel);
  if (papel) {
    if (!conta.senha_hash) return null;
    const token = await tokenDaEquipe(conta.tenant_id, await tenantSecret(conta.tenant_id), {
      id: conta.id, papel, senha_hash: conta.senha_hash,
    });
    return { token, papel };
  }
  // Papel desconhecido não vira dono.
  if (!papelDono(conta.papel)) return null;
  return { token: await issueToken(conta.tenant_id), papel: "dono" };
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
  // Conta depois de validar o formulário (erro de digitação não bloqueia
  // quem divide o IP) e antes de olhar o e-mail.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const exists = await get("SELECT id FROM tenant_contas WHERE email = ?", [email]);
  if (exists) return c.json({ error: "Este e-mail já está cadastrado." }, 409);
  const tenant = await criarRevenda(email, nomeEmpresa);
  if (!tenant) return c.json({ error: "Este e-mail já está cadastrado." }, 409);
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
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha incorretos." }, 401);
  const chaveConta = `senha:${email}`;
  // Conta a tentativa ANTES de conferir: uma rajada em paralelo não fura o limite.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ id: number; tenant_id: string; senha_hash: string; papel: string | null }>(
    "SELECT id, tenant_id, senha_hash, papel FROM tenant_contas WHERE email = ?", [email],
  );
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    conta.senha_hash = await hashPin(senha);
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [conta.senha_hash, email]);
  }
  // Atendente e entregador nunca recebem o token do dono.
  const emitido = await tokenDaConta(conta);
  if (!emitido) return c.json({ error: "Esta conta não tem uma função válida no painel. Fale com o dono da revenda." }, 403);
  return c.json({ ok: true, token: emitido.token, tenant: conta.tenant_id, papel: emitido.papel });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_empresa?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // Só pelo google_sub. Ligar pelo e-mail entregava a pessoa à revenda de
  // quem cadastrou o e-mail dela antes (o cadastro não confirma e-mail).
  const conta = await get<{ id: number; tenant_id: string; senha_hash: string; papel: string | null; email: string }>(
    "SELECT id, tenant_id, senha_hash, papel, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  );
  if (conta) {
    // O código antigo gravava o `sub` de um token sem assinatura em qualquer
    // conta: um `google_sub` plantado não pode abrir a conta de outra
    // pessoa. O e-mail conferido pelo Google tem de ser o da conta.
    if (String(conta.email ?? "").trim().toLowerCase() !== String(claims.email ?? "").trim().toLowerCase()) {
      return c.json({ error: "Esta conta Google não confere com o e-mail da conta. Entre com o e-mail e a senha." }, 409);
    }
    const emitido = await tokenDaConta(conta);
    if (!emitido) return c.json({ error: "Esta conta não tem uma função válida no painel. Fale com o dono da revenda." }, 403);
    return c.json({ ok: true, token: emitido.token, tenant: conta.tenant_id, papel: emitido.papel, created: false });
  }
  const porEmail = await get("SELECT id FROM tenant_contas WHERE email = ?", [claims.email]);
  if (porEmail) {
    return c.json({ error: "Este e-mail já tem conta com senha. Entre com o e-mail e a senha." }, 409);
  }
  // Primeira entrada pelo Google cria a revenda: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nome = String(body?.nome_empresa ?? claims.nome ?? "").trim() || claims.email.split("@")[0];
  const tenant = await criarRevenda(claims.email, nome, claims.sub);
  if (!tenant) return c.json({ error: "Este e-mail já tem conta. Entre com o e-mail e a senha." }, 409);
  return c.json({ ok: true, token: await issueToken(tenant), tenant, papel: "dono", created: true }, 201);
});

authRoutes.post("/api/auth/senha", async (c) => {
  const owner = await requireDono(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; pin_atual?: string; senha_atual?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email)) return c.json({ error: "Informe um e-mail válido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa ter ao menos 6 caracteres." }, 400);
  const conta = await get<{ tenant_id: string; papel: string | null }>(
    "SELECT tenant_id, papel FROM tenant_contas WHERE email = ?",
    [email],
  );
  if (conta && conta.tenant_id !== owner.tenant) {
    return c.json({ error: "Este e-mail já está em outra empresa." }, 409);
  }
  // Senha de dono (ou a primeira conta do dono): além do token, o PIN atual
  // ou a senha atual. Só o token (roubado, ou de um aparelho esquecido
  // aberto) trocava a senha e depois o PIN, e tirava o dono. A senha de
  // atendente ou entregador o dono troca só com o token. Errar conta no
  // limite do PIN.
  if (!conta || papelDono(conta.papel)) {
    const chave = `pin:${owner.tenant}`;
    const espera = await tentar([[chave, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    const prova = await provaDoDono(owner.tenant, {
      pin: body?.pin_atual ? String(body.pin_atual) : undefined,
      senha: body?.senha_atual ? String(body.senha_atual) : undefined,
    });
    if (prova === "nao_confere") return c.json({ error: "Informe o PIN da empresa ou a senha atual." }, 401);
    await limparTentativas(chave);
  }
  const hash = await hashPin(senha);
  if (conta) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [hash, email]);
  } else {
    // Só a conta do próprio dono nasce aqui (revenda que entrava só pelo
    // PIN). Mais gente no painel é por Pessoas, que confere as vagas do
    // plano: daqui saíam co-donos sem limite no grátis.
    const temDono = await get(
      "SELECT id FROM tenant_contas WHERE tenant_id = ? AND COALESCE(papel, 'dono') NOT IN ('atendente', 'entregador')",
      [owner.tenant],
    );
    if (temDono) {
      return c.json({ error: "Para pôr outra pessoa no painel, use Ajustes › Pessoa do painel." }, 403);
    }
    await run(
      "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub, papel) VALUES (?, ?, ?, ?, '', 'dono')",
      [owner.tenant, email, email, hash],
    );
  }
  // Senha trocada: quem tinha um token antigo (de quem descobriu a senha)
  // sai. O dono continua com o token novo.
  const segredo = await girarSegredo(owner.tenant);
  return c.json({ ok: true, token: await signOwnerToken(segredo, owner.tenant, 24 * 60 * 60), tenant: owner.tenant });
});

/**
 * Troca o endereço (slug) da revenda. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte. O plano é
 * conferido no thelinkpays na hora (o local só é sincronizado quando o
 * dono abre a tela): quem já pagou e troca antes de sincronizar deixaria
 * a assinatura presa no endereço antigo.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireDono(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) {
    return c.json({ error: "Slug inválido. Use letras, números e hífen." }, 400);
  }
  if (slug === tenant) return c.json({ ok: true, tenant });
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  );
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  if (thelinkpaysLigado()) {
    await sincronizarPlano(tenant, true);
    const remoto = await planoThelinkpays(tenant);
    if (!remoto) {
      return c.json({ error: "Não consegui conferir o plano agora. Tente de novo em alguns minutos." }, 503);
    }
    if (remoto.plan === "paid") {
      return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
    }
  }
  if ((await painelPlano(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  // Em uso por qualquer tabela: recusa, nunca apaga dado de outra revenda.
  if (await slugEmUso(slug)) return c.json({ error: "Este link já está em uso." }, 409);
  // Só a linha de plano grátis que uma visita criou bateria na chave primária.
  await limparPlanoSolto(slug);
  // O endereço de agora fica reservado para sempre. A chave primária também
  // é a trava: de duas trocas ao mesmo tempo da mesma revenda, só uma grava
  // esta linha; a outra recebe 409 e não mexe em nada (antes as tabelas
  // podiam ficar divididas entre dois endereços).
  const reserva = await run("INSERT OR IGNORE INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, slug]);
  if (!reserva.changes) {
    return c.json({ error: "O endereço já está sendo trocado. Recarregue a página." }, 409);
  }
  // Só troca se ainda não trocou; outra revenda que pegou o mesmo endereço
  // novo no mesmo instante bate na chave primária de `tenants`.
  const movido = await run(
    "UPDATE OR IGNORE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''",
    [slug, tenant],
  );
  if (!movido.changes) {
    await run("DELETE FROM slugs_antigos WHERE slug = ? AND tenant_id = ?", [tenant, slug]);
    return c.json({ error: "Este link já está em uso." }, 409);
  }
  for (const table of TABELAS_TENANT) {
    await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
  }
  return c.json({ ok: true, tenant: slug, token: await issueToken(slug) });
});
