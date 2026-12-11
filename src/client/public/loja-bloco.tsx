import type { Loja } from "../api";
import { DIAS_LONGOS, linkTelefone } from "../lib/labels";

/** Dados reais da empresa. Seção sem dado não entra na página. */
export function LojaBloco({ loja }: { loja: Loja | null }) {
  const horarios = loja?.horarios;
  const dias = horarios
    ? DIAS_LONGOS.map((dia, i) => {
      const h = horarios[String(i)];
      if (!h) return null;
      return { dia, texto: h.aberto ? `${h.inicio} às ${h.fim}` : "Fechado" };
    }).filter((item): item is { dia: string; texto: string } => item !== null)
    : [];

  const mostrarMarca = !!loja && loja.marca !== false;
  return (
    <header class="loja-bloco">
      {mostrarMarca ? <p class="brand-mark">facin</p> : null}
      {mostrarMarca ? <p class="eyebrow">Gás e água</p> : null}
      {loja?.nome ? <h1 class="screen-title">{loja.nome}</h1> : null}
      {loja?.endereco ? <p class="loja-linha">{loja.endereco}</p> : null}
      {loja?.whatsapp ? (
        <p class="loja-linha">
          <a href={linkTelefone(loja.whatsapp)}>{loja.whatsapp}</a>
        </p>
      ) : null}
      {dias.length > 0 ? (
        <ul class="horarios">
          {dias.map((item) => (
            <li key={item.dia}>
              <span>{item.dia}</span>
              <span class="font-mono">{item.texto}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </header>
  );
}
