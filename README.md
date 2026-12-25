# facin.app — gás e água

Piloto de pedidos e entrega para gás e água. Stack: Hono + D1 + Preact + Tailwind 4 + Vite.

## Desenvolvimento

```bash
npm install
npm test
npm run build
```

## Links

- Público: `/`, `/pedir`, `/p/<slug>`
- Painel: `/painel`
- Privacidade: `/privacidade`
- API pública: `/api/public/*`
- API do dono: `/api/owner/*`

Worker: `facin-gasagua`. D1: `db-gasagua` (id preenchido pelo orquestrador).

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o plano pago é ativado só pelo suporte (`POST /api/suporte/plano`, com o segredo `FACIN_SUPORTE_TOKEN` no header `x-facin-suporte`). O dono nunca marca o pago pelo painel.
- Publicação: cada merge no branch principal publica pelo Workers Builds.

## Segurança

O que o app garante, para que uma revenda que se cadastra nunca alcance os dados de outra, e para que o endereço do cliente nunca saia por uma rota pública:

- **Painel só com o token da própria revenda.** Toda rota do dono exige o token assinado com o segredo da revenda (`owner_auth.jwt_secret`) e com a revenda do pedido no token. Não existe modo piloto aberto, Cloudflare Access nem PIN/segredo global (`FACIN_OWNER_PIN`, `FACIN_JWT_SECRET`, `CF_ACCESS_*` foram removidos).
- **PIN.** `/api/owner/setup` sem login só cria o primeiro PIN do piloto (`default`) numa instalação nova. Uma revenda cadastrada cria o PIN já logada na conta. Nenhum PIN existente é sobrescrito, e ninguém reserva o acesso de um endereço que ainda não existe.
- **Login com Google** confere o ID token no Google (`aud`, `iss`, `exp`, e-mail verificado). Sem `GOOGLE_CLIENT_ID`, a rota responde 503.
- **Limite de tentativas** (`core/limite.ts`): PIN e senha bloqueiam depois de 5 erros por revenda/e-mail ou 20 por IP em 15 minutos; cadastro (e-mail ou Google), no máximo 5 por IP por hora; a consulta pública de pedido bloqueia o IP depois de 20 erros. PIN e senha usam PBKDF2 (o hash antigo é refeito no próximo login certo).
- **Equipe.** Atendente e entregador entram com e-mail e senha, mas recebem o token da equipe, nunca o do dono. O entregador vê os pedidos e marca saída e entrega; o atendente também lança pedido e consulta produtos, bairros e clientes. Caixa, plano, pessoas, ajustes, senha e troca de endereço são só do dono (403 para a equipe).
- **Plano pago** só vem do thelinkpays ou do suporte; o dono não marca o pago nem libera pessoas extras pelo painel.
- **Isolamento**: todo id que chega no pedido (produto, cliente, pedido) é conferido na revenda do pedido, e todo JOIN entre tabelas da revenda compara o `tenant_id`.
- **Endereço do cliente**: nenhuma rota pública devolve endereço, bairro, observações, nome ou telefone de cliente. Acompanhar o pedido (`/api/public/pedidos/PED-N` e `/api/public/meus-pedidos`) exige o número do pedido e o telefone juntos. A antiga `/api/public/cliente-endereco` saiu. Um pedido público com o telefone de um cliente já cadastrado não troca o nome nem o endereço da ficha.
- **Pix por revenda**: cada revenda cadastra a própria chave em Ajustes. `FACIN_PIX_*`, `FACIN_WHATSAPP` e `FACIN_SHOP_NAME` do Worker só valem para o piloto `default`.
- **Número do pedido** (`PED-N`) vem de um contador único e atômico, sem repetir.
- **Troca de endereço** (slug) uma vez só, antes do plano pago, levando todas as tabelas da revenda (plano e uso do mês inclusive).

Bancos que já existem precisam da migração `src/server/migrations/002-seguranca.sql` antes do deploy:

```sh
npx wrangler d1 execute db-gasagua --remote --file src/server/migrations/002-seguranca.sql
```

O núcleo comum (`src/server/core/`) é igual nos apps facin; não edite aqui (veja `src/server/core/README.md`).
