import test from "node:test";
import assert from "node:assert/strict";
import { parseHorarios, defaultHorarios, weekdayOf, horarioDoDia, defaultSettings } from "./lib/settings.ts";

test("settings: horários padrão e parse", () => {
  const h = defaultHorarios();
  assert.equal(h["0"].aberto, false);
  assert.equal(h["1"].aberto, true);
  assert.equal(h["1"].inicio, "07:00");
  assert.ok(parseHorarios(h));
  assert.equal(parseHorarios({ "0": { aberto: true, inicio: "19:00", fim: "07:00" } }), null);
  assert.equal(parseHorarios(null), null);
});

test("settings: weekdayOf e horarioDoDia", () => {
  // 2026-12-09 é quarta-feira
  assert.equal(weekdayOf("2026-12-09"), 3);
  const settings = defaultSettings();
  assert.ok(horarioDoDia(settings, "2026-12-09"));
  assert.equal(horarioDoDia(settings, "2026-12-13"), null); // domingo
});
