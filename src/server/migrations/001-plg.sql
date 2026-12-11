-- PLG gasagua: plano do tenant, uso mensal de pedidos entregues e a marca.
-- Idempotente nas tabelas. A coluna papel em tenant_contas roda uma vez
-- em bancos já criados; o worker também aplica isso se a coluna faltar.

CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  carencia_mes TEXT NOT NULL DEFAULT '',
  carencia_aberta_em TEXT NOT NULL DEFAULT '',
  carencia_ate TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  pedidos_entregues INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, mes)
);

CREATE TABLE IF NOT EXISTS uso_evento (
  tenant_id TEXT NOT NULL,
  pedido_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, pedido_id)
);

ALTER TABLE tenant_contas ADD COLUMN papel TEXT NOT NULL DEFAULT 'dono';
