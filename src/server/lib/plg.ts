/**
 * PLG da revenda: plano por tenant, pedidos entregues no mês e a carência.
 *
 * O contador sobe só quando o pedido passa a entregue, uma vez por pedido.
 * Mês em America/Sao_Paulo. O teto do grátis abre 72 horas de aviso.
 * Depois disso, só pedido novo para. Caixa, leitura e pedido em rota seguem.
 *
 * Preços são proposta. Não há cobrança automática.
 */
import { get, query, run } from "../db.ts";
import { formatBRL, isValidDateBR } from "../../shared/format.ts";
import { summarizeCaixa, type CaixaPedidoRow, type CaixaMovimentoRow } from "./pedidos.ts";

/** Único ponto dos números. Trocar aqui muda teto, vagas e a proposta. */
export const PLG = {
  tetoPedidosGratis: 200,
  tetoBairrosGratis: 8,
  usuariosGratis: 1,
  usuariosInclusosPago: 3,
  carenciaHoras: 72,
  precoPlanoMensal: 39.9,
  precoPlanoAnualMes: 31.9,
  precoUsuarioExtra: 9.9,
} as const;

export const MARCA_PUBLICA = "Pedido feito com o facin";

const FUSO = "America/Sao_Paulo";

export type PlanoCodigo = "gratis" | "pago";

export interface TenantPlano {
  tenant_id: string;
  plano: PlanoCodigo;
  ativado_em: string;
  origem: string;
  usuarios_extras: number;
  carencia_mes: string;
  carencia_aberta_em: string;
  carencia_ate: string;
}

export function mesEmSaoPaulo(agora: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(agora);
  const ano = parts.find((p) => p.type === "year")?.value ?? "1970";
  const mes = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${ano}-${mes}`;
}

export function diaEmSaoPaulo(agora: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

export function textoDataHoraSP(iso: string): string {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(data);
  const pegar = (tipo: string) => parts.find((p) => p.type === tipo)?.value ?? "";
  return `${pegar("day")}/${pegar("month")} às ${pegar("hour")}:${pegar("minute")}`;
}

export function propostaPlano() {
  const mensal = formatBRL(PLG.precoPlanoMensal);
  const anual = formatBRL(PLG.precoPlanoAnualMes);
  const extra = formatBRL(PLG.precoUsuarioExtra);
  return {
    aviso: "Proposta aguardando decisão. Ainda não há cobrança automática.",
    mensal,
    anual,
    usuarioExtra: extra,
    inclui: `${PLG.usuariosInclusosPago} pessoas no painel e pedidos entregues sem teto`,
    texto: `Proposta de plano pago: ${mensal} por mês, ou ${anual} por mês no ano. Inclui ${PLG.usuariosInclusosPago} pessoas no painel. Pessoa extra: ${extra} por mês. A ativação é manual e ainda não cobra.`,
  };
}

export function decidirBloqueio(opts: {
  plano: PlanoCodigo;
  pedidos: number;
  carenciaAte: string;
  agora: Date;
}): { bloqueia: boolean; emCarencia: boolean; deveAbrirCarencia: boolean } {
  if (opts.plano === "pago") {
    return { bloqueia: false, emCarencia: false, deveAbrirCarencia: false };
  }
  const noTeto = opts.pedidos >= PLG.tetoPedidosGratis;
  if (!noTeto) return { bloqueia: false, emCarencia: false, deveAbrirCarencia: false };
  if (!opts.carenciaAte) {
    return { bloqueia: false, emCarencia: false, deveAbrirCarencia: true };
  }
  const fim = new Date(opts.carenciaAte);
  if (Number.isNaN(fim.getTime()) || opts.agora.getTime() < fim.getTime()) {
    return { bloqueia: false, emCarencia: true, deveAbrirCarencia: false };
  }
  return { bloqueia: true, emCarencia: false, deveAbrirCarencia: false };
}

export function limiteUsuarios(plano: PlanoCodigo, extras: number): number {
  const base = plano === "pago" ? PLG.usuariosInclusosPago : PLG.usuariosGratis;
  const extra = plano === "pago" ? Math.max(0, extras) : 0;
  return base + extra;
}

const PLG_TABELAS = [
  "CREATE TABLE IF NOT EXISTS tenant_plano (tenant_id TEXT PRIMARY KEY, plano TEXT NOT NULL DEFAULT 'gratis', ativado_em TEXT NOT NULL DEFAULT '', origem TEXT NOT NULL DEFAULT 'manual', usuarios_extras INTEGER NOT NULL DEFAULT 0, carencia_mes TEXT NOT NULL DEFAULT '', carencia_aberta_em TEXT NOT NULL DEFAULT '', carencia_ate TEXT NOT NULL DEFAULT '', updated_at TEXT DEFAULT (datetime('now')))",
  "CREATE TABLE IF NOT EXISTS uso_mensal (tenant_id TEXT NOT NULL, mes TEXT NOT NULL, pedidos_entregues INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, mes))",
  "CREATE TABLE IF NOT EXISTS uso_evento (tenant_id TEXT NOT NULL, pedido_id INTEGER NOT NULL, mes TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (tenant_id, pedido_id))",
];

export async function ensurePlg(): Promise<void> {
  for (const sql of PLG_TABELAS) await run(sql);
  const cols = await query<{ name: string }>("PRAGMA table_info(tenant_contas)");
  if (!cols.some((c) => c.name === "papel")) {
    await run("ALTER TABLE tenant_contas ADD COLUMN papel TEXT NOT NULL DEFAULT 'dono'");
  }
}

async function garantirPlano(tenant: string): Promise<TenantPlano> {
  await run(
    "INSERT OR IGNORE INTO tenant_plano (tenant_id, plano, origem) VALUES (?, 'gratis', 'manual')",
    [tenant],
  );
  const row = await get<TenantPlano>(
    `SELECT tenant_id, plano, ativado_em, origem, usuarios_extras, carencia_mes, carencia_aberta_em, carencia_ate
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  );
  return row ?? {
    tenant_id: tenant,
    plano: "gratis",
    ativado_em: "",
    origem: "manual",
    usuarios_extras: 0,
    carencia_mes: "",
    carencia_aberta_em: "",
    carencia_ate: "",
  };
}

async function pedidosDoMes(tenant: string, mes: string): Promise<number> {
  const row = await get<{ pedidos_entregues: number }>(
    "SELECT pedidos_entregues FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  );
  return row?.pedidos_entregues ?? 0;
}

async function abrirCarencia(tenant: string, mes: string, agora: Date): Promise<void> {
  const ate = new Date(agora.getTime() + PLG.carenciaHoras * 60 * 60 * 1000).toISOString();
  await run(
    `UPDATE tenant_plano
     SET carencia_mes = ?, carencia_aberta_em = ?, carencia_ate = ?, updated_at = datetime('now')
     WHERE tenant_id = ?`,
    [mes, agora.toISOString(), ate, tenant],
  );
}

/** Soma 1 no mês da entrega. A segunda chamada do mesmo pedido não soma. */
export async function contarEntrega(tenant: string, pedidoId: number, agora = new Date()): Promise<void> {
  await garantirPlano(tenant);
  const mes = mesEmSaoPaulo(agora);
  const inserted = await run(
    "INSERT OR IGNORE INTO uso_evento (tenant_id, pedido_id, mes) VALUES (?, ?, ?)",
    [tenant, pedidoId, mes],
  );
  if (!inserted.changes) return;
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, pedidos_entregues) VALUES (?, ?, 1)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET pedidos_entregues = pedidos_entregues + 1`,
    [tenant, mes],
  );
  const plano = await garantirPlano(tenant);
  const pedidos = await pedidosDoMes(tenant, mes);
  const carenciaDesteMes = plano.carencia_mes === mes ? plano.carencia_ate : "";
  const decisão = decidirBloqueio({
    plano: plano.plano,
    pedidos,
    carenciaAte: carenciaDesteMes,
    agora,
  });
  if (decisão.deveAbrirCarencia) await abrirCarencia(tenant, mes, agora);
}

export async function podeCriarPedido(tenant: string, agora = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  const plano = await garantirPlano(tenant);
  const mes = mesEmSaoPaulo(agora);
  const pedidos = await pedidosDoMes(tenant, mes);
  const carenciaDesteMes = plano.carencia_mes === mes ? plano.carencia_ate : "";
  let decisão = decidirBloqueio({
    plano: plano.plano,
    pedidos,
    carenciaAte: carenciaDesteMes,
    agora,
  });
  if (decisão.deveAbrirCarencia) {
    await abrirCarencia(tenant, mes, agora);
    decisão = { bloqueia: false, emCarencia: true, deveAbrirCarencia: false };
  }
  if (!decisão.bloqueia) return { ok: true };
  return {
    ok: false,
    error: `Os pedidos novos estão pausados neste mês. A rota passou de ${PLG.tetoPedidosGratis} entregas e o aviso de ${PLG.carenciaHoras} horas já terminou. Pedido que já está em preparo ou em rota segue até a entrega.`,
  };
}

export async function podeCriarBairro(tenant: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const plano = await garantirPlano(tenant);
  if (plano.plano === "pago") return { ok: true };
  const row = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM bairros WHERE tenant_id = ?",
    [tenant],
  );
  if ((row?.count ?? 0) < PLG.tetoBairrosGratis) return { ok: true };
  return {
    ok: false,
    error: `O plano grátis cobre ${PLG.tetoBairrosGratis} bairros. O plano pago libera a área sem teto. A ativação é manual e ainda não cobra.`,
  };
}

export async function usoDePessoas(tenant: string): Promise<{ usados: number; limite: number; plano: PlanoCodigo }> {
  const plano = await garantirPlano(tenant);
  const donos = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM tenant_contas WHERE tenant_id = ? AND COALESCE(papel, 'dono') = 'dono'",
    [tenant],
  );
  const extras = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM tenant_contas WHERE tenant_id = ? AND COALESCE(papel, 'dono') != 'dono'",
    [tenant],
  );
  const usados = Math.max(1, donos?.count ?? 0) + (extras?.count ?? 0);
  return {
    usados,
    limite: limiteUsuarios(plano.plano, plano.usuarios_extras),
    plano: plano.plano,
  };
}

export async function podeAdicionarPessoa(tenant: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const uso = await usoDePessoas(tenant);
  if (uso.usados < uso.limite) return { ok: true };
  if (uso.plano === "gratis") {
    return {
      ok: false,
      error: "O plano grátis tem 1 pessoa no painel. O plano pago inclui 3, e cada pessoa extra é uma proposta com ativação manual.",
    };
  }
  return {
    ok: false,
    error: "As vagas do painel estão preenchidas. Uma pessoa extra pede ativação manual, sem cobrança automática.",
  };
}

export interface PainelPlano {
  plano: PlanoCodigo;
  origem: string;
  ativadoEm: string;
  mes: string;
  pedidosEntregues: number;
  teto: number | null;
  emCarencia: boolean;
  bloqueiaNovosPedidos: boolean;
  carenciaAte: string;
  carenciaAteTexto: string;
  marca: boolean;
  usuarios: { usados: number; limite: number; extras: number };
  bairros: { usados: number; limite: number | null };
  recursos: { rota: boolean; caixaPeriodo: boolean; retorno: boolean };
  proposta: ReturnType<typeof propostaPlano>;
}

export async function painelPlano(tenant: string, agora = new Date()): Promise<PainelPlano> {
  const plano = await garantirPlano(tenant);
  const mes = mesEmSaoPaulo(agora);
  const pedidos = await pedidosDoMes(tenant, mes);
  const carenciaDesteMes = plano.carencia_mes === mes ? plano.carencia_ate : "";
  let decisão = decidirBloqueio({
    plano: plano.plano,
    pedidos,
    carenciaAte: carenciaDesteMes,
    agora,
  });
  if (decisão.deveAbrirCarencia) {
    await abrirCarencia(tenant, mes, agora);
    const atualizado = await garantirPlano(tenant);
    decisão = decidirBloqueio({
      plano: atualizado.plano,
      pedidos,
      carenciaAte: atualizado.carencia_mes === mes ? atualizado.carencia_ate : "",
      agora,
    });
  }
  const pessoas = await usoDePessoas(tenant);
  const bairros = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM bairros WHERE tenant_id = ?",
    [tenant],
  );
  const pago = plano.plano === "pago";
  const ate = (await garantirPlano(tenant)).carencia_mes === mes
    ? (await garantirPlano(tenant)).carencia_ate
    : "";
  return {
    plano: plano.plano,
    origem: plano.origem || "manual",
    ativadoEm: plano.ativado_em,
    mes,
    pedidosEntregues: pedidos,
    teto: pago ? null : PLG.tetoPedidosGratis,
    emCarencia: decisão.emCarencia,
    bloqueiaNovosPedidos: decisão.bloqueia,
    carenciaAte: decisão.emCarencia || decisão.bloqueia ? ate : "",
    carenciaAteTexto: (decisão.emCarencia || decisão.bloqueia) && ate ? textoDataHoraSP(ate) : "",
    marca: !pago,
    usuarios: { usados: pessoas.usados, limite: pessoas.limite, extras: plano.usuarios_extras },
    bairros: {
      usados: bairros?.count ?? 0,
      limite: pago ? null : PLG.tetoBairrosGratis,
    },
    recursos: { rota: pago, caixaPeriodo: pago, retorno: pago },
    proposta: propostaPlano(),
  };
}

export async function definirPlano(
  tenant: string,
  plano: PlanoCodigo,
  usuariosExtras: number,
  agora = new Date(),
): Promise<PainelPlano> {
  await garantirPlano(tenant);
  const extras = Number.isInteger(usuariosExtras) && usuariosExtras >= 0 && usuariosExtras <= 30
    ? usuariosExtras
    : 0;
  if (plano === "pago") {
    await run(
      `UPDATE tenant_plano
       SET plano = 'pago', origem = 'manual', ativado_em = ?, usuarios_extras = ?, updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [agora.toISOString(), extras, tenant],
    );
  } else {
    await run(
      `UPDATE tenant_plano
       SET plano = 'gratis', origem = 'manual', usuarios_extras = ?, updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [extras, tenant],
    );
  }
  return painelPlano(tenant, agora);
}

export async function resumoRota(tenant: string, de: string, ate: string) {
  if (!isValidDateBR(de) || !isValidDateBR(ate) || de > ate) {
    return { ok: false as const, error: "Informe o período com datas válidas." };
  }
  const porBairro = await query(
    `SELECT COALESCE(NULLIF(bairro, ''), 'Sem bairro') as bairro,
            COUNT(*) as pedidos, ROUND(SUM(total), 2) as total
     FROM pedidos
     WHERE tenant_id = ? AND status = 'entregue' AND date(created_at) BETWEEN ? AND ?
     GROUP BY bairro
     ORDER BY pedidos DESC`,
    [tenant, de, ate],
  );
  const produtos = await query(
    `SELECT pr.name as nome, SUM(i.quantidade) as quantidade,
            ROUND(SUM(i.quantidade * i.preco_unitario), 2) as total
     FROM pedido_itens i
     JOIN pedidos p ON p.id = i.pedido_id AND p.tenant_id = i.tenant_id
     JOIN produtos pr ON pr.id = i.produto_id AND pr.tenant_id = i.tenant_id
     WHERE p.tenant_id = ? AND p.status = 'entregue' AND date(p.created_at) BETWEEN ? AND ?
     GROUP BY pr.id
     ORDER BY quantidade DESC
     LIMIT 8`,
    [tenant, de, ate],
  );
  const ticket = await get<{ pedidos: number; ticket: number }>(
    `SELECT COUNT(*) as pedidos, ROUND(AVG(total), 2) as ticket
     FROM pedidos
     WHERE tenant_id = ? AND status = 'entregue' AND date(created_at) BETWEEN ? AND ?`,
    [tenant, de, ate],
  );
  const dias = await query(
    `SELECT date(created_at) as dia, COUNT(*) as pedidos
     FROM pedidos
     WHERE tenant_id = ? AND status = 'entregue' AND date(created_at) BETWEEN ? AND ?
     GROUP BY dia
     ORDER BY pedidos DESC, dia DESC
     LIMIT 7`,
    [tenant, de, ate],
  );
  return {
    ok: true as const,
    de,
    ate,
    pedidos: ticket?.pedidos ?? 0,
    ticketMedio: ticket?.ticket ?? 0,
    porBairro,
    produtos,
    diasDePico: dias,
  };
}

export async function caixaNoPeriodo(tenant: string, de: string, ate: string) {
  const pedidos = await query<CaixaPedidoRow>(
    `SELECT forma_pagamento, total FROM pedidos
     WHERE tenant_id = ? AND status = 'entregue' AND date(created_at) BETWEEN ? AND ?`,
    [tenant, de, ate],
  );
  const movimentos = await query<CaixaMovimentoRow & { id: number; descricao: string; data: string; tipo: string }>(
    `SELECT id, tipo, forma_pagamento, valor, descricao, data FROM caixa_movimentos
     WHERE tenant_id = ? AND data BETWEEN ? AND ?
     ORDER BY data, id`,
    [tenant, de, ate],
  );
  return {
    de,
    ate,
    ...summarizeCaixa(pedidos, movimentos),
    movimentos,
  };
}
