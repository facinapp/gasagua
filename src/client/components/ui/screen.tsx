import type { ComponentChildren } from "preact";

export function Screen({
  title,
  lede,
  onBack,
  children,
}: {
  title: string;
  lede?: string;
  onBack?: () => void;
  children: ComponentChildren;
}) {
  return (
    <section>
      {onBack ? (
        <button type="button" class="btn-text" onClick={onBack}>Voltar</button>
      ) : null}
      <h1 class="screen-title">{title}</h1>
      {lede ? <p class="lede">{lede}</p> : null}
      <div class="stack" style={{ marginTop: 16 }}>{children}</div>
    </section>
  );
}
