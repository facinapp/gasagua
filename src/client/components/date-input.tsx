/** Campo de data DD/MM/AAAA — máscara local, sem type="date". */
import { formatDateBR, formatISODateBR, parseDateBR } from "../../shared/format";

export function DateInput({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string; // AAAA-MM-DD ou parcial mascarado
  onChange: (iso: string) => void;
}) {
  const shown = /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatISODateBR(value) : value;

  return (
    <div>
      <label class="label" for={id}>{label}</label>
      <input
        id={id}
        class="field font-mono"
        inputMode="numeric"
        placeholder="DD/MM/AAAA"
        value={shown}
        onInput={(e) => {
          const masked = formatDateBR((e.target as HTMLInputElement).value);
          const iso = parseDateBR(masked);
          onChange(iso ?? masked);
        }}
      />
    </div>
  );
}
