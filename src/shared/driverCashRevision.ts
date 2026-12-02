export const staleDriverReceipt = 'Încasarea s-a modificat. Reîncarcă pagina.';

export function isStaleDriverReceipt(error: unknown) {
  return error instanceof Error && error.message.endsWith(staleDriverReceipt);
}

export const reviewDriverReceipt = 'Încasarea s-a modificat între timp. Verifică suma actuală înainte de a confirma din nou.';
