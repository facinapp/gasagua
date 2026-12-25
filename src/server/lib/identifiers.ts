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
 * O número não é segredo (é sequencial e global). Por isso o código leva
 * um sufixo aleatório de 6 caracteres (30 bits, crypto.getRandomValues):
 * `PED-123-K7Q2MX`. Quem sabe o telefone e o próprio código não acha mais o
 * pedido do vizinho chutando o número. A rota pública só aceita esse
 * formato (`codigoPublicoValido`); os códigos antigos (`PED-123`) o dono
 * segue vendo no painel, mas o cliente não consulta mais por eles.
 */
import { get, run } from "../db.ts";

/** 32 símbolos sem os que se confundem (0/O, 1/I): 5 bits cada. */
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 6 caracteres aleatórios do ALFABETO (30 bits). */
export function sufixoAleatorio(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => ALFABETO[b & 31]).join("");
}

/** Código no formato novo, com o sufixo aleatório: `PED-123-K7Q2MX`. */
export function codigoPublicoValido(codigo: string): boolean {
  return /^[A-Z0-9]+-\d+-[A-HJ-NP-Z2-9]{6}$/.test(codigo);
}

/** Código antigo, só sequencial (`PED-123`): o cliente não consulta mais por ele. */
export function codigoAntigo(codigo: string): boolean {
  return /^[A-Z0-9]+-\d+$/.test(codigo);
}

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

/** Próximo identificador de pedido (único no D1 inteiro), com sufixo aleatório. */
export async function nextPedidoIdentifier(): Promise<string> {
  if (!alinhado) await alinharContador();
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'pedido_counter' RETURNING value",
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de pedidos indisponível.");
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'pedido_prefix'");
  return `${prefix?.value || "PED"}-${next}-${sufixoAleatorio()}`;
}
