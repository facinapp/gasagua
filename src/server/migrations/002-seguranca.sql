-- Segurança antes da venda no thelinkpays (25/12/2026).
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para bancos EXISTENTES,
-- aplicar na ordem, uma instrução por vez, ANTES do deploy:
--   wrangler d1 execute db-gasagua --remote --command "<instrução>"
--
-- O que muda:
--  - Pix por revenda (antes vinha de FACIN_PIX_* do Worker, igual para
--    todas as revendas). Quem usava o Pix do Worker no tenant piloto
--    continua com ele; as outras revendas cadastram o próprio Pix.
--  - Troca de endereço registrada (só uma vez, antes de pagar).
--  - Nome digitado no pedido (`pedidos.nome_pedido`): o painel avisa quando
--    alguém pediu com o telefone de um cliente usando outro nome.
--  - Tabela de tentativas para o limite de login, de cadastro, do pedido
--    público e da consulta pública de pedido.
--  - Tabela de endereços antigos: depois de uma troca, o slug de antes fica
--    reservado para sempre (ninguém mais se cadastra nele).
--  - Toda revenda com acesso (owner_auth) ganha linha em `tenants`. Uma
--    revenda antiga do piloto sem essa linha ficava "livre" para a troca de
--    endereço e para o cadastro de outra pessoa. O código novo já olha todas
--    as tabelas, e esta linha deixa a vitrine dela respondendo (sem linha em
--    `tenants`, as rotas públicas dão 404).
--
-- Antes, só leitura, para saber o que esperar:
--   SELECT tenant_id FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
--   SELECT COUNT(*) FROM tenant_contas WHERE senha_hash = '';
--
-- Os ALTER TABLE falham com "duplicate column name" se rodarem duas vezes
-- (inofensivo, mas por isso uma instrução por vez, nunca --file).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
ALTER TABLE pedidos ADD COLUMN nome_pedido TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
