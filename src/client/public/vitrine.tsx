/** Página pública de uma empresa — /p/<slug>. Catálogo + pedido em 3 passos. */
import { Pedir } from "./pedir";

export function Vitrine() {
  const slug = window.location.pathname.split("/p/")[1]?.split("/")[0] ?? "";
  return <Pedir slug={slug} />;
}
