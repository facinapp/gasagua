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
  }>("SELECT nome, whatsapp, endereco, horarios, retorno_dias, estoque_alerta_padrao FROM configuracoes WHERE tenant_id = ?", [tenant])
    .catch(() => null);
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
  };
}

export async function saveSettings(tenant: string, settings: Settings): Promise<void> {
  await run(
    `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, horarios, retorno_dias, estoque_alerta_padrao, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       nome = excluded.nome, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
       horarios = excluded.horarios, retorno_dias = excluded.retorno_dias,
       estoque_alerta_padrao = excluded.estoque_alerta_padrao, updated_at = datetime('now')`,
    [tenant, settings.nome, settings.whatsapp, settings.endereco,
     JSON.stringify(settings.horarios), settings.retorno_dias, settings.estoque_alerta_padrao],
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
