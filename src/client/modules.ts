/** Módulos do gás e água. Cada um tem nome próprio no menu. */
export const MODULOS = [
  ["hoje", "Hoje"],
  ["pedidos", "Pedidos"],
  ["produtos", "Produtos"],
  ["clientes", "Clientes"],
  ["bairros", "Bairros"],
  ["caixa", "Caixa"],
  ["rota", "Rota"],
  ["whatsapp", "WhatsApp"],
  ["retorno", "Retorno"],
  ["recados", "Recados"],
  ["ajustes", "Ajustes"],
] as const;

export type Modulo = (typeof MODULOS)[number][0];
