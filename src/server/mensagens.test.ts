import test from "node:test";
import assert from "node:assert/strict";
import {
  primeiroNome, renderMensagem, normalizePhoneWaMe, waMeLink,
  confirmacaoPedidoMessage, saidaEntregaMessage, retornoMessage,
} from "../shared/mensagens.ts";

test("mensagens: {nome} e primeiro nome", () => {
  assert.equal(primeiroNome("Ana Souza"), "Ana");
  assert.equal(renderMensagem("Oi, {nome}!", "Bruno Almeida"), "Oi, Bruno!");
});

test("mensagens: wa.me exige DDD; sem DDD não gera link", () => {
  assert.equal(normalizePhoneWaMe("(81) 99999-8888"), "5581999998888");
  assert.equal(normalizePhoneWaMe("99999-8888"), "");
  assert.equal(waMeLink("99999-8888", "oi"), "");
  assert.ok(waMeLink("(81) 99999-8888", "oi").startsWith("https://wa.me/5581999998888"));
});

test("mensagens: confirmação, saída e retorno em PT-BR", () => {
  const conf = confirmacaoPedidoMessage({
    shopName: "Gás e Água Piloto",
    clientName: "Ana Souza",
    identifier: "PED-1",
    total: "R$ 110,00",
    tipoEntrega: "entrega",
  });
  assert.ok(conf.includes("Ana"));
  assert.ok(conf.includes("PED-1"));
  assert.ok(conf.includes("entrega"));
  const saida = saidaEntregaMessage({
    shopName: "Gás e Água Piloto", clientName: "Ana Souza", identifier: "PED-1",
  });
  assert.ok(saida.includes("saiu para entrega"));
  const retorno = retornoMessage({
    shopName: "Gás e Água Piloto", clientName: "Ana Souza", diasSemPedido: 35,
  });
  assert.ok(retorno.includes("mês") || retorno.includes("meses"));
});
