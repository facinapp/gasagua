export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div class="error-box" role="alert">
      <p class="error-title">Não deu para carregar</p>
      <p class="error-text">{message}</p>
      <button type="button" class="btn-primary" onClick={onRetry}>Tentar de novo</button>
    </div>
  );
}
