import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { get, run } from "./db.ts";

const SUPORTE = { "x-facin-suporte": "suporte-teste" };

// A resposta pública do pedido não traz id nem cliente (não vaza a ficha de
// quem é dono do telefone), e a vitrine não mostra o estoque exato: os
// testes leem isso direto do banco.
async function pedidoDe(created: { body: Record<string, any> }) {
  return (await get<{ id: number; cliente_id: number }>(
    "SELECT id, cliente_id FROM pedidos WHERE identifier = ?", [created.body.identifier],
  ))!;
}
async function estoque(produto: number, tenant = "default"): Promise<number> {
  return (await get<{ stock: number }>("SELECT stock FROM produtos WHERE tenant_id = ? AND id = ?", [tenant, produto]))!.stock;
}

async function entrar(
  req: ReturnType<typeof setup>["req"],
  pin = "135790",
): Promise<Record<string, string>> {
  // Primeiro PIN do piloto: só pelo suporte (FACIN_SUPORTE_TOKEN).
  const criado = await req("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin }),
  }, SUPORTE);
  if (criado.res.status !== 200 && criado.res.status !== 409) {
    throw new Error(`PIN ${criado.res.status} ${JSON.stringify(criado.body)}`);
  }
  const login = await req("/api/owner/login", {
    method: "POST",
    body: JSON.stringify({ pin }),
  });
  if (login.res.status !== 200) throw new Error(JSON.stringify(login.body));
  return { authorization: `Bearer ${login.body.token as string}` };
}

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
  return { app, env, req, db };
}

const PEDIDO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Cliente",
  telefone: "(81) 99999-8888",
  tipo_entrega: "entrega",
  endereco: "Rua das Flores, 100",
  bairro: "Boa Viagem",
  forma_pagamento: "pix_entrega",
  itens: [{ produto_id: 1, quantidade: 1 }],
  ...over,
});

test("API: seed do piloto carrega produtos, bairros e clientes", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/produtos");
  assert.equal(res.status, 200);
  assert.equal(body.produtos.length, 5);
  const p13 = body.produtos.find((p: any) => p.name === "Botijão P13");
  assert.equal(p13.price, 110);
  const agua = body.produtos.find((p: any) => p.name === "Galão de água 20L");
  assert.equal(agua.price, 12);
  const bairros = await req("/api/public/bairros");
  assert.ok(bairros.body.bairros.some((b: any) => b.nome === "Boa Viagem"));
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
  const health = await req("/api/health");
  assert.equal(health.body.app, "facin-gasagua");
});

test("API: pedido público cria PED-N e baixa estoque", async () => {
  const { req } = setup();
  await req("/api/public/produtos");
  const stockAntes = await estoque(1);
  const { res, body } = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(res.status, 201);
  assert.match(body.identifier, /^PED-1-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(body.pedido.status, "recebido");
  assert.equal(body.total, 118); // 110 + taxa 8 Boa Viagem
  const depois = await req("/api/public/produtos");
  assert.equal(depois.body.produtos.find((p: any) => p.id === 1).stock, undefined, "a vitrine mostrou o estoque exato");
  assert.equal(depois.body.produtos.find((p: any) => p.id === 1).disponivel, true);
  assert.equal(await estoque(1), stockAntes - 1);
  // Só o telefone não lista mais nada; código E telefone mostram o pedido,
  // sem endereço nem nome.
  const soTelefone = await req("/api/public/meus-pedidos?telefone=(81) 99999-8888");
  assert.equal(soTelefone.res.status, 400);
  const meus = await req(`/api/public/meus-pedidos?codigo=${body.identifier}&telefone=(81) 99999-8888`);
  assert.equal(meus.body.pedidos.length, 1);
  assert.equal(meus.body.pedidos[0].endereco, undefined);
});

test("API: pedido rejeita telefone sem DDD e entrega sem endereço", async () => {
  const { req } = setup();
  const noDdd = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ telefone: "99999-8888" }),
  });
  assert.equal(noDdd.res.status, 400);
  assert.ok(String(noDdd.body.error).includes("DDD"));
  const noEnd = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ endereco: "x" }),
  });
  assert.equal(noEnd.res.status, 400);
  assert.ok(String(noEnd.body.error).toLowerCase().includes("endereço"));
  const semItem = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ itens: [] }),
  });
  assert.equal(semItem.res.status, 400);
});

test("API: retirada não exige endereço e não cobra taxa", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/pedidos", {
    method: "POST",
    body: PEDIDO({ tipo_entrega: "retirada", endereco: "", bairro: "" }),
  });
  assert.equal(res.status, 201);
  assert.equal(body.total, 110);
  assert.equal(body.pedido.tipo_entrega, "retirada");
});

test("API: estoque insuficiente responde 409 e não cria pedido", async () => {
  const { req } = setup();
  await req("/api/health");
  // Pelo site, no máximo 10 unidades de cada produto: um pedido só não zera o estoque.
  const demais = await req("/api/public/pedidos", {
    method: "POST",
    body: PEDIDO({ itens: [{ produto_id: 1, quantidade: 999 }] }),
  });
  assert.equal(demais.res.status, 400);
  await run("UPDATE produtos SET stock = 3 WHERE tenant_id = 'default' AND id = 1");
  const { res, body } = await req("/api/public/pedidos", {
    method: "POST",
    body: PEDIDO({ itens: [{ produto_id: 1, quantidade: 5 }] }),
  });
  assert.equal(res.status, 409);
  assert.ok(String(body.error).includes("Estoque"));
  assert.ok(!/Disponível|: 3/.test(String(body.error)), "o 409 público disse quanto há em estoque");
  assert.equal(await estoque(1), 3);
  // O mesmo produto em duas linhas não passa do estoque.
  const dobrado = await req("/api/public/pedidos", {
    method: "POST",
    body: PEDIDO({ itens: [{ produto_id: 1, quantidade: 2 }, { produto_id: 1, quantidade: 2 }] }),
  });
  assert.equal(dobrado.res.status, 409);
  assert.equal(await estoque(1), 3);
});

test("API: cancelamento devolve itens ao estoque", async () => {
  const { req } = setup();
  const auth = await entrar(req);
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  const { id } = await pedidoDe(created);
  const stockMeio = await estoque(1);
  const cancel = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  }, auth);
  assert.equal(cancel.res.status, 200);
  assert.equal(cancel.body.pedido.status, "cancelado");
  const stockFim = await estoque(1);
  assert.equal(stockFim, stockMeio + 1);
});

test("API: transições de status até entregue e caixa do dia", async () => {
  const { req } = setup();
  const auth = await entrar(req);
  const created = await req("/api/public/pedidos", {
    method: "POST",
    body: PEDIDO({ forma_pagamento: "dinheiro" }),
  });
  const { id } = await pedidoDe(created);
  assert.equal((await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_preparo" }),
  }, auth)).res.status, 200);
  assert.equal((await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_rota" }),
  }, auth)).res.status, 200);
  const entregue = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "entregue", forma_pagamento: "dinheiro" }),
  }, auth);
  assert.equal(entregue.res.status, 200);
  assert.equal(entregue.body.pedido.status, "entregue");
  const salto = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_preparo" }),
  }, auth);
  assert.equal(salto.res.status, 400);
  const caixa = await req("/api/owner/caixa", undefined, auth);
  assert.ok(caixa.body.saldo >= 110);
  assert.equal(caixa.body.pedidos_entregues, 1);
});

test("API: isolamento de tenant — pedido de A não aparece em B", async () => {
  const { req } = setup();
  // O primeiro PIN do piloto só vale numa instalação nova (antes do cadastro).
  const authA = await entrar(req);
  await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dono@outro.com", senha: "senha12", nome_empresa: "Gas do Bairro",
    }),
  });
  assert.equal(cad.res.status, 201);
  const tenantB = cad.body.tenant;
  const produtosB = await req("/api/public/produtos", undefined, { "x-facin-tenant": tenantB });
  assert.equal(produtosB.body.produtos.length, 5);
  const pedidosB = await req("/api/owner/pedidos", undefined, {
    "x-facin-tenant": tenantB,
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(pedidosB.body.pedidos.length, 0);
  const pedidosA = await req("/api/owner/pedidos", undefined, authA);
  assert.ok(pedidosA.body.pedidos.length >= 1);
});

test("API: PIN setup, login e rota fechada sem token", async () => {
  const { req } = setup();
  const status0 = await req("/api/owner/status");
  assert.equal(status0.body.hasPin, false);
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 401);
  // Sem o segredo do suporte o piloto não cria PIN (antes, o primeiro anônimo criava).
  const anonimo = await req("/api/owner/setup", {
    method: "POST", body: JSON.stringify({ pin: "123456" }),
  });
  assert.equal(anonimo.res.status, 404);
  const setupPin = await req("/api/owner/setup", {
    method: "POST", body: JSON.stringify({ pin: "123456" }),
  }, SUPORTE);
  assert.equal(setupPin.res.status, 200);
  const again = await req("/api/owner/setup", {
    method: "POST", body: JSON.stringify({ pin: "567890" }),
  }, SUPORTE);
  assert.equal(again.res.status, 409);
  const blocked = await req("/api/owner/resumo");
  assert.equal(blocked.res.status, 401);
  const bad = await req("/api/owner/login", {
    method: "POST", body: JSON.stringify({ pin: "000000" }),
  });
  assert.equal(bad.res.status, 401);
  const login = await req("/api/owner/login", {
    method: "POST", body: JSON.stringify({ pin: "123456" }),
  });
  assert.equal(login.res.status, 200);
  assert.ok(login.body.token);
  const ok = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${login.body.token}`,
  });
  assert.equal(ok.res.status, 200);
});

test("API: configurações de expediente e retorno", async () => {
  const { req } = setup();
  const auth = await entrar(req);
  const get = await req("/api/settings", undefined, auth);
  assert.equal(get.res.status, 200);
  assert.equal(get.body.horarios["0"].aberto, false);
  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({
      nome: "Gas do Centro",
      whatsapp: "(81) 98888-7777",
      endereco: "Rua A, 1",
      retorno_dias: 45,
      horarios: get.body.horarios,
    }),
  }, auth);
  assert.equal(put.res.status, 200);
  assert.equal(put.body.nome, "Gas do Centro");
  assert.equal(put.body.retorno_dias, 45);
  const bad = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ retorno_dias: 999, horarios: get.body.horarios }),
  }, auth);
  assert.equal(bad.res.status, 400);
});

test("API: cadastro multi-tenant e troca de slug", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "nova@empresa.com", senha: "abcdef", nome_empresa: "Água Rápida",
    }),
  });
  assert.equal(cad.res.status, 201);
  assert.ok(cad.body.tenant.includes("agua") || cad.body.tenant.length > 2);
  const token = cad.body.token;
  const tenant = cad.body.tenant;
  const slug2 = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "agua-rapida" }),
  }, { "x-facin-tenant": tenant, authorization: `Bearer ${token}` });
  assert.equal(slug2.res.status, 200);
  assert.equal(slug2.body.tenant, "agua-rapida");
  const loja = await req("/api/public/loja?tenant=agua-rapida");
  assert.equal(loja.res.status, 200);
  const produtos = await req("/api/public/produtos?tenant=agua-rapida");
  assert.equal(produtos.body.produtos.length, 5);
});

test("API: fila WhatsApp, opt-out e Hora de voltar", async () => {
  const { req } = setup();
  const auth = await entrar(req);
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  const fila = await req("/api/lembretes/fila", undefined, auth);
  assert.ok(fila.body.fila.length >= 1);
  assert.ok(fila.body.fila[0].whatsapp_link.includes("wa.me"));
  const clienteId = (await pedidoDe(created)).cliente_id;
  await req(`/api/owner/clientes/${clienteId}`, {
    method: "PATCH",
    body: JSON.stringify({ nao_receber_whatsapp: true }),
  }, auth);
  // Novo pedido com mesmo telefone: fila não inclui opt-out
  await req("/api/public/pedidos", {
    method: "POST",
    body: PEDIDO({ itens: [{ produto_id: 3, quantidade: 1 }] }),
  });
  const fila2 = await req("/api/lembretes/fila", undefined, auth);
  assert.ok(fila2.body.fila.every((f: any) => f.cliente_phone !== "(81) 99999-8888" || f.id === fila.body.fila[0].id));
  // marcar enviado
  const enviado = await req(`/api/lembretes/fila/${fila.body.fila[0].id}/enviado`, { method: "POST" }, auth);
  assert.equal(enviado.res.status, 200);
  const voltar = await req("/api/retencao/voltar", undefined, auth);
  assert.equal(voltar.res.status, 200);
  assert.ok(Array.isArray(voltar.body.clientes));
});

test("API: privacidade e caixa avulso", async () => {
  const { app, env } = setup();
  const html = await app.request("/privacidade", {}, env);
  assert.equal(html.status, 200);
  const text = await html.text();
  assert.ok(text.includes("gasagua.facin.app"));
  assert.ok(text.includes("pedidos e entrega para gás e água"));
  const { req } = setup();
  const auth = await entrar(req);
  const mov = await req("/api/owner/caixa", {
    method: "POST",
    body: JSON.stringify({ tipo: "saida", valor: 15, forma_pagamento: "dinheiro", descricao: "Combustível" }),
  }, auth);
  assert.equal(mov.res.status, 201);
  const caixa = await req("/api/owner/caixa", undefined, auth);
  assert.equal(caixa.body.total_saidas, 15);
});

test("API: mensagens manuais respeitam opt-out", async () => {
  const { req } = setup();
  const auth = await entrar(req);
  const clientes = await req("/api/owner/clientes", undefined, auth);
  const comWa = clientes.body.clientes.find((c: any) => !c.nao_receber_whatsapp);
  assert.ok(comWa);
  const msg = await req("/api/mensagens", {
    method: "POST",
    body: JSON.stringify({
      titulo: "Aviso",
      mensagem: "Oi, {nome}! Tem botijão disponível.",
      cliente_ids: [comWa.id],
    }),
  }, auth);
  assert.equal(msg.res.status, 201);
  assert.equal(msg.body.envios.length, 1);
  assert.ok(msg.body.envios[0].mensagem.includes(comWa.name.split(" ")[0]));
  assert.ok(msg.body.envios[0].whatsapp_link.includes("wa.me"));
});
