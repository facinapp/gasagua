/** Cliente HTTP mínimo do facin-gasagua (fetch + JSON). */

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null, tenant?: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (tenant) localStorage.setItem(TENANT_KEY, tenant);
  } catch { /* sem storage */ }
}

export function getTenant(): string | null {
  try {
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

export function tenantQuery(): string {
  const tenant = getTenant();
  return tenant ? `?tenant=${encodeURIComponent(tenant)}` : "";
}

/** Mensagem para a tela. Nunca deixa inglês cru aparecer. */
export function mensagemDeErro(err: unknown, fallback = "Não foi possível concluir. Tente de novo."): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const texto = raw.trim();
  if (!texto) return fallback;
  const conhecidos: Record<string, string> = {
    "Failed to fetch": "Sem conexão. Tente de novo.",
    "Load failed": "Sem conexão. Tente de novo.",
    "NetworkError when attempting to fetch resource.": "Sem conexão. Tente de novo.",
    "Unexpected end of JSON input": "Resposta inválida. Tente de novo.",
    "Unexpected token": "Resposta inválida. Tente de novo.",
  };
  if (conhecidos[texto]) return conhecidos[texto];
  if (/^(TypeError|SyntaxError|NetworkError|AbortError)\b/.test(texto)) return fallback;
  if (/\b(failed|invalid|unauthorized|forbidden|not found|unexpected|internal server|network error)\b/i.test(texto)
    && !/[áàâãéêíóôõúç]/i.test(texto)) {
    return fallback;
  }
  return texto;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const tenant = getTenant();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (tenant) headers["x-facin-tenant"] = tenant;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(mensagemDeErro(err, "Sem conexão. Tente de novo."));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const server = (data as { error?: string }).error;
    if (server) throw new Error(mensagemDeErro(server));
    if (res.status === 401) throw new Error("Login necessário.");
    if (res.status === 403) throw new Error("Sem permissão para esta empresa.");
    if (res.status === 404) throw new Error("Não encontrado.");
    if (res.status === 409) throw new Error("Não foi possível salvar. Já existe um registro assim.");
    throw new Error("Não foi possível concluir. Tente de novo.");
  }
  return data as T;
}

export interface Produto {
  id: number;
  name: string;
  description: string;
  category: string;
  price: number;
  cost?: number;
  stock: number;
  low_stock_alert?: number;
  unit: string;
  active?: number;
}

export interface Bairro {
  id: number;
  nome: string;
  taxa_entrega: number;
  ativo?: number;
}

export interface Cliente {
  id: number;
  name: string;
  phone: string;
  endereco: string;
  bairro: string;
  nao_receber_whatsapp?: number;
  pedidos_entregues?: number;
  meses_distintos?: number;
  recorrente?: boolean;
}

export interface Pedido {
  id: number;
  identifier: string;
  cliente_id: number;
  tipo_entrega: string;
  endereco: string;
  bairro: string;
  taxa_entrega: number;
  status: string;
  total: number;
  forma_pagamento: string;
  observacoes?: string;
  created_at?: string;
  cliente_name?: string;
  cliente_phone?: string;
  /** Nome digitado no pedido (pode diferir da ficha do telefone). */
  nome_pedido?: string;
}

export interface PedidoItem {
  id: number;
  produto_id: number;
  quantidade: number;
  preco_unitario: number;
  produto_name?: string;
}

export interface Loja {
  tenant: string;
  nome: string;
  whatsapp: string;
  endereco: string;
  horarios: Record<string, { aberto: boolean; inicio: string; fim: string }> | null;
  marca?: boolean;
  pix?: { configurado: boolean };
}

export interface PropostaPlano {
  aviso: string;
  mensal: string;
  anual: string;
  usuarioExtra: string;
  inclui: string;
  texto: string;
}

export interface PlanoPainel {
  plano: "gratis" | "pago";
  mes: string;
  pedidosEntregues: number;
  teto: number | null;
  emCarencia: boolean;
  bloqueiaNovosPedidos: boolean;
  carenciaAteTexto: string;
  marca: boolean;
  usuarios: { usados: number; limite: number; extras: number };
  bairros: { usados: number; limite: number | null };
  recursos: { rota: boolean; caixaPeriodo: boolean; retorno: boolean };
  proposta: PropostaPlano;
}

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  retorno_dias: number;
  estoque_alerta_padrao: number;
  horarios: Record<string, { aberto: boolean; inicio: string; fim: string }>;
  /** Pix da própria revenda (CPF/CNPJ, celular +55, e-mail ou chave aleatória). */
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
}

export interface CaixaMovimento {
  id: number;
  tipo: string;
  forma_pagamento: string;
  valor: number;
  descricao: string;
}

export interface Caixa {
  saldo: number;
  total_entradas: number;
  total_saidas: number;
  pedidos_entregues: number;
  por_forma: Record<string, number>;
  movimentos?: CaixaMovimento[];
}

export interface Resumo {
  shopName?: string;
  total_pedidos?: number;
  por_status?: Record<string, number>;
  estoque_baixo?: Produto[];
  caixa?: { saldo?: number };
}

export interface FilaItem {
  id: number;
  pedido_id: number;
  identifier: string;
  cliente_name: string;
  cliente_phone: string;
  tipo: string;
  mensagem: string;
  status: string;
  whatsapp_link: string;
}
