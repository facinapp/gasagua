import { render } from "preact";
import { App } from "./app";
import { Landing } from "./public/landing";
import { Pedir } from "./public/pedir";
import { Vitrine } from "./public/vitrine";
import "./styles.css";
import { voltarDoThelinkpays } from "./components/assinar-thelinkpays";

void voltarDoThelinkpays();

// Superfícies:
//   /          landing
//   /pedir     pedido público em 3 passos (tenant default / ?tenant=)
//   /p/<slug>  página pública de uma empresa + pedido
//   /painel*   painel do dono
const path = window.location.pathname;
if (path.startsWith("/pedir")) {
  render(<Pedir />, document.getElementById("app")!);
} else if (path.startsWith("/p/")) {
  render(<Vitrine />, document.getElementById("app")!);
} else if (path === "/" || path === "") {
  render(<Landing />, document.getElementById("app")!);
} else {
  render(<App />, document.getElementById("app")!);
}
