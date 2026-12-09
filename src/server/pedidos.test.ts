import test from "node:test";
import assert from "node:assert/strict";
import {
  canTransition, applyStockDecrement, applyStockReturn, summarizeCaixa,
  isValidFormaPagamento, isLowStock,
} from "./lib/pedidos.ts";

test("pedidos: transições de status válidas", () => {
  assert.equal(canTransition("recebido", "em_preparo"), true);
  assert.equal(canTransition("em_preparo", "em_rota"), true);
  assert.equal(canTransition("em_rota", "entregue"), true);
  assert.equal(canTransition("recebido", "cancelado"), true);
  assert.equal(canTransition("entregue", "cancelado"), false);
  assert.equal(canTransition("recebido", "entregue"), false);
});

test("pedidos: estoque nunca fica negativo", () => {
  assert.equal(applyStockDecrement(10, 3), 7);
  assert.equal(applyStockDecrement(2, 3), null);
  assert.equal(applyStockDecrement(5, 0), null);
  assert.equal(applyStockReturn(7, 3), 10);
  assert.equal(isLowStock(5, 5), true);
  assert.equal(isLowStock(6, 5), false);
});

test("pedidos: formas de pagamento e caixa do dia", () => {
  assert.equal(isValidFormaPagamento("pix_entrega"), true);
  assert.equal(isValidFormaPagamento("boleto"), false);
  const resumo = summarizeCaixa(
    [{ forma_pagamento: "pix_entrega", total: 110 }, { forma_pagamento: "dinheiro", total: 12 }],
    [{ tipo: "saida", forma_pagamento: "dinheiro", valor: 20 }, { tipo: "entrada", forma_pagamento: "dinheiro", valor: 5 }],
  );
  assert.equal(resumo.pedidos_entregues, 2);
  assert.equal(resumo.total_entradas, 127);
  assert.equal(resumo.total_saidas, 20);
  assert.equal(resumo.saldo, 107);
  assert.equal(resumo.por_forma.pix_entrega, 110);
});
