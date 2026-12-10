import type { JSX } from "preact";

export function Field({
  id,
  label,
  ...rest
}: { id: string; label: string } & JSX.IntrinsicElements["input"]) {
  return (
    <div class="field-block">
      <label class="label" for={id}>{label}</label>
      <input id={id} class="field" {...rest} />
    </div>
  );
}

export function TextArea({
  id,
  label,
  ...rest
}: { id: string; label: string } & JSX.IntrinsicElements["textarea"]) {
  return (
    <div class="field-block">
      <label class="label" for={id}>{label}</label>
      <textarea id={id} class="field area" {...rest} />
    </div>
  );
}
