import type { ComponentChildren } from "preact";

export function Card({
  children,
  tone = "default",
  onClick,
}: {
  children: ComponentChildren;
  tone?: "default" | "warn";
  onClick?: () => void;
}) {
  const cls = tone === "warn" ? "card card-warn" : "card";
  if (onClick) {
    return (
      <button type="button" class={`${cls} card-btn`} onClick={onClick}>
        {children}
      </button>
    );
  }
  return <div class={cls}>{children}</div>;
}
