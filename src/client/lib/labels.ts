import { digitsOnly } from "../../shared/format";

export const STATUS_LABEL: Record<string, string> = {
  recebido: "Recebido",
  em_preparo: "Em preparo",
  em_rota: "Em rota",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

export const NEXT_STATUS: Record<string, string> = {
  recebido: "em_preparo",
  em_preparo: "em_rota",
  em_rota: "entregue",
};

export const FORMA_LABEL: Record<string, string> = {
  pix_entrega: "Pix na entrega",
  dinheiro: "Dinheiro",
  cartao_entrega: "Cartão na entrega",
  sem_pagamento: "Sem pagamento",
};

export const DIAS_CURTOS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const DIAS_LONGOS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] || "Em andamento";
}

export function formaLabel(forma: string): string {
  return FORMA_LABEL[forma] || forma;
}

export function categoriaLabel(category: string): string {
  if (category === "gas") return "Gás";
  if (category === "agua") return "Água";
  if (category === "gelo") return "Gelo";
  return category;
}

export function statusClass(status: string): string {
  if (status === "entregue") return "pill pill-ok";
  if (status === "cancelado") return "pill pill-err";
  if (status === "em_rota") return "pill pill-warn";
  return "pill";
}

export function dataPorExtenso(date = new Date()): string {
  const dias = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  const meses = [
    "janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
  ];
  return `${dias[date.getDay()]}, ${date.getDate()} de ${meses[date.getMonth()]}`;
}

export function diaHojeSP(agora = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

export function inicioDoMes(dia: string): string {
  return `${dia.slice(0, 7)}-01`;
}

export function linkTelefone(phone: string): string {
  const d = digitsOnly(phone);
  if (d.length === 10 || d.length === 11) return `https://wa.me/55${d}`;
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) return `https://wa.me/${d}`;
  return d ? `tel:${d}` : "";
}
