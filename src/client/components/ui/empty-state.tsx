export function EmptyState({
  mark,
  title,
  text,
  actionLabel,
  onAction,
}: {
  mark: string;
  title: string;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div class="empty">
      <div class="empty-mark" aria-hidden="true">{mark}</div>
      <h2 class="empty-title">{title}</h2>
      <p class="empty-text">{text}</p>
      {actionLabel && onAction ? (
        <button type="button" class="btn-primary" onClick={onAction}>{actionLabel}</button>
      ) : null}
    </div>
  );
}
