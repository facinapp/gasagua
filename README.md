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
- **Login com Google** confere o ID token no Google (`aud`, `iss`, `exp`, e-mail verificado) e acha a conta só pelo `google_sub`. Um e-mail que já tem conta sem Google recebe 409 (entre com a senha): ninguém cadastra o e-mail de outra pessoa e a recebe na própria revenda. Sem `GOOGLE_CLIENT_ID`, a rota responde 503.
- **Limite de tentativas** (`core/limite.ts`, `tentar`: conta antes de conferir, então pedidos em paralelo não furam; cada bloqueio seguido dobra, até 24 h): PIN e senha, 5 tentativas por revenda/e-mail ou 20 por IP em 15 minutos; cadastro (e-mail ou Google), 5 por IP por hora; pedido público, 10 por hora por IP em cada revenda; consulta pública de pedido, 10 a cada 15 minutos por IP. PIN e senha usam PBKDF2 (o hash antigo é refeito no próximo login certo).
- **Senha trocada** (`/api/auth/senha`) troca o segredo da revenda: todo token antigo cai e o dono recebe um novo. Essa rota não cria gente nova no painel (só a conta do próprio dono, se ainda não existe); equipe nova só por Pessoas, que confere as vagas do plano.
- **Equipe.** Atendente e entregador entram com e-mail e senha, mas recebem o token da equipe, nunca o do dono. O token é assinado com o id da conta, o papel e o hash da senha: tirar a pessoa da equipe (Ajustes › Remover, `DELETE /api/owner/pessoas/:id`), mudar o papel ou trocar a senha derruba o token na hora. Papel fora da lista não entra. O entregador vê só os pedidos em preparo, em rota e os entregues hoje, e marca saída e entrega; o atendente também lança pedido e consulta produtos, bairros e clientes. Caixa, plano, pessoas, ajustes, senha e troca de endereço são só do dono (403 para a equipe).
- **Plano pago** só vem do thelinkpays ou do suporte; o dono não marca o pago nem libera pessoas extras pelo painel.
- **Isolamento**: todo id que chega no pedido (produto, cliente, pedido) é conferido na revenda do pedido, e todo JOIN entre tabelas da revenda compara o `tenant_id`.
- **Endereço do cliente**: nenhuma rota pública devolve endereço, bairro, observações, nome ou telefone de cliente, nem a resposta do próprio pedido (o telefone de um cliente cadastrado não traz o nome da ficha). Acompanhar o pedido (`/api/public/pedidos/PED-N` e `/api/public/meus-pedidos`) exige o número do pedido e o telefone juntos. A antiga `/api/public/cliente-endereco` saiu. Um pedido público com o telefone de um cliente já cadastrado não mexe na ficha dele.
- **Vitrine e estoque**: revenda que não existe dá 404 em toda rota pública, sem criar linha. A vitrine diz se o produto tem estoque (`disponivel`), nunca quantas unidades nem o custo. Pelo site, até 10 unidades de cada produto e 10 produtos por pedido; a baixa do estoque é atômica (dois pedidos ao mesmo tempo não vendem o mesmo botijão).
- **Pix por revenda**: cada revenda cadastra a própria chave em Ajustes. `FACIN_PIX_*`, `FACIN_WHATSAPP` e `FACIN_SHOP_NAME` do Worker só valem para o piloto `default`.
- **Número do pedido** (`PED-N`) vem de um contador único e atômico, sem repetir.
- **Troca de endereço** (slug) uma vez só, antes do plano pago (conferido no thelinkpays na hora), levando todas as tabelas da revenda (plano e uso do mês inclusive). Endereço em uso por qualquer tabela (não só `tenants`) dá 409 e nada é apagado; o cadastro segue para `-2`, `-3`. Revenda antiga do piloto sem linha em `tenants` não é tomada nem apagada.

Bancos que já existem precisam da migração `src/server/migrations/002-seguranca.sql` ANTES do merge (o merge publica). Sem ela as configurações, o login e o cadastro dão 500. Rode uma instrução por vez (os `ALTER TABLE` falham na segunda vez e `--file` para no primeiro erro):

```sh
npx wrangler d1 execute db-gasagua --remote --command "<instrução>"
```

A última instrução cria a linha em `tenants` para toda revenda com acesso (`owner_auth`) que ainda não tem.

O núcleo comum (`src/server/core/`) é igual nos apps facin; não edite aqui (veja `src/server/core/README.md`).
