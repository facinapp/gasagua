/** Página pública da empresa: nome, contato, horário e o pedido. */
import { Pedir } from "./pedir";

export function Vitrine() {
  const slug = window.location.pathname.split("/p/")[1]?.split("/")[0] ?? "";
  return <Pedir slug={slug} />;
}
