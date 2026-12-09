import test from "node:test";
import assert from "node:assert/strict";
import {
  formatPhoneBR, isValidPhoneBR, formatBRL, formatISODateBR,
  parseDateBR, isValidTimeBR, formatDateBR,
} from "./format.ts";

test("format: telefone BR com DDD e validação", () => {
  assert.equal(formatPhoneBR("81999998888"), "(81) 99999-8888");
  assert.equal(isValidPhoneBR("(81) 99999-8888"), true);
  assert.equal(isValidPhoneBR("99999-8888"), false);
  assert.equal(isValidPhoneBR("819999"), false);
});

test("format: datas DD/MM/AAAA e ISO", () => {
  assert.equal(formatISODateBR("2026-12-09"), "09/12/2026");
  assert.equal(parseDateBR("09/12/2026"), "2026-12-09");
  assert.equal(parseDateBR("31/02/2026"), null);
  assert.equal(formatDateBR("09122026"), "09/12/2026");
});

test("format: BRL e hora", () => {
  assert.ok(formatBRL(110).includes("110"));
  assert.equal(isValidTimeBR("07:00"), true);
  assert.equal(isValidTimeBR("25:00"), false);
});
