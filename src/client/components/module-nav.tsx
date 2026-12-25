import { MODULOS, type Modulo } from "../modules";

export function ModuleNav({
  atual,
  onIr,
  modulos = MODULOS,
}: {
  atual: Modulo;
  onIr: (modulo: Modulo) => void;
  modulos?: ReadonlyArray<readonly [Modulo, string]>;
}) {
  return (
    <nav class="nav-bottom" aria-label="Módulos">
      {modulos.map(([id, label]) => (
        <button
          key={id}
          type="button"
          class={atual === id ? "active" : ""}
          aria-current={atual === id ? "page" : undefined}
          onClick={() => onIr(id)}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
