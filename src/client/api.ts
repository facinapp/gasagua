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

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const tenant = getTenant();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (tenant) headers["x-facin-tenant"] = tenant;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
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
}

export interface PedidoItem {
  id: number;
  produto_id: number;
  quantidade: number;
  preco_unitario: number;
  produto_name?: string;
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
