import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outra revenda, o endereço do cliente nunca sai por uma
// rota pública e o entregador nunca vira dono. Aqui o pedido vai SEM token
// automático: cada chamada leva só o que o teste passa.

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

type Req = ReturnType<typeof setup>["req"];

let contas = 0;
async function criarRevenda(req: Req, nome: string) {
  const n = ++contas;
  const email = `dono${n}@revenda.com`;
  const r = await req("POST", "/api/auth/cadastro", {
    email, senha: "senha123", nome_empresa: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function produtos(req: Req, tenant: string): Promise<number[]> {
  const r = await req("GET", `/api/public/produtos?tenant=${tenant}`);
  return (r.body.produtos as Array<{ id: number }>).map((p) => p.id);
}

function pedido(produto: number, over: Record<string, unknown> = {}) {
  return {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777", tipo_entrega: "entrega",
    endereco: "Rua do Segredo, 77", bairro: "Casa Amarela", forma_pagamento: "pix_entrega",
    observacoes: "Portão azul, chave com a vizinha",
    itens: [{ produto_id: produto, quantidade: 1 }], ...over,
  };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail do dono não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: "a@b.com" }) });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarRevenda(req, "Revenda da Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
  // A rota antiga de cadastro pelo Google (também sem verificação) saiu.
  const antiga = await req("POST", "/api/auth/google/cadastro", { id_token: jwtSemAssinatura({ sub: "y", email: "z@z.com" }) });
  assert.notEqual(antiga.status, 200);
  assert.equal(antiga.body.token, undefined);
});

test("setup: PIN de outra revenda dá 404; revenda cadastrada sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "revenda-alheia" });
  assert.equal(naoExiste.status, 404);
  const reserva = sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth WHERE tenant_id = 'revenda-alheia'").get() as { n: number };
  assert.equal(reserva.n, 0, "o setup reservou o acesso de um slug futuro");
  const vitima = await criarRevenda(req, "Revenda Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 401);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN da revenda foi criado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com o banco já tendo donos, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Logado na conta, o dono cria o PIN uma vez.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "8642" }, vitima.auth)).status, 200);
  assert.equal((await req("POST", "/api/owner/login", { pin: "8642" }, { "x-facin-tenant": vitima.tenant })).status, 200);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outra revenda e header do Access também", async () => {
  const { req } = setup({
    FACIN_OWNER_PIN: "1234", FACIN_JWT_SECRET: "segredo-global-do-worker-123",
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com", CF_ACCESS_AUD: "aud",
  });
  const semNada = await req("GET", "/api/owner/resumo");
  assert.equal(semNada.status, 401);
  const a = await criarRevenda(req, "Revenda A");
  const b = await criarRevenda(req, "Revenda B");
  assert.equal((await req("GET", "/api/owner/clientes", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/clientes", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  const access = await req("GET", "/api/owner/clientes", undefined, { "cf-access-jwt-assertion": "x.y.z", "x-facin-tenant": a.tenant });
  assert.equal(access.status, 401);
  // O PIN do Worker não vale para revenda nenhuma.
  const pinGlobal = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": a.tenant });
  assert.equal(pinGlobal.status, 401);
  assert.equal((await req("GET", "/api/owner/clientes", undefined, a.auth)).status, 200);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "2468" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "2468" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const revenda = await criarRevenda(req, "Revenda Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: revenda.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: revenda.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_empresa: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_empresa: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("isolamento: ids de outra revenda no corpo e na URL são recusados", async () => {
  const { req, sqlite } = setup();
  const a = await criarRevenda(req, "Revenda Isola A");
  const b = await criarRevenda(req, "Revenda Isola B");
  const [produtoA] = await produtos(req, a.tenant);
  const [produtoB] = await produtos(req, b.tenant);
  const estoqueB = () => (sqlite.prepare("SELECT stock FROM produtos WHERE id = ?").get(produtoB) as { stock: number }).stock;
  const antes = estoqueB();
  // Pedido do dono de A com o produto de B.
  const alheio = await req("POST", "/api/owner/pedidos", pedido(produtoB), a.auth);
  assert.equal(alheio.status, 400);
  // Pedido público na vitrine de A com o produto de B.
  const publico = await req("POST", `/api/public/pedidos?tenant=${a.tenant}`, pedido(produtoB));
  assert.equal(publico.status, 400);
  assert.equal(estoqueB(), antes, "o estoque de B foi baixado por A");
  // Pedido de B mexido pelo dono de A.
  const deB = await req("POST", "/api/owner/pedidos", pedido(produtoB), b.auth);
  assert.equal(deB.status, 201, JSON.stringify(deB.body));
  const idB = deB.body.pedido.id;
  assert.equal((await req("GET", `/api/owner/pedidos/${idB}`, undefined, a.auth)).status, 404);
  assert.equal((await req("PATCH", `/api/owner/pedidos/${idB}/status`, { status: "cancelado" }, a.auth)).status, 404);
  assert.equal((await req("PATCH", `/api/owner/produtos/${produtoB}`, { price: 1 }, a.auth)).status, 404);
  // Mensagem de A para um cliente de B.
  const clienteB = deB.body.pedido.cliente_id as number;
  const msg = await req("POST", "/api/mensagens", { titulo: "Oi", mensagem: "Oi", cliente_ids: [clienteB] }, a.auth);
  assert.ok(msg.status < 300, JSON.stringify(msg.body));
  assert.equal((msg.body.envios ?? []).length, 0);
  const envios = sqlite.prepare("SELECT COUNT(*) as n FROM mensagem_envios WHERE cliente_id = ?").get(clienteB) as { n: number };
  assert.equal(envios.n, 0);
  assert.ok(produtoA > 0);
});

test("público: acompanhar o pedido pede código E telefone e não devolve endereço nem nome", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Privada");
  const [produto] = await produtos(req, revenda.tenant);
  const qs = `?tenant=${revenda.tenant}`;
  const criado = await req("POST", `/api/public/pedidos${qs}`, pedido(produto));
  assert.equal(criado.status, 201, JSON.stringify(criado.body));
  const codigo = criado.body.identifier as string;
  const proibidos = ["Rua do Segredo", "Casa Amarela", "Portão azul", "Maria Sigilo", "98888", "endereco", "observacoes", "cliente"];
  const semVazamento = (body: unknown, onde: string) => {
    const texto = JSON.stringify(body);
    for (const p of proibidos) assert.ok(!texto.includes(p), `${onde}: vazou ${p}`);
  };

  // Só o código (sequencial, adivinhável) não mostra nada.
  const soCodigo = await req("GET", `/api/public/pedidos/${codigo}${qs}`);
  assert.equal(soCodigo.status, 400);
  semVazamento(soCodigo.body, "só código");
  const outroTelefone = await req("GET", `/api/public/pedidos/${codigo}${qs}&telefone=81911112222`);
  assert.equal(outroTelefone.status, 404);
  semVazamento(outroTelefone.body, "outro telefone");
  const certo = await req("GET", `/api/public/pedidos/${codigo}${qs}&telefone=(81) 98888-7777`);
  assert.equal(certo.status, 200);
  assert.equal(certo.body.pedido.identifier, codigo);
  assert.equal(certo.body.itens.length, 1);
  semVazamento(certo.body, "acompanhamento");

  // Só o telefone não lista o histórico.
  const soTelefone = await req("GET", `/api/public/meus-pedidos${qs}&telefone=81988887777`);
  assert.equal(soTelefone.status, 400);
  const meus = await req("GET", `/api/public/meus-pedidos${qs}&telefone=81988887777&codigo=${codigo}`);
  assert.equal(meus.status, 200);
  semVazamento(meus.body, "meus pedidos");

  // O endereço salvo pelo telefone não sai mais.
  const endereco = await req("GET", `/api/public/cliente-endereco${qs}&telefone=81988887777`);
  semVazamento(endereco.body, "cliente-endereco");

  // Um pedido público com o telefone do cliente não troca o nome nem o endereço da ficha.
  const golpe = await req("POST", `/api/public/pedidos${qs}`, pedido(produto, { nome: "Golpista", endereco: "Rua Falsa, 1" }));
  assert.equal(golpe.status, 201, JSON.stringify(golpe.body));
  const ficha = sqlite.prepare("SELECT name, endereco FROM clientes WHERE tenant_id = ? AND phone LIKE '%98888%'").get(revenda.tenant) as { name: string; endereco: string };
  assert.equal(ficha.name, "Maria Sigilo");
  assert.equal(ficha.endereco, "Rua do Segredo, 77");

  // Varrer PED-1..N com telefones chutados bloqueia o IP.
  let ultimo = 0;
  for (let i = 0; i < 21; i++) {
    ultimo = (await req("GET", `/api/public/pedidos/PED-${i + 1}${qs}&telefone=8197777000${i % 10}`, undefined, { "cf-connecting-ip": "203.0.113.77" })).status;
  }
  assert.equal(ultimo, 429);
});

test("pix: revenda cadastrada nunca usa o Pix do Worker; usa o dela", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE", FACIN_SHOP_NAME: "Gás do Worker" });
  const revenda = await criarRevenda(req, "Revenda Pix");
  const qs = `?tenant=${revenda.tenant}`;
  const [produto] = await produtos(req, revenda.tenant);
  const semPix = await req("POST", `/api/public/pedidos${qs}`, pedido(produto));
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  assert.equal((await req("GET", `/api/public/loja${qs}`)).body.pix.configurado, false);
  const pixPainel = await req("GET", "/api/owner/pix?valor=10", undefined, revenda.auth);
  assert.equal(pixPainel.body.configurado, false);
  const resumo = await req("GET", "/api/owner/resumo", undefined, revenda.auth);
  assert.notEqual(resumo.body.shopName, "Gás do Worker");

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, revenda.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dono@revendapix.com", pix_nome: "Revenda Pix", pix_cidade: "RECIFE" }, revenda.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  assert.equal((await req("GET", "/api/settings", undefined, revenda.auth)).body.pix_chave, "dono@revendapix.com");
  const comPix = await req("POST", `/api/public/pedidos${qs}`, pedido(produto, { telefone: "(81) 97777-0002" }));
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix_payload).includes("dono@revendapix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));
  assert.ok(String(comPix.body.pix_payload).startsWith("000201"));

  // O piloto `default` continua com o Pix do Worker.
  const piloto = await req("GET", "/api/public/loja");
  assert.equal(piloto.body.pix.configurado, true);
});

test("identificador: pedidos ao mesmo tempo na mesma revenda não repetem o PED-N", async () => {
  const { req } = setup();
  const revenda = await criarRevenda(req, "Revenda Corrida");
  const outra = await criarRevenda(req, "Revenda Corrida Dois");
  const [produto] = await produtos(req, revenda.tenant);
  const [produtoOutra] = await produtos(req, outra.tenant);
  const pedidos = [0, 1, 2, 3, 4, 5].map((i) => {
    const loja = i % 2 === 0 ? revenda : outra;
    return req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(loja === revenda ? produto : produtoOutra, {
      telefone: `(81) 96666-000${i}`,
    }));
  });
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: o dono não marca o pago nem ganha pessoas extras; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const revenda = await criarRevenda(req, "Revenda Plano");
  assert.equal((await req("POST", "/api/owner/plano", { plano: "pago" }, revenda.auth)).status, 403);
  assert.equal((await req("POST", "/api/owner/plano", { plano: "gratis", usuarios_extras: 10 }, revenda.auth)).status, 403);
  const plano = await req("GET", "/api/owner/plano", undefined, revenda.auth);
  assert.equal(plano.body.plano, "gratis");
  assert.equal(plano.body.usuarios.extras, 0);
  const semSegredo = await req("POST", `/api/suporte/plano?tenant=${revenda.tenant}`, { plano: "pago" }, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 401);
  const inexistente = await req("POST", "/api/suporte/plano?tenant=nao-existe", { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(inexistente.status, 404);
  const suporte = await req("POST", `/api/suporte/plano?tenant=${revenda.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, revenda.auth)).body.plano, "pago");
});

test("endereço: troca uma vez só, leva plano e uso junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const revenda = await criarRevenda(req, "Revenda Endereço");
  const [produto] = await produtos(req, revenda.tenant);
  const criado = await req("POST", "/api/owner/pedidos", pedido(produto, { forma_pagamento: "dinheiro" }), revenda.auth);
  assert.equal(criado.status, 201, JSON.stringify(criado.body));
  const id = criado.body.pedido.id;
  for (const status of ["em_preparo", "em_rota", "entregue"]) {
    const r = await req("PATCH", `/api/owner/pedidos/${id}/status`, { status, forma_pagamento: "dinheiro" }, revenda.auth);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  // Uma visita à vitrine do endereço novo cria linha solta de plano: a troca não pode quebrar.
  await req("GET", "/api/public/loja?tenant=endereco-novo");
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, revenda.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["tenant_plano", "uso_mensal", "uso_evento", "pedidos", "owner_auth", "produtos", "tenant_contas"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(revenda.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT pedidos_entregues FROM uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { pedidos_entregues: number };
  assert.equal(uso.pedidos_entregues, 1);
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  assert.equal((await req("GET", "/api/owner/pedidos", undefined, novoAuth)).body.pedidos.length, 1);
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarRevenda(req, "Revenda Paga");
  await req("POST", `/api/suporte/plano?tenant=${paga.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);
});

test("equipe: o entregador nunca recebe o token do dono nem os poderes dele", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const revenda = await criarRevenda(req, "Revenda Equipe");
  await req("POST", `/api/suporte/plano?tenant=${revenda.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  for (const [email, papel] of [["entrega@revenda.com", "entregador"], ["balcao@revenda.com", "atendente"]]) {
    const r = await req("POST", "/api/owner/pessoas", { nome: papel, email, senha: "senha123", papel }, revenda.auth);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const login = await req("POST", "/api/auth/login", { email: "entrega@revenda.com", senha: "senha123" });
  assert.equal(login.status, 200);
  assert.equal(login.body.papel, "entregador");
  const auth = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": revenda.tenant };
  // O token do entregador não é o do dono.
  const { jwt_secret } = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?").get(revenda.tenant) as { jwt_secret: string };
  const dono = await comoDono(sqlite as never, "/api/owner/caixa", { "x-facin-tenant": revenda.tenant });
  assert.notEqual(auth.authorization, dono.authorization);
  assert.ok(jwt_secret);

  for (const [method, path, body] of [
    ["GET", "/api/owner/caixa"], ["POST", "/api/owner/caixa", { valor: 10 }], ["GET", "/api/owner/resumo"],
    ["GET", "/api/owner/plano"], ["POST", "/api/owner/plano", { plano: "gratis" }],
    ["GET", "/api/owner/pessoas"], ["POST", "/api/owner/pessoas", { nome: "X", email: "x@x.com", senha: "senha123" }],
    ["GET", "/api/settings"], ["PUT", "/api/settings", { pix_chave: "ladrao@x.com" }],
    ["POST", "/api/auth/slug", { slug: "roubado" }], ["POST", "/api/auth/senha", { email: "dono1@revenda.com", senha: "nova1234" }],
    ["POST", "/api/owner/setup", { pin: "1234" }], ["GET", "/api/owner/produtos"], ["POST", "/api/owner/pedidos", {}],
    ["GET", "/api/retencao/voltar"], ["GET", "/api/mensagens"], ["POST", "/api/plano/upgrade"],
  ] as Array<[string, string, unknown?]>) {
    const r = await req(method, path, body, auth);
    assert.ok(r.status === 401 || r.status === 403, `${method} ${path} abriu para o entregador (${r.status})`);
  }
  const pin = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(revenda.tenant) as { pin_hash: string };
  assert.equal(pin.pin_hash, "");

  // O que é dele: ver os pedidos, marcar saída e entrega; cancelar não.
  const [produto] = await produtos(req, revenda.tenant);
  const criado = await req("POST", "/api/owner/pedidos", pedido(produto), revenda.auth);
  const id = criado.body.pedido.id;
  assert.equal((await req("GET", "/api/owner/pedidos", undefined, auth)).status, 200);
  assert.equal((await req("GET", `/api/owner/pedidos/${id}`, undefined, auth)).status, 200);
  assert.equal((await req("GET", "/api/owner/me", undefined, auth)).body.papel, "entregador");
  assert.equal((await req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "cancelado" }, auth)).status, 403);
  assert.equal((await req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "em_preparo" }, revenda.auth)).status, 200);
  assert.equal((await req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "em_rota" }, auth)).status, 200);

  // O atendente lança pedido, mas também não mexe em caixa nem plano.
  const balcao = await req("POST", "/api/auth/login", { email: "balcao@revenda.com", senha: "senha123" });
  assert.equal(balcao.body.papel, "atendente");
  const authB = { authorization: `Bearer ${balcao.body.token}`, "x-facin-tenant": revenda.tenant };
  assert.equal((await req("POST", "/api/owner/pedidos", pedido(produto, { telefone: "(81) 95555-1111" }), authB)).status, 201);
  assert.equal((await req("GET", "/api/owner/caixa", undefined, authB)).status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, authB)).status, 403);
});
