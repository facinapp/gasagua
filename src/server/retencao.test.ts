import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { run } from "./db.ts";
import { bindDatabase } from "./db.ts";
import { ensureSeeded } from "./seed.ts";
import { recorrenciaCliente, listarRetorno } from "./lib/retencao.ts";

function setup() {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(headers ?? {}) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, db };
}

test("retencao: cliente recorrente após pedidos em meses distintos", async () => {
  const { db } = setup();
  bindDatabase(db);
  await ensureSeeded();
  await run(
    `INSERT INTO pedidos (tenant_id, identifier, cliente_id, status, total, forma_pagamento, created_at)
     VALUES ('default', 'PED-R1', 1, 'entregue', 110, 'dinheiro', '2026-01-10 12:00:00')`,
  );
  await run(
    `INSERT INTO pedidos (tenant_id, identifier, cliente_id, status, total, forma_pagamento, created_at)
     VALUES ('default', 'PED-R2', 1, 'entregue', 12, 'dinheiro', '2026-02-10 12:00:00')`,
  );
  const rec = await recorrenciaCliente("default", 1);
  assert.equal(rec.recorrente, true);
  assert.equal(rec.meses_distintos, 2);
});

test("retencao: Hora de voltar lista quem passou do prazo", async () => {
  const { db } = setup();
  bindDatabase(db);
  await ensureSeeded();
  await run(
    `INSERT INTO pedidos (tenant_id, identifier, cliente_id, status, total, forma_pagamento, created_at)
     VALUES ('default', 'PED-V1', 2, 'entregue', 110, 'dinheiro', '2026-01-01 12:00:00')`,
  );
  const lista = await listarRetorno("default", 30, "2026-12-09");
  assert.ok(lista.some((r) => r.cliente_id === 2 && r.dias_sem_pedido > 30));
});
