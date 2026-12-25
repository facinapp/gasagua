/**
 * Passe de produção: a rota do dono aceita o token da conta ou do PIN.
 * As variáveis do Access que sobrarem no Worker não abrem nada (o Access
 * saiu). Sem credencial, 401.
 * Token de outro tenant não passa. O nome da empresa vem de tenants.nome
 * quando configuracoes.nome está vazio, e o salvamento grava configuracoes.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { run } from "./db.ts";

const ACCESS_ENV = {
  CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
  CF_ACCESS_AUD: "00cba1b042424c297f2d910fabf5f8cc4c03e290efb9fcbba58152335502bef6",
};

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-teste", ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(headers ?? {}) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

const bearer = (token: string, tenant?: string) => ({
  authorization: `Bearer ${token}`,
  ...(tenant ? { "x-facin-tenant": tenant } : {}),
});

test("owner-strict: token de conta → rota de dono 200 sem header do Access", async () => {
  const { req } = setup(ACCESS_ENV);
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@gas.com",
      senha: "senha123",
      nome_empresa: "Gás da Dona",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@gas.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200, JSON.stringify(login.body));
  const token = login.body.token as string;
  const tenant = login.body.tenant as string;

  const pedidos = await req("/api/owner/pedidos", undefined, bearer(token, tenant));
  assert.equal(pedidos.res.status, 200, JSON.stringify(pedidos.body));
  assert.ok(Array.isArray(pedidos.body.pedidos));

  const resumo = await req("/api/owner/resumo", undefined, bearer(token, tenant));
  assert.equal(resumo.res.status, 200, JSON.stringify(resumo.body));
  assert.equal(resumo.body.shopName, "Gás da Dona");
});

test("owner-strict: sem token é 401, mesmo sem PIN e com Access", async () => {
  const { req } = setup(ACCESS_ENV);
  assert.equal((await req("/api/owner/resumo")).res.status, 401);
  assert.equal((await req("/api/owner/pedidos")).res.status, 401);
  assert.equal((await req("/api/owner/caixa")).res.status, 401);
  assert.equal((await req("/api/settings")).res.status, 401);
  const pub = await req("/api/public/produtos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.produtos.length, 5);
});

test("owner-strict: sem Access e sem token também é 401", async () => {
  const { req } = setup();
  assert.equal((await req("/api/owner/resumo")).res.status, 401);
  assert.equal((await req("/api/settings")).res.status, 401);
});

test("owner-strict: token de outro tenant é 401", async () => {
  const { req } = setup(ACCESS_ENV);
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "a@gas.com", senha: "senha123", nome_empresa: "Gás Alfa" }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "b@gas.com", senha: "senha123", nome_empresa: "Gás Beta" }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);

  const cruzado = await req(
    "/api/owner/pedidos",
    undefined,
    bearer(a.body.token as string, b.body.tenant as string),
  );
  assert.equal(cruzado.res.status, 401);

  const semHeader = await req("/api/owner/pedidos", undefined, {
    authorization: `Bearer ${a.body.token as string}`,
  });
  assert.equal(semHeader.res.status, 401);

  const ok = await req(
    "/api/owner/pedidos",
    undefined,
    bearer(a.body.token as string, a.body.tenant as string),
  );
  assert.equal(ok.res.status, 200);
});

test("owner-strict: sessão por PIN → 200 com Access configurado", async () => {
  const { req } = setup(ACCESS_ENV);
  const setupPin = await req("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin: "432198" }),
  }, { "x-facin-suporte": "suporte-teste" });
  assert.equal(setupPin.res.status, 200, JSON.stringify(setupPin.body));
  const login = await req("/api/owner/login", {
    method: "POST",
    body: JSON.stringify({ pin: "432198" }),
  });
  assert.equal(login.res.status, 200, JSON.stringify(login.body));
  const token = login.body.token as string;
  const pedidos = await req("/api/owner/pedidos", undefined, bearer(token, "default"));
  assert.equal(pedidos.res.status, 200, JSON.stringify(pedidos.body));
  const me = await req("/api/owner/me", undefined, bearer(token, "default"));
  assert.equal(me.res.status, 200);
  assert.equal(me.body.tenant, "default");
  assert.equal(me.body.iss, "facin");
  assert.equal(me.body.papel, "dono");
});

test("owner-strict: nome vazio em configurações usa tenants.nome e salva no campo certo", async () => {
  const { req } = setup(ACCESS_ENV);
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "nome@gas.com",
      senha: "senha123",
      nome_empresa: "Água e Gás do Centro",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  const token = cad.body.token as string;
  const tenant = cad.body.tenant as string;
  const auth = bearer(token, tenant);

  await run(
    `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, horarios, retorno_dias, estoque_alerta_padrao)
     VALUES (?, '', '', '', '{}', 30, 5)`,
    [tenant],
  );

  const get = await req("/api/settings", undefined, auth);
  assert.equal(get.res.status, 200, JSON.stringify(get.body));
  assert.equal(get.body.nome, "Água e Gás do Centro");

  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ ...get.body, nome: "Depósito Central" }),
  }, auth);
  assert.equal(put.res.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.nome, "Depósito Central");

  const again = await req("/api/settings", undefined, auth);
  assert.equal(again.body.nome, "Depósito Central");

  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.body.nome, "Depósito Central");
});

test("owner-strict: PIN troca a senha da conta e o login novo entra", async () => {
  const { req } = setup(ACCESS_ENV);
  const pin = await req("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin: "246813" }),
  }, { "x-facin-suporte": "suporte-teste" });
  assert.equal(pin.res.status, 200);
  const loginPin = await req("/api/owner/login", {
    method: "POST",
    body: JSON.stringify({ pin: "246813" }),
  });
  assert.equal(loginPin.res.status, 200);
  const troca = await req("/api/auth/senha", {
    method: "POST",
    body: JSON.stringify({ email: "nova@deposito.com", senha: "senha123", pin_atual: "246813" }),
  }, bearer(loginPin.body.token as string, "default"));
  assert.equal(troca.res.status, 200, JSON.stringify(troca.body));
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "nova@deposito.com", senha: "senha123", pin_atual: "246813" }),
  });
  assert.equal(login.res.status, 200, JSON.stringify(login.body));
  const resumo = await req("/api/owner/resumo", undefined, bearer(login.body.token as string, login.body.tenant as string));
  assert.equal(resumo.res.status, 200);
});
