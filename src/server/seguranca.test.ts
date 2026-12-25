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
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-teste", ...envExtra };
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
  const piloto = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "suporte-teste" });
  assert.equal(piloto.status, 404);
  // Logado na conta, o dono cria o PIN uma vez.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "864213" }, vitima.auth)).status, 200);
  assert.equal((await req("POST", "/api/owner/login", { pin: "864213" }, { "x-facin-tenant": vitima.tenant })).status, 200);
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
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, { "x-facin-suporte": "suporte-teste" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246813" }, { "cf-connecting-ip": "203.0.113.10" });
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
  // Uma visita à vitrine de um endereço sem revenda dá 404 e não cria nada.
  assert.equal((await req("GET", "/api/public/loja?tenant=endereco-novo")).status, 404);
  const solta = sqlite.prepare("SELECT COUNT(*) as n FROM tenant_plano WHERE tenant_id = 'endereco-novo'").get() as { n: number };
  assert.equal(solta.n, 0, "a visita criou linha de plano");
  // Linha solta de plano grátis (de antes desta correção) não quebra a troca.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano, origem) VALUES ('endereco-novo', 'gratis', 'manual')").run();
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
  assert.equal((await req("GET", "/api/owner/me", undefined, auth)).body.papel, "entregador");
  // Pedido só recebido ainda não é dele (ver o teste do recorte abaixo).
  assert.equal((await req("GET", `/api/owner/pedidos/${id}`, undefined, auth)).status, 404);
  assert.equal((await req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "em_preparo" }, revenda.auth)).status, 200);
  assert.equal((await req("GET", `/api/owner/pedidos/${id}`, undefined, auth)).status, 200);
  assert.equal((await req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "cancelado" }, auth)).status, 403);
  assert.equal((await req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "em_rota" }, auth)).status, 200);

  // O atendente lança pedido, mas também não mexe em caixa nem plano.
  const balcao = await req("POST", "/api/auth/login", { email: "balcao@revenda.com", senha: "senha123" });
  assert.equal(balcao.body.papel, "atendente");
  const authB = { authorization: `Bearer ${balcao.body.token}`, "x-facin-tenant": revenda.tenant };
  assert.equal((await req("POST", "/api/owner/pedidos", pedido(produto, { telefone: "(81) 95555-1111" }), authB)).status, 201);
  assert.equal((await req("GET", "/api/owner/caixa", undefined, authB)).status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, authB)).status, 403);
});

/** Revenda antiga do piloto: dados sem linha em `tenants` (setup antigo, ?tenant=). */
function revendaOrfa(sqlite: ReturnType<typeof setup>["sqlite"], slug: string, comAcesso: boolean) {
  if (comAcesso) {
    sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'hash-antigo', ?)").run(slug, `segredo-${slug}`);
  }
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone, endereco, bairro) VALUES (?, 'Cliente Antigo', '(81) 90000-0001', 'Rua Velha, 1', 'Pina')").run(slug);
  sqlite.prepare("INSERT INTO pedidos (tenant_id, identifier, cliente_id, total) VALUES (?, 'PED-900', 1, 110)").run(slug);
}

function linhas(sqlite: ReturnType<typeof setup>["sqlite"], tabela: string, slug: string): number {
  return (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(slug) as { n: number }).n;
}

test("B1 endereço: trocar para o endereço de uma revenda antiga sem linha em tenants dá 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  revendaOrfa(sqlite, "gas-do-ze", true);
  revendaOrfa(sqlite, "agua-da-maria", false);
  const intrusa = await criarRevenda(req, "Revenda Intrusa");
  for (const alvo of ["gas-do-ze", "agua-da-maria"]) {
    const troca = await req("POST", "/api/auth/slug", { slug: alvo }, intrusa.auth);
    assert.equal(troca.status, 409, `${alvo}: ${JSON.stringify(troca.body)}`);
    assert.equal(troca.body.token, undefined);
    assert.equal(linhas(sqlite, "clientes", alvo), 1, `${alvo}: clientes apagados`);
    assert.equal(linhas(sqlite, "pedidos", alvo), 1, `${alvo}: pedidos apagados`);
  }
  assert.equal(linhas(sqlite, "owner_auth", "gas-do-ze"), 1, "o acesso do dono antigo foi apagado");
  // A intrusa continua no endereço dela, com a troca ainda disponível.
  assert.equal(linhas(sqlite, "tenants", intrusa.tenant), 1);
  const livre = await req("POST", "/api/auth/slug", { slug: "intrusa-nova" }, intrusa.auth);
  assert.equal(livre.status, 200, JSON.stringify(livre.body));
});

test("B1 cadastro: quem se cadastra com o nome de uma revenda antiga ganha outro endereço, nunca os dados dela", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  revendaOrfa(sqlite, "gas-do-ze", false);
  revendaOrfa(sqlite, "agua-da-maria", true);
  const r = await req("POST", "/api/auth/cadastro", { email: "novo@x.com", senha: "senha123", nome_empresa: "Gás do Zé" }, { "cf-connecting-ip": "198.51.100.200" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.tenant, "gas-do-ze");
  const alvo = await req("GET", "/api/owner/clientes", undefined, { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": "gas-do-ze" });
  assert.equal(alvo.status, 401);
  assert.equal(linhas(sqlite, "tenant_contas", "gas-do-ze"), 0, "a conta nova caiu no endereço antigo");
  // Pelo Google também.
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: "maria@x.com", sub: "sub-maria", name: "Água da Maria",
  }), { status: 200 })) as typeof fetch;
  const g = await req("POST", "/api/auth/google", { id_token: "token-ok", nome_empresa: "Água da Maria" }, { "cf-connecting-ip": "198.51.100.201" });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  assert.notEqual(g.body.tenant, "agua-da-maria");
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'agua-da-maria'").get() as { jwt_secret: string };
  assert.equal(segredo.jwt_secret, "segredo-agua-da-maria");
  assert.equal(linhas(sqlite, "clientes", "agua-da-maria"), 1);
});

test("limite: 30 PINs errados em paralelo, no máximo 5 conferidos", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, { "x-facin-suporte": "suporte-teste" })).status, 200);
  const rajada = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(1000 + i) }, { "cf-connecting-ip": `203.0.113.${100 + i}` })));
  const conferidos = rajada.filter((r) => r.status !== 429).length;
  assert.ok(conferidos <= 5, `${conferidos} PINs conferidos na rajada`);
  // A senha também.
  const revenda = await criarRevenda(req, "Revenda Rajada");
  const senhas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/auth/login", { email: revenda.email, senha: `errada${i}` }, { "cf-connecting-ip": `203.0.114.${i}` })));
  assert.ok(senhas.filter((r) => r.status !== 429).length <= 5);
});

test("público: pedido tem limite por IP e teto de unidades; revenda inexistente dá 404 sem criar linha", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Limite");
  const [produto] = await produtos(req, revenda.tenant);
  const qs = `?tenant=${revenda.tenant}`;
  const ip = { "cf-connecting-ip": "203.0.113.200" };
  const estoque = () => (sqlite.prepare("SELECT stock FROM produtos WHERE id = ?").get(produto) as { stock: number }).stock;
  const antes = estoque();
  // Um pedido só não zera o estoque.
  const tudo = await req("POST", `/api/public/pedidos${qs}`, pedido(produto, { itens: [{ produto_id: produto, quantidade: antes }] }), ip);
  assert.equal(tudo.status, 400);
  assert.equal(estoque(), antes);
  let status: number[] = [];
  // LIMITE_PUBLICO do núcleo: 30 por hora por IP em cada revenda.
  for (let i = 0; i < 31; i++) {
    status.push((await req("POST", `/api/public/pedidos${qs}`, pedido(produto, { telefone: `(81) 97000-00${10 + i}` }), ip)).status);
  }
  assert.deepEqual(status.slice(0, 30), Array(30).fill(201), String(status));
  assert.equal(status[30], 429);
  // Outro IP segue pedindo: não há teto por loja que trave a revenda de fora.
  assert.equal((await req("POST", `/api/public/pedidos${qs}`, pedido(produto), { "cf-connecting-ip": "203.0.113.201" })).status, 201);
  // A vitrine não mostra estoque exato nem custo.
  const vitrine = JSON.stringify((await req("GET", `/api/public/produtos${qs}`)).body);
  assert.ok(!vitrine.includes("stock") && !vitrine.includes("cost"), vitrine);
  // Endereço inventado: 404 em tudo, e nenhuma linha nova.
  for (const path of ["/api/public/loja", "/api/public/produtos", "/api/public/bairros"]) {
    assert.equal((await req("GET", `${path}?tenant=slug-inventado`)).status, 404, path);
  }
  assert.equal((await req("POST", "/api/public/pedidos?tenant=slug-inventado", pedido(produto))).status, 404);
  assert.equal(linhas(sqlite, "tenant_plano", "slug-inventado"), 0);
  assert.equal(linhas(sqlite, "clientes", "slug-inventado"), 0);
});

test("público: o pedido com o telefone de um cliente não devolve o nome da ficha; consulta tem limite por IP", async () => {
  const { req } = setup();
  const revenda = await criarRevenda(req, "Revenda Nome");
  const [produto] = await produtos(req, revenda.tenant);
  const qs = `?tenant=${revenda.tenant}`;
  const primeiro = await req("POST", `/api/public/pedidos${qs}`, pedido(produto));
  assert.equal(primeiro.status, 201);
  const golpe = await req("POST", `/api/public/pedidos${qs}`, pedido(produto, { nome: "Xx", endereco: "Rua Falsa, 1" }), { "cf-connecting-ip": "203.0.113.90" });
  assert.equal(golpe.status, 201, JSON.stringify(golpe.body));
  const texto = JSON.stringify(golpe.body);
  for (const p of ["Maria Sigilo", "cliente", "tenant_id", "Rua do Segredo"]) assert.ok(!texto.includes(p), `vazou ${p}: ${texto}`);
  // Consulta: LIMITE_CONSULTA do núcleo, 20 a cada 15 min por IP e revenda, contando acerto e erro.
  const ip = { "cf-connecting-ip": "203.0.113.91" };
  const codigo = primeiro.body.identifier as string;
  const r: number[] = [];
  for (let i = 0; i < 21; i++) {
    r.push((await req("GET", `/api/public/pedidos/${codigo}${qs}&telefone=(81) 98888-7777`, undefined, ip)).status);
  }
  assert.deepEqual(r.slice(0, 20), Array(20).fill(200), String(r));
  assert.equal(r[20], 429);
});

test("google: e-mail que já tem conta com senha não entra nem é ligado pelo Google", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // O atacante cadastra antes o e-mail da vítima, com senha dele.
  const armadilha = await req("POST", "/api/auth/cadastro", { email: "vitima@gmail.com", senha: "senha-do-atacante", nome_empresa: "Armadilha" }, { "cf-connecting-ip": "198.51.100.210" });
  assert.equal(armadilha.status, 201);
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: "vitima@gmail.com", sub: "sub-vitima",
  }), { status: 200 })) as typeof fetch;
  const g = await req("POST", "/api/auth/google", { id_token: "token-ok" });
  assert.equal(g.status, 409, JSON.stringify(g.body));
  assert.equal(g.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = 'vitima@gmail.com'").get() as { google_sub: string };
  assert.equal(conta.google_sub, "", "o Google foi ligado à conta do atacante");
  // Conta criada pelo Google entra de novo pelo google_sub.
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: "outra@gmail.com", sub: "sub-outra",
  }), { status: 200 })) as typeof fetch;
  const nova = await req("POST", "/api/auth/google", { id_token: "token-ok" }, { "cf-connecting-ip": "198.51.100.211" });
  assert.equal(nova.status, 201);
  const volta = await req("POST", "/api/auth/google", { id_token: "token-ok" });
  assert.equal(volta.status, 200);
  assert.equal(volta.body.tenant, nova.body.tenant);
});

test("senha: trocar a senha derruba os tokens antigos; /api/auth/senha não cria co-dono", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Troca");
  const velho = revenda.auth;
  const troca = await req("POST", "/api/auth/senha", { email: revenda.email, senha: "nova-senha-1", senha_atual: "senha123" }, velho);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  assert.ok(troca.body.token);
  assert.equal((await req("GET", "/api/owner/resumo", undefined, velho)).status, 401, "o token antigo ainda vale");
  const novo = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": revenda.tenant };
  assert.equal((await req("GET", "/api/owner/resumo", undefined, novo)).status, 200);
  // Conta nova só por Pessoas (que confere as vagas do plano).
  for (let i = 0; i < 3; i++) {
    const r = await req("POST", "/api/auth/senha", { email: `codono${i}@x.com`, senha: "senha123", senha_atual: "nova-senha-1" }, novo);
    assert.equal(r.status, 403);
  }
  assert.equal(linhas(sqlite, "tenant_contas", revenda.tenant), 1);
});

test("equipe: entregador só vê pedidos em andamento; sai da equipe e o token cai; papel desconhecido não vira dono", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const revenda = await criarRevenda(req, "Revenda Recorte");
  await req("POST", `/api/suporte/plano?tenant=${revenda.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal((await req("POST", "/api/owner/pessoas", { nome: "Zé", email: "ze@entrega.com", senha: "senha123", papel: "entregador" }, revenda.auth)).status, 201);
  const [produto] = await produtos(req, revenda.tenant);
  const ids: number[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await req("POST", "/api/owner/pedidos", pedido(produto, { telefone: `(81) 96000-000${i}`, nome: `Cliente ${i}` }), revenda.auth);
    ids.push(r.body.pedido.id);
  }
  // 0: em rota; 1: só recebido; 2: entregue há um mês.
  for (const st of ["em_preparo", "em_rota"]) await req("PATCH", `/api/owner/pedidos/${ids[0]}/status`, { status: st }, revenda.auth);
  for (const st of ["em_preparo", "em_rota", "entregue"]) await req("PATCH", `/api/owner/pedidos/${ids[2]}/status`, { status: st }, revenda.auth);
  sqlite.prepare("UPDATE pedidos SET updated_at = datetime('now', '-30 days'), created_at = datetime('now', '-30 days') WHERE id = ?").run(ids[2]);
  const login = await req("POST", "/api/auth/login", { email: "ze@entrega.com", senha: "senha123" });
  const ze = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": revenda.tenant };
  const lista = await req("GET", "/api/owner/pedidos", undefined, ze);
  assert.deepEqual((lista.body.pedidos as Array<{ id: number }>).map((p) => p.id), [ids[0]]);
  const antigo = sqlite.prepare("SELECT date(created_at) as d FROM pedidos WHERE id = ?").get(ids[2]) as { d: string };
  assert.equal((await req("GET", `/api/owner/pedidos?data=${antigo.d}`, undefined, ze)).body.pedidos.length, 0);
  assert.equal((await req("GET", `/api/owner/pedidos/${ids[2]}`, undefined, ze)).status, 404);
  assert.equal((await req("GET", `/api/owner/pedidos/${ids[1]}`, undefined, ze)).status, 404);
  assert.equal((await req("GET", `/api/owner/pedidos/${ids[0]}`, undefined, ze)).status, 200);

  // O dono tira o Zé da equipe: o token dele para na hora.
  const pessoas = await req("GET", "/api/owner/pessoas", undefined, revenda.auth);
  const zeId = (pessoas.body.pessoas as Array<{ id: number; email: string }>).find((p) => p.email === "ze@entrega.com")!.id;
  const donoId = (pessoas.body.pessoas as Array<{ id: number; email: string }>).find((p) => p.email === revenda.email)!.id;
  assert.equal((await req("DELETE", `/api/owner/pessoas/${zeId}`, undefined, ze)).status, 403);
  assert.equal((await req("DELETE", `/api/owner/pessoas/${donoId}`, undefined, revenda.auth)).status, 403);
  assert.equal((await req("DELETE", `/api/owner/pessoas/${zeId}`, undefined, revenda.auth)).status, 200);
  assert.equal((await req("GET", "/api/owner/pedidos", undefined, ze)).status, 401);
  assert.equal(linhas(sqlite, "tenant_contas", revenda.tenant), 1);

  // Trocar a senha do entregador também derruba o token dele.
  assert.equal((await req("POST", "/api/owner/pessoas", { nome: "Ana", email: "ana@entrega.com", senha: "senha123", papel: "entregador" }, revenda.auth)).status, 201);
  const ana = await req("POST", "/api/auth/login", { email: "ana@entrega.com", senha: "senha123" });
  const anaAuth = { authorization: `Bearer ${ana.body.token}`, "x-facin-tenant": revenda.tenant };
  assert.equal((await req("GET", "/api/owner/pedidos", undefined, anaAuth)).status, 200);
  sqlite.prepare("UPDATE tenant_contas SET senha_hash = 'outro-hash' WHERE email = 'ana@entrega.com'").run();
  assert.equal((await req("GET", "/api/owner/pedidos", undefined, anaAuth)).status, 401);

  // Papel fora da lista não recebe o token do dono.
  sqlite.prepare("UPDATE tenant_contas SET papel = 'motorista' WHERE email = 'ana@entrega.com'").run();
  await req("POST", "/api/auth/senha", { email: "ana@entrega.com", senha: "senha456" }, revenda.auth);
  const motorista = await req("POST", "/api/auth/login", { email: "ana@entrega.com", senha: "senha456" });
  assert.equal(motorista.status, 403);
  assert.equal(motorista.body.token, undefined);
});

/* ---------- Rodada 3 ---------- */

function googleResponde(claims: Record<string, unknown>) {
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), ...claims,
  }), { status: 200 })) as typeof fetch;
}

test("google: id plantado pelo código antigo não abre a conta da vítima com a conta Google do atacante", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarRevenda(req, "Gas da Vitima");
  // O código antigo gravava o `sub` de um token sem assinatura em qualquer e-mail.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  googleResponde({ email: "atacante@gmail.com", sub: "sub-do-atacante" });
  const r = await req("POST", "/api/auth/google", { id_token: "token-ok" }, { "cf-connecting-ip": "198.51.100.230" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  // A dona de verdade, com o mesmo e-mail da conta, entra (maiúsculas não importam).
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-da-dona' WHERE email = ?").run(vitima.email);
  googleResponde({ email: vitima.email.toUpperCase(), sub: "sub-da-dona" });
  const dona = await req("POST", "/api/auth/google", { id_token: "token-ok" }, { "cf-connecting-ip": "198.51.100.231" });
  assert.equal(dona.status, 200, JSON.stringify(dona.body));
  assert.equal(dona.body.tenant, vitima.tenant);
});

test("PIN: o piloto só cria o primeiro PIN com o segredo do suporte; PIN novo tem de 6 a 8 dígitos", async () => {
  const { req } = setup();
  // Banco vazio: sem o segredo (ou com um errado), 404 e nada criado.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, { "x-facin-suporte": "chute" })).status, 404);
  assert.equal((await req("GET", "/api/owner/status")).body.hasPin, false);
  // Com o segredo: 4 dígitos não serve mais para PIN novo.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-suporte": "suporte-teste" })).status, 400);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, { "x-facin-suporte": "suporte-teste" })).status, 200);
  // Revenda logada na conta também cria o PIN com 6 a 8 dígitos.
  const revenda = await criarRevenda(req, "Revenda Pin Novo");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1234" }, revenda.auth)).status, 400);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "13579135" }, revenda.auth)).status, 200);
});

test("PIN: o PIN antigo de 4 dígitos ainda entra; trocar pede o PIN atual ou a senha e derruba os tokens", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Troca Pin");
  // PIN de 4 dígitos criado antes do deploy (hash PBKDF2 do núcleo).
  const { hashPin } = await import("./core/cripto.ts");
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4321"), revenda.tenant);
  const t = { "x-facin-tenant": revenda.tenant };
  const login = await req("POST", "/api/owner/login", { pin: "4321" }, { ...t, "cf-connecting-ip": "203.0.113.150" });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const tokenPin = { authorization: `Bearer ${login.body.token}`, ...t };
  // Só o token (roubado ou esquecido aberto) não troca o PIN.
  assert.equal((await req("POST", "/api/owner/pin", { pin: "999999" }, tokenPin)).status, 401);
  assert.equal((await req("POST", "/api/owner/pin", { pin: "999999", pin_atual: "0000" }, tokenPin)).status, 401);
  assert.equal((await req("POST", "/api/owner/pin", { pin: "999999", senha_atual: "chute123" }, tokenPin)).status, 401);
  // PIN novo de 4 dígitos: recusado.
  assert.equal((await req("POST", "/api/owner/pin", { pin: "9999", pin_atual: "4321" }, tokenPin)).status, 400);
  const troca = await req("POST", "/api/owner/pin", { pin: "999999", pin_atual: "4321" }, tokenPin);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // O token antigo caiu; o novo entra; o PIN antigo não.
  assert.equal((await req("GET", "/api/owner/clientes", undefined, tokenPin)).status, 401);
  const novo = { authorization: `Bearer ${troca.body.token}`, ...t };
  assert.equal((await req("GET", "/api/owner/clientes", undefined, novo)).status, 200);
  assert.equal((await req("POST", "/api/owner/login", { pin: "4321" }, { ...t, "cf-connecting-ip": "203.0.113.151" })).status, 401);
  // Com a senha da conta também troca.
  const pelaSenha = await req("POST", "/api/owner/pin", { pin: "11223344", senha_atual: "senha123" }, novo);
  assert.equal(pelaSenha.status, 200, JSON.stringify(pelaSenha.body));
  assert.equal((await req("POST", "/api/owner/login", { pin: "11223344" }, { ...t, "cf-connecting-ip": "203.0.113.152" })).status, 200);
});

test("PIN: o token da equipe nunca cria nem troca o PIN do dono", async () => {
  const { req } = setup();
  const revenda = await criarRevenda(req, "Revenda Equipe Pin");
  await req("POST", `/api/suporte/plano?tenant=${revenda.tenant}`, { plano: "pago" }, { "x-facin-suporte": "suporte-teste" });
  assert.equal((await req("POST", "/api/owner/pessoas", { nome: "Zé", email: "ze@pin.com", senha: "senha123", papel: "atendente" }, revenda.auth)).status, 201);
  const login = await req("POST", "/api/auth/login", { email: "ze@pin.com", senha: "senha123" });
  const equipe = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": revenda.tenant };
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, equipe)).status, 401);
  assert.equal((await req("POST", "/api/owner/pin", { pin: "246813", senha_atual: "senha123" }, equipe)).status, 403);
  assert.equal((await req("GET", "/api/owner/status", undefined, { "x-facin-tenant": revenda.tenant })).body.hasPin, false);
});

test("público: o teto soma as linhas do mesmo produto e limita o pedido inteiro", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Linhas");
  const ids = await produtos(req, revenda.tenant);
  const qs = `?tenant=${revenda.tenant}`;
  sqlite.prepare("UPDATE produtos SET stock = 100 WHERE tenant_id = ?").run(revenda.tenant);
  const total = () => (sqlite.prepare("SELECT SUM(stock) AS s FROM produtos WHERE tenant_id = ?").get(revenda.tenant) as { s: number }).s;
  const antes = total();
  // O mesmo produto em 10 linhas de 10 unidades: 100 unidades num pedido só.
  const repetido = Array.from({ length: 10 }, () => ({ produto_id: ids[0], quantidade: 10 }));
  for (let i = 0; i < 3; i++) {
    const r = await req("POST", `/api/public/pedidos${qs}`, pedido(ids[0], { itens: repetido }), { "cf-connecting-ip": `203.0.113.${160 + i}` });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  }
  // Duas linhas de 6 do mesmo produto passam do teto de 10 por produto.
  assert.equal((await req("POST", `/api/public/pedidos${qs}`, pedido(ids[0], {
    itens: [{ produto_id: ids[0], quantidade: 6 }, { produto_id: ids[0], quantidade: 6 }],
  }))).status, 400);
  // Vários produtos: no máximo 20 unidades no pedido.
  const muitos = ids.slice(0, 3).map((id) => ({ produto_id: id, quantidade: 10 }));
  assert.equal((await req("POST", `/api/public/pedidos${qs}`, pedido(ids[0], { itens: muitos }))).status, 400);
  assert.equal(total(), antes, "o estoque baixou com pedido recusado");
  // Duas linhas do mesmo produto dentro do teto: um item só, baixa somada.
  const ok = await req("POST", `/api/public/pedidos${qs}`, pedido(ids[0], {
    itens: [{ produto_id: ids[0], quantidade: 2 }, { produto_id: ids[0], quantidade: 3 }],
  }));
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(total(), antes - 5);
});

test("público: erro de formulário não conta no limite; consulta conta por revenda", async () => {
  const { req } = setup();
  const a = await criarRevenda(req, "Revenda Form A");
  const b = await criarRevenda(req, "Revenda Form B");
  const [produto] = await produtos(req, a.tenant);
  const ip = { "cf-connecting-ip": "203.0.113.170" };
  // 40 pedidos com o formulário errado (sem nome, sem telefone) não pesam.
  for (let i = 0; i < 40; i++) {
    const r = await req("POST", `/api/public/pedidos?tenant=${a.tenant}`, pedido(produto, { nome: "", telefone: "123" }), ip);
    assert.equal(r.status, 400);
  }
  const certo = await req("POST", `/api/public/pedidos?tenant=${a.tenant}`, pedido(produto), ip);
  assert.equal(certo.status, 201, JSON.stringify(certo.body));
  // Consulta: bloqueada na revenda A, o mesmo IP ainda consulta na B.
  const codigo = certo.body.identifier as string;
  const ipC = { "cf-connecting-ip": "203.0.113.171" };
  let ultimo = 0;
  for (let i = 0; i < 21; i++) {
    ultimo = (await req("GET", `/api/public/pedidos/${codigo}?tenant=${a.tenant}&telefone=(81) 98888-7777`, undefined, ipC)).status;
  }
  assert.equal(ultimo, 429);
  assert.equal((await req("GET", `/api/public/pedidos/${codigo}?tenant=${b.tenant}&telefone=(81) 98888-7777`, undefined, ipC)).status, 404);
});

test("código: sufixo aleatório; sabendo o telefone e o próprio código não se acha o pedido do vizinho", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Codigo");
  const [produto] = await produtos(req, revenda.tenant);
  const qs = `?tenant=${revenda.tenant}`;
  const vitima = await req("POST", `/api/public/pedidos${qs}`, pedido(produto), { "cf-connecting-ip": "203.0.113.180" });
  assert.equal(vitima.status, 201);
  // O atacante sabe o telefone da vítima e faz o próprio pedido logo depois.
  const meu = await req("POST", `/api/public/pedidos${qs}`, pedido(produto, { telefone: "(81) 97777-1111" }), { "cf-connecting-ip": "203.0.113.181" });
  const codigo = meu.body.identifier as string;
  assert.match(codigo, /^PED-\d+-[A-HJ-NP-Z2-9]{6}$/);
  const [, prefixo, numero, sufixo] = /^(\w+)-(\d+)-(\w+)$/.exec(codigo)!;
  const vizinho = `${prefixo}-${Number(numero) - 1}`;
  const ip = { "cf-connecting-ip": "203.0.113.182" };
  for (const chute of [vizinho, `${vizinho}-${sufixo}`, `${vizinho}-AAAAAA`, `${vizinho}-${sufixo.split("").reverse().join("")}`]) {
    const r = await req("GET", `/api/public/pedidos/${chute}${qs}&telefone=(81) 98888-7777`, undefined, ip);
    assert.equal(r.status, 404, `${chute} achou o pedido da vítima`);
  }
  // O código certo com o telefone certo acha.
  const certo = await req("GET", `/api/public/pedidos/${vitima.body.identifier}${qs}&telefone=(81) 98888-7777`, undefined, ip);
  assert.equal(certo.status, 200);
  // Código antigo, só com o número: o cliente é mandado falar com a revenda.
  const cliente = sqlite.prepare("SELECT cliente_id FROM pedidos WHERE identifier = ?").get(vitima.body.identifier) as { cliente_id: number };
  sqlite.prepare("INSERT INTO pedidos (tenant_id, identifier, cliente_id, total) VALUES (?, 'PED-77', ?, 110)").run(revenda.tenant, cliente.cliente_id);
  const antigo = await req("GET", `/api/public/pedidos/PED-77${qs}&telefone=(81) 98888-7777`, undefined, ip);
  assert.equal(antigo.status, 404);
  assert.match(String(antigo.body.error), /revenda/);
  const antigoMeus = await req("GET", `/api/public/meus-pedidos${qs}&codigo=PED-77&telefone=(81) 98888-7777`, undefined, ip);
  assert.equal(antigoMeus.status, 404);
});

test("endereço antigo: depois da troca fica reservado para sempre e a vitrine antiga dá 404", async () => {
  const { req, sqlite } = setup();
  const ze = await criarRevenda(req, "Gas do Ze Antigo");
  const antigo = ze.tenant;
  const troca = await req("POST", "/api/auth/slug", { slug: "ze-gas-novo" }, ze.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // Outro cadastro com o mesmo nome não pega o endereço antigo.
  const outro = await criarRevenda(req, "Gas do Ze Antigo");
  assert.notEqual(outro.tenant, antigo);
  // Nem a troca de endereço de outra revenda.
  const pega = await req("POST", "/api/auth/slug", { slug: antigo }, outro.auth);
  assert.equal(pega.status, 409, JSON.stringify(pega.body));
  // A vitrine e o pedido pelo endereço antigo: 404, nenhuma linha nova.
  const [produto] = await produtos(req, "ze-gas-novo");
  assert.equal((await req("GET", `/api/public/loja?tenant=${antigo}`)).status, 404);
  assert.equal((await req("POST", `/api/public/pedidos?tenant=${antigo}`, pedido(produto))).status, 404);
  for (const t of ["pedidos", "clientes", "tenant_plano", "owner_auth"]) assert.equal(linhas(sqlite, t, antigo), 0, t);
  assert.equal((await req("GET", "/api/public/loja?tenant=ze-gas-novo")).status, 200);
});

test("corrida: duas trocas de endereço ao mesmo tempo não dividem a revenda", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Corrida Slug");
  const [produto] = await produtos(req, revenda.tenant);
  assert.equal((await req("POST", `/api/public/pedidos?tenant=${revenda.tenant}`, pedido(produto))).status, 201);
  const r = await Promise.all(["corrida-um", "corrida-dois", "corrida-tres"].map((slug) =>
    req("POST", "/api/auth/slug", { slug }, revenda.auth)));
  const ok = r.filter((x) => x.status === 200);
  assert.equal(ok.length, 1, r.map((x) => `${x.status} ${JSON.stringify(x.body)}`).join(" | "));
  const novo = ok[0].body.tenant as string;
  for (const t of ["tenants", "owner_auth", "tenant_contas", "produtos", "pedidos", "clientes"]) {
    assert.equal(linhas(sqlite, t, revenda.tenant), 0, `${t} ficou no endereço antigo`);
  }
  for (const slug of ["corrida-um", "corrida-dois", "corrida-tres"].filter((s) => s !== novo)) {
    assert.equal(linhas(sqlite, "tenants", slug), 0);
    assert.equal(linhas(sqlite, "produtos", slug), 0);
  }
  assert.ok(linhas(sqlite, "pedidos", novo) === 1);
});

test("corrida: dois cadastros ao mesmo tempo com o mesmo e-mail não deixam revenda solta", async () => {
  const { req, sqlite } = setup();
  const r = await Promise.all([0, 1, 2].map((i) => req("POST", "/api/auth/cadastro", {
    email: "mesmo@email.com", senha: "senha123", nome_empresa: `Revenda Dupla ${i}`,
  }, { "cf-connecting-ip": `198.51.100.${240 + i}` })));
  const status = r.map((x) => x.status).sort();
  assert.deepEqual(status, [201, 409, 409], JSON.stringify(r.map((x) => x.body)));
  const soltas = sqlite.prepare("SELECT tenant_id FROM tenants WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenant_contas)").all();
  assert.deepEqual(soltas, []);
});

test("tenant: ?tenant= com maiúscula acha a revenda; inválido dá 404 em vez de cair no piloto", async () => {
  const { req } = setup();
  const revenda = await criarRevenda(req, "Revenda Maiuscula");
  const loja = await req("GET", `/api/public/loja?tenant=${revenda.tenant.toUpperCase()}`);
  assert.equal(loja.status, 200);
  assert.equal(loja.body.tenant, revenda.tenant);
  assert.equal((await req("GET", "/api/public/loja?tenant=Loja!Errada")).status, 404);
  assert.equal((await req("GET", "/api/public/produtos?tenant=a%20b")).status, 404);
});

test("pedido com o telefone de outro cliente guarda o nome digitado para o painel avisar", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Nome Digitado");
  const [produto] = await produtos(req, revenda.tenant);
  const qs = `?tenant=${revenda.tenant}`;
  assert.equal((await req("POST", `/api/public/pedidos${qs}`, pedido(produto))).status, 201);
  const golpe = await req("POST", `/api/public/pedidos${qs}`, pedido(produto, { nome: "Fulano Golpe", endereco: "Rua do Golpe, 9" }), { "cf-connecting-ip": "203.0.113.190" });
  assert.equal(golpe.status, 201);
  assert.ok(!JSON.stringify(golpe.body).includes("Maria Sigilo"));
  const id = (sqlite.prepare("SELECT id FROM pedidos WHERE identifier = ?").get(golpe.body.identifier) as { id: number }).id;
  const painel = await req("GET", `/api/owner/pedidos/${id}`, undefined, revenda.auth);
  assert.equal(painel.status, 200, JSON.stringify(painel.body));
  const p = (painel.body.pedido ?? painel.body) as Record<string, unknown>;
  assert.equal(p.cliente_name, "Maria Sigilo");
  assert.equal(p.nome_pedido, "Fulano Golpe");
});

test("senha: só o token não troca a senha do dono (senão trocava a senha e depois o PIN)", async () => {
  const { req, sqlite } = setup();
  const revenda = await criarRevenda(req, "Revenda Token Roubado");
  const roubado = revenda.auth;
  assert.equal((await req("POST", "/api/auth/senha", { email: revenda.email, senha: "do-ladrao-1" }, roubado)).status, 401);
  assert.equal((await req("POST", "/api/auth/senha", { email: revenda.email, senha: "do-ladrao-1", senha_atual: "chute123" }, roubado)).status, 401);
  assert.equal((await req("POST", "/api/auth/senha", { email: revenda.email, senha: "do-ladrao-1", pin_atual: "123456" }, roubado)).status, 401);
  // A senha do dono continua a mesma, e o PIN não sai sem prova.
  assert.equal((await req("POST", "/api/auth/login", { email: revenda.email, senha: "senha123" })).status, 200);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "777777" }, roubado)).status, 200, "criar o primeiro PIN segue com o token");
  assert.equal((await req("POST", "/api/owner/pin", { pin: "888888", senha_atual: "do-ladrao-1" }, roubado)).status, 401);
  // Com o PIN da empresa (fluxo "esqueci a senha" da tela de entrada), troca.
  const pin = await req("POST", "/api/owner/login", { pin: "777777" }, { "x-facin-tenant": revenda.tenant, "cf-connecting-ip": "203.0.113.200" });
  const pelaTela = await req("POST", "/api/auth/senha", { email: revenda.email, senha: "nova-senha-9", pin_atual: "777777" }, { authorization: `Bearer ${pin.body.token}`, "x-facin-tenant": revenda.tenant });
  assert.equal(pelaTela.status, 200, JSON.stringify(pelaTela.body));
  assert.equal((await req("POST", "/api/auth/login", { email: revenda.email, senha: "nova-senha-9" })).status, 200);
  assert.equal(linhas(sqlite, "tenant_contas", revenda.tenant), 1);
});
