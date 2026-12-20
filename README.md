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
- Sem a chave, o app segue como antes (ativação manual pelo suporte).
- Publicação: cada merge no branch principal publica pelo Workers Builds.
