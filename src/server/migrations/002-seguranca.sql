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
--  - Tabela de tentativas para o limite de login, de cadastro e da
--    consulta pública de pedido.
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
