/**
 * Identificadores de pedido — `PED-N` (PED-1, PED-2, ...).
 *
 * O número vem de um contador ÚNICO do D1 (`_meta.pedido_counter`),
 * incrementado numa instrução só (UPDATE ... RETURNING), sem corrida entre
 * dois pedidos. Antes era SELECT e depois gravação: dois pedidos ao mesmo
 * tempo pegavam o mesmo número e um deles falhava com erro 500 depois de o
 * estoque já ter sido baixado.
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior número
 * já usado, para nunca repetir um identificador emitido antes. O prefixo
 * vive em `_meta` (pedido_prefix).
 *
 * O número não é segredo: acompanhar o pedido pela rota pública pede o
 * número E o telefone de quem pediu (routes/public.ts).
 */
import { get, run } from "../db.ts";

let alinhado = false;

async function alinharContador(): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('pedido_counter', '0')");
  const maior = await get<{ n: number | null }>(
    "SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM pedidos",
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = 'pedido_counter' AND CAST(value AS INTEGER) < ?",
      [n, n],
    );
  }
  alinhado = true;
}

/** Próximo identificador de pedido (único no D1 inteiro). */
export async function nextPedidoIdentifier(): Promise<string> {
  if (!alinhado) await alinharContador();
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'pedido_counter' RETURNING value",
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de pedidos indisponível.");
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'pedido_prefix'");
  return `${prefix?.value || "PED"}-${next}`;
}
