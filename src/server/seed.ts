/**
 * Seed do piloto gás e água — dados de exemplo em PT-BR, sem dado real.
 *
 * Produtos realistas (botijão, água, gelo), bairros com taxa e alguns
 * clientes. O seed só insere quando a tabela está vazia no D1 inteiro
 * (piloto) ou quando o tenant novo não tem produtos (seedTenant).
 */
import { get, query, run } from "./db.ts";

/** [id, name, description, category, price, cost, stock, low_stock_alert, unit] */
const PRODUTOS: ReadonlyArray<readonly [number, string, string, string, number, number, number, number, string]> = [
  [1, "Botijão P13", "Gás de cozinha 13 kg, troca do vazio.", "gas", 110, 80, 40, 8, "un"],
  [2, "Botijão P45", "Gás 45 kg para comércio e indústria.", "gas", 380, 290, 12, 3, "un"],
  [3, "Galão de água 20L", "Água mineral 20 litros, entrega do cheio.", "agua", 12, 5, 80, 15, "un"],
  [4, "Água mineral 500ml (fardo)", "Fardo com 12 unidades de 500 ml.", "agua", 18, 10, 50, 10, "fardo"],
  [5, "Gelo 5kg", "Saco de gelo 5 kg.", "gelo", 15, 6, 30, 8, "un"],
];

/** [id, name, phone, endereco, bairro] */
const CLIENTES: ReadonlyArray<readonly [number, string, string, string, string]> = [
  [1, "Ana Souza", "(81) 99911-2233", "Rua das Palmeiras, 120", "Boa Viagem"],
  [2, "Bruno Almeida", "(81) 98822-3344", "Av. Norte, 890", "Casa Amarela"],
  [3, "Carla Mendes", "(81) 97733-4455", "Rua do Sol, 45", "Boa Viagem"],
  [4, "Diego Ferreira", "(81) 96644-5566", "Rua Nova, 10", "Imbiribeira"],
];

/** [id, nome, taxa_entrega] */
const BAIRROS: ReadonlyArray<readonly [number, string, number]> = [
  [1, "Boa Viagem", 8],
  [2, "Casa Amarela", 10],
  [3, "Imbiribeira", 7],
  [4, "Pina", 8],
  [5, "Recife Antigo", 12],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('pedido_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('pedido_prefix', 'PED')");
    await run("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES ('default', 'Gás e Água Piloto', '')");
    await seedIfEmpty(
      "produtos",
      ["id", "name", "description", "category", "price", "cost", "stock", "low_stock_alert", "unit", "tenant_id"],
      PRODUTOS.map((p) => [...p, "default"] as const),
    );
    await seedIfEmpty(
      "clientes",
      ["id", "name", "phone", "endereco", "bairro", "tenant_id"],
      CLIENTES.map((c) => [...c, "default"] as const),
    );
    await seedIfEmpty(
      "bairros",
      ["id", "nome", "taxa_entrega", "tenant_id"],
      BAIRROS.map((b) => [...b, "default"] as const),
    );
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): mesmos produtos e bairros de
 * exemplo, com o tenant_id do novo tenant. Idempotente.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM produtos WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, description, category, price, cost, stock, alert, unit] of PRODUTOS) {
    await run(
      "INSERT INTO produtos (tenant_id, name, description, category, price, cost, stock, low_stock_alert, unit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, description, category, price, cost, stock, alert, unit],
    );
  }
  for (const [, nome, taxa] of BAIRROS) {
    await run(
      "INSERT INTO bairros (tenant_id, nome, taxa_entrega) VALUES (?, ?, ?)",
      [tenant, nome, taxa],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
}

export async function listProdutos(tenant: string): Promise<unknown[]> {
  return query(
    "SELECT * FROM produtos WHERE tenant_id = ? AND active = 1 ORDER BY category, name",
    [tenant],
  );
}
