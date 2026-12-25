/**
 * PLG: contador só na entrega, carência de 72h, plano pago e isolamento.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { get, run } from "./db.ts";

/** Id do pedido criado na vitrine (a resposta pública não traz o id). */
async function idDe(criado: { body: Record<string, any> }): Promise<number> {
  return (await get<{ id: number }>("SELECT id FROM pedidos WHERE identifier = ?", [criado.body.identifier]))!.id;
}
import {
  contarEntrega, decidirBloqueio, mesEmSaoPaulo, painelPlano, PLG, MARCA_PUBLICA,
} from "./lib/plg.ts";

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

async function dono(req: ReturnType<typeof setup>["req"], pin = "135790") {
  const criado = await req("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin }),
  }, { "x-facin-suporte": "suporte-teste" });
  if (criado.res.status !== 200 && criado.res.status !== 409) {
    throw new Error(JSON.stringify(criado.body));
  }
  const login = await req("/api/owner/login", {
    method: "POST",
    body: JSON.stringify({ pin }),
  });
  if (login.res.status !== 200) throw new Error(JSON.stringify(login.body));
  return bearer(login.body.token as string, "default");
}

const PEDIDO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Cliente Rota",
  telefone: "(81) 98888-7766",
  tipo_entrega: "retirada",
  forma_pagamento: "dinheiro",
  itens: [{ produto_id: 1, quantidade: 1 }],
  ...over,
});

async function entregar(req: ReturnType<typeof setup>["req"], auth: Record<string, string>, id: number) {
  await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_preparo" }),
  }, auth);
  await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_rota" }),
  }, auth);
  return req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "entregue", forma_pagamento: "dinheiro" }),
  }, auth);
}

test("plg: mês de São Paulo não segue o UTC", () => {
  assert.equal(mesEmSaoPaulo(new Date("2026-01-01T02:30:00Z")), "2025-12");
  assert.equal(mesEmSaoPaulo(new Date("2026-01-01T03:30:00Z")), "2026-01");
  assert.equal(MARCA_PUBLICA, "Pedido feito com o facin");
});

test("plg: decidir bloqueio só depois da carência, e o pago nunca bloqueia", () => {
  const agora = new Date("2026-06-10T15:00:00Z");
  const aberto = decidirBloqueio({ plano: "gratis", pedidos: 200, carenciaAte: "", agora });
  assert.equal(aberto.deveAbrirCarencia, true);
  assert.equal(aberto.bloqueia, false);
  const durante = decidirBloqueio({
    plano: "gratis",
    pedidos: 210,
    carenciaAte: new Date(agora.getTime() + 60_000).toISOString(),
    agora,
  });
  assert.equal(durante.emCarencia, true);
  assert.equal(durante.bloqueia, false);
  const fim = decidirBloqueio({
    plano: "gratis",
    pedidos: 200,
    carenciaAte: new Date(agora.getTime() - 1000).toISOString(),
    agora,
  });
  assert.equal(fim.bloqueia, true);
  const pago = decidirBloqueio({
    plano: "pago",
    pedidos: 9999,
    carenciaAte: new Date(agora.getTime() - 1000).toISOString(),
    agora,
  });
  assert.equal(pago.bloqueia, false);
  assert.equal(PLG.tetoPedidosGratis, 200);
});

test("plg: contador sobe só na entrega e uma vez por pedido", async () => {
  const { req } = setup();
  const auth = await dono(req);
  const criado = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(criado.res.status, 201);
  const antes = await req("/api/owner/plano", undefined, auth);
  assert.equal(antes.body.pedidosEntregues, 0);

  const cancelado = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  const cancel = await req(`/api/owner/pedidos/${await idDe(cancelado)}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  }, auth);
  assert.equal(cancel.res.status, 200);
  const meio = await req("/api/owner/plano", undefined, auth);
  assert.equal(meio.body.pedidosEntregues, 0);

  const ok = await entregar(req, auth, await idDe(criado));
  assert.equal(ok.res.status, 200);
  const depois = await req("/api/owner/plano", undefined, auth);
  assert.equal(depois.body.pedidosEntregues, 1);

  await contarEntrega("default", await idDe(criado));
  const deNovo = await req("/api/owner/plano", undefined, auth);
  assert.equal(deNovo.body.pedidosEntregues, 1);
});

test("plg: virada de mês zera a contagem", async () => {
  const { req } = setup();
  await req("/api/health");
  await contarEntrega("default", 901, new Date("2026-01-15T15:00:00Z"));
  await contarEntrega("default", 901, new Date("2026-01-20T15:00:00Z"));
  await contarEntrega("default", 902, new Date("2026-02-02T15:00:00Z"));
  const jan = await painelPlano("default", new Date("2026-01-20T15:00:00Z"));
  const fev = await painelPlano("default", new Date("2026-02-02T15:00:00Z"));
  assert.equal(jan.mes, "2026-01");
  assert.equal(jan.pedidosEntregues, 1);
  assert.equal(fev.mes, "2026-02");
  assert.equal(fev.pedidosEntregues, 1);
});

test("plg: teto abre carência sem bloquear; o fim bloqueia só pedido novo", async () => {
  const { req } = setup();
  const auth = await dono(req);
  const mes = mesEmSaoPaulo(new Date());
  await run(
    "INSERT INTO uso_mensal (tenant_id, mes, pedidos_entregues) VALUES ('default', ?, 199)",
    [mes],
  );
  const criado = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(criado.res.status, 201);
  const entrega = await entregar(req, auth, await idDe(criado));
  assert.equal(entrega.res.status, 200);
  const aviso = await req("/api/owner/plano", undefined, auth);
  assert.equal(aviso.body.pedidosEntregues, 200);
  assert.equal(aviso.body.emCarencia, true);
  assert.equal(aviso.body.bloqueiaNovosPedidos, false);
  assert.ok(aviso.body.carenciaAteTexto);

  const durante = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(durante.res.status, 201, JSON.stringify(durante.body));

  await run(
    "UPDATE tenant_plano SET carencia_ate = ? WHERE tenant_id = 'default'",
    [new Date(Date.now() - 60_000).toISOString()],
  );
  const bloqueado = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(bloqueado.res.status, 403);
  assert.match(String(bloqueado.body.error), /pausados/);

  const segue = await req(`/api/owner/pedidos/${await idDe(durante)}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_preparo" }),
  }, auth);
  assert.equal(segue.res.status, 200);
  const leitura = await req("/api/owner/pedidos", undefined, auth);
  assert.equal(leitura.res.status, 200);
  const caixa = await req("/api/owner/caixa", {
    method: "POST",
    body: JSON.stringify({ tipo: "saida", valor: 10, forma_pagamento: "dinheiro", descricao: "Gelo" }),
  }, auth);
  assert.equal(caixa.res.status, 201);
});

test("plg: plano pago não bloqueia e tira a marca", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "suporte-teste" });
  const auth = await dono(req);
  const mes = mesEmSaoPaulo(new Date());
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, pedidos_entregues) VALUES ('default', ?, 500)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET pedidos_entregues = 500`,
    [mes],
  );
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, carencia_mes, carencia_ate)
     VALUES ('default', 'gratis', ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET plano = 'gratis', carencia_mes = ?, carencia_ate = ?`,
    [mes, new Date(Date.now() - 86_400_000).toISOString(), mes, new Date(Date.now() - 86_400_000).toISOString()],
  );
  const travado = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(travado.res.status, 403);
  const lojaGratis = await req("/api/public/loja");
  assert.equal(lojaGratis.body.marca, true);

  // O dono não se promove: o pago vem do thelinkpays ou do suporte.
  const proprio = await req("/api/owner/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, auth);
  assert.equal(proprio.res.status, 403);
  const pago = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, { "x-facin-suporte": "suporte-teste" });
  assert.equal(pago.res.status, 200, JSON.stringify(pago.body));
  assert.equal(pago.body.plano, "pago");
  assert.equal(pago.body.teto, null);
  assert.equal(pago.body.marca, false);
  assert.match(String(pago.body.proposta.aviso), /não há cobrança/);
  assert.match(String(pago.body.proposta.mensal), /39,90/);

  const livre = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(livre.res.status, 201);
  const lojaPaga = await req("/api/public/loja");
  assert.equal(lojaPaga.body.marca, false);
  const rota = await req("/api/owner/rota?de=2026-01-01&ate=2026-12-31", undefined, auth);
  assert.equal(rota.res.status, 200);
  assert.equal(rota.body.bloqueado, false);
});

test("plg: tenant A não altera o uso do tenant B e a rota do grátis fica fechada", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "a@rota.com", senha: "senha123", nome_empresa: "Rota Alfa" }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "b@rota.com", senha: "senha123", nome_empresa: "Rota Beta" }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);
  const authA = bearer(a.body.token as string, a.body.tenant as string);
  const authB = bearer(b.body.token as string, b.body.tenant as string);
  await contarEntrega(a.body.tenant as string, 77, new Date());
  const planoA = await req("/api/owner/plano", undefined, authA);
  const planoB = await req("/api/owner/plano", undefined, authB);
  assert.equal(planoA.body.pedidosEntregues, 1);
  assert.equal(planoB.body.pedidosEntregues, 0);
  const rotaB = await req("/api/owner/rota?de=2026-01-01&ate=2026-01-31", undefined, authB);
  assert.equal(rotaB.body.bloqueado, true);
  const pessoa = await req("/api/owner/pessoas", {
    method: "POST",
    body: JSON.stringify({
      nome: "Entregador", email: "entregador-b@rota.com", senha: "senha123", papel: "entregador",
    }),
  }, authB);
  assert.equal(pessoa.res.status, 403);
});

test("plg: bairro acima do teto do grátis bloqueia só o cadastro novo", async () => {
  const { req } = setup();
  const auth = await dono(req);
  const lista = await req("/api/owner/bairros", undefined, auth);
  const faltam = PLG.tetoBairrosGratis - lista.body.bairros.length;
  for (let i = 0; i < faltam; i++) {
    const criado = await req("/api/owner/bairros", {
      method: "POST",
      body: JSON.stringify({ nome: `Extra ${i}`, taxa_entrega: 1 }),
    }, auth);
    assert.equal(criado.res.status, 201, JSON.stringify(criado.body));
  }
  const cheio = await req("/api/owner/bairros", {
    method: "POST",
    body: JSON.stringify({ nome: "Além da área", taxa_entrega: 2 }),
  }, auth);
  assert.equal(cheio.res.status, 403);
  const edita = await req(`/api/owner/bairros/${lista.body.bairros[0].id}`, {
    method: "PATCH",
    body: JSON.stringify({ taxa_entrega: 9 }),
  }, auth);
  assert.equal(edita.res.status, 200);
});
