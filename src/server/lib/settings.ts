/**
 * Configurações da empresa — uma linha por tenant.
 *
 * Horários: JSON por dia da semana (0 = domingo).
 * Sem linha no banco, valem os padrões: seg–sáb 07:00–19:00, domingo fechado.
 */
import { get, run } from "../db.ts";
import { isValidTimeBR } from "../../shared/format.ts";

export interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

export type Horarios = Record<string, DiaHorario>;

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  horarios: Horarios;
  /** Dias sem pedido para entrar na lista "Hora de voltar" (padrão 30). */
  retorno_dias: number;
  estoque_alerta_padrao: number;
  /** Pix da própria revenda. Sem chave, o pedido não mostra Pix. */
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
}

export const DIAS_SEMANA = [
  "Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira",
  "Quinta-feira", "Sexta-feira", "Sábado",
];

export function defaultHorarios(): Horarios {
  const horarios: Horarios = {};
  for (let d = 0; d <= 6; d++) {
    if (d === 0) horarios["0"] = { aberto: false, inicio: "07:00", fim: "19:00" };
    else horarios[String(d)] = { aberto: true, inicio: "07:00", fim: "19:00" };
  }
  return horarios;
}

export function defaultSettings(): Settings {
  return {
    nome: "",
    whatsapp: "",
    endereco: "",
    horarios: defaultHorarios(),
    retorno_dias: 30,
    estoque_alerta_padrao: 5,
    pix_chave: "",
    pix_nome: "",
    pix_cidade: "",
  };
}

export function parseHorarios(value: unknown): Horarios | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const out: Horarios = {};
  for (let d = 0; d <= 6; d++) {
    const dia = (value as Record<string, unknown>)[String(d)];
    if (typeof dia !== "object" || dia === null) return null;
    const aberto = (dia as Record<string, unknown>).aberto;
    const inicio = (dia as Record<string, unknown>).inicio;
    const fim = (dia as Record<string, unknown>).fim;
    if (typeof aberto !== "boolean" || typeof inicio !== "string" || typeof fim !== "string") return null;
    if (!isValidTimeBR(inicio) || !isValidTimeBR(fim)) return null;
    if (inicio >= fim) return null;
    out[String(d)] = { aberto, inicio, fim };
  }
  return out;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
}

async function nomeDoTenant(tenant: string): Promise<string> {
  const row = await get<{ nome: string }>(
    "SELECT nome FROM tenants WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return (row?.nome ?? "").trim();
}

export async function getSettings(tenant: string): Promise<Settings> {
  const fallbackNome = await nomeDoTenant(tenant);
  const row = await get<{
    nome: string; whatsapp: string; endereco: string;
    horarios: string; retorno_dias: number; estoque_alerta_padrao: number;
    pix_chave: string; pix_nome: string; pix_cidade: string;
  }>(
    `SELECT nome, whatsapp, endereco, horarios, retorno_dias, estoque_alerta_padrao,
            pix_chave, pix_nome, pix_cidade
     FROM configuracoes WHERE tenant_id = ?`,
    [tenant],
  );
  // Sem `.catch`: sem a migração 002 (colunas pix_*), falhar alto é melhor
  // que devolver os padrões e sumir com WhatsApp e horários de toda revenda.
  const base = defaultSettings();
  if (!row) return { ...base, nome: fallbackNome };
  const parsed = parseHorarios(safeJson(row.horarios));
  const nomeCfg = (row.nome ?? "").trim();
  return {
    nome: nomeCfg || fallbackNome,
    whatsapp: row.whatsapp ?? "",
    endereco: row.endereco ?? "",
    horarios: parsed ?? base.horarios,
    retorno_dias: Number.isFinite(row.retorno_dias) && row.retorno_dias > 0 ? row.retorno_dias : base.retorno_dias,
    estoque_alerta_padrao: Number.isFinite(row.estoque_alerta_padrao) ? row.estoque_alerta_padrao : base.estoque_alerta_padrao,
    pix_chave: row.pix_chave ?? "",
    pix_nome: row.pix_nome ?? "",
    pix_cidade: row.pix_cidade ?? "",
  };
}

export async function saveSettings(tenant: string, settings: Settings): Promise<void> {
  await run(
    `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, horarios, retorno_dias, estoque_alerta_padrao,
       pix_chave, pix_nome, pix_cidade, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       nome = excluded.nome, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
       horarios = excluded.horarios, retorno_dias = excluded.retorno_dias,
       estoque_alerta_padrao = excluded.estoque_alerta_padrao,
       pix_chave = excluded.pix_chave, pix_nome = excluded.pix_nome, pix_cidade = excluded.pix_cidade,
       updated_at = datetime('now')`,
    [tenant, settings.nome, settings.whatsapp, settings.endereco,
     JSON.stringify(settings.horarios), settings.retorno_dias, settings.estoque_alerta_padrao,
     settings.pix_chave, settings.pix_nome, settings.pix_cidade],
  );
}

export function weekdayOf(dateISO: string): number {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(y, m - 1, d, 12).getDay();
}

export function horarioDoDia(settings: Settings, dateISO: string): DiaHorario | null {
  const dia = settings.horarios[String(weekdayOf(dateISO))];
  if (!dia || !dia.aberto) return null;
  return dia;
}

const NOME_PILOTO = "Gás e Água Piloto";

/**
 * Nome da revenda nas mensagens e no painel: o das configurações (ou o do
 * cadastro, que `getSettings` já usa). FACIN_SHOP_NAME do Worker e o nome do
 * piloto só valem para o tenant piloto (`default`): numa revenda cadastrada,
 * o cliente veria o nome de outra.
 */
export function nomeDaLoja(settings: Settings, tenant: string, env: Record<string, unknown> | undefined): string {
  if (settings.nome.trim()) return settings.nome.trim();
  if (tenant !== "default") return "Sua revenda";
  const fromEnv = env?.FACIN_SHOP_NAME;
  return typeof fromEnv === "string" && fromEnv.trim() ? fromEnv.trim() : NOME_PILOTO;
}

/** WhatsApp da revenda: o das configurações; FACIN_WHATSAPP só no piloto. */
export function whatsappDaLoja(settings: Settings, tenant: string, env: Record<string, unknown> | undefined): string {
  if (settings.whatsapp.trim()) return settings.whatsapp.trim();
  if (tenant !== "default") return "";
  const fromEnv = env?.FACIN_WHATSAPP;
  return typeof fromEnv === "string" ? fromEnv.trim() : "";
}

/**
 * Pix da revenda: o das configurações. As variáveis FACIN_PIX_* do Worker
 * só valem para o tenant piloto (`default`), nunca para uma revenda
 * cadastrada: o cliente dela pagaria o gás no Pix de outra pessoa.
 */
export function pixDaLoja(
  settings: Settings, tenant: string, env: Record<string, unknown> | undefined, nomeLoja: string,
): { chave: string; nome: string; cidade: string } | null {
  if (settings.pix_chave.trim()) {
    return {
      chave: settings.pix_chave.trim(),
      nome: settings.pix_nome.trim() || nomeLoja,
      cidade: settings.pix_cidade.trim() || "BRASIL",
    };
  }
  if (tenant === "default" && typeof env?.FACIN_PIX_CHAVE === "string" && env.FACIN_PIX_CHAVE.trim()) {
    return {
      chave: env.FACIN_PIX_CHAVE.trim(),
      nome: (typeof env.FACIN_PIX_NOME === "string" && env.FACIN_PIX_NOME.trim()) || nomeLoja,
      cidade: (typeof env.FACIN_PIX_CIDADE === "string" && env.FACIN_PIX_CIDADE.trim()) || "BRASIL",
    };
  }
  return null;
}

export { chavePixValida } from "../core/pix.ts";
