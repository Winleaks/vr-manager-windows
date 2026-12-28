export type Issuer = 'goodness' | 'vatra';
export interface TransferRequest {
  operationId: string;
  from: Issuer;
  amountPence: number;
  balances: Record<Issuer, number>;
}

export function validateTransfer(input: TransferRequest) {
  if (!input || typeof input.operationId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.operationId)
    || (input.from !== 'goodness' && input.from !== 'vatra')
    || !Number.isSafeInteger(input.amountPence) || input.amountPence <= 0
    || !Number.isSafeInteger(input.balances?.goodness) || !Number.isSafeInteger(input.balances?.vatra))
    throw Error('Datele transferului sunt invalide.');
  return input.from === 'goodness' ? 'vatra' : 'goodness';
}

export function creditPence(value: number) {
  const amount = Math.round(value * 100);
  if (!Number.isSafeInteger(amount) || amount < 0 || Math.abs(value * 100 - amount) > 0.00001)
    throw Error('Soldul creditului nu poate fi verificat.');
  return amount;
}

// Both ledgers consume the oldest available entries first. Validate the whole
// preview before changing any source, including the receiving balance.
export function allocateTransfer<T extends { issuer: Issuer; original: number; available: number }>(
  input: TransferRequest, rows: T[],
) {
  const to = validateTransfer(input);
  const totals = { goodness: 0, vatra: 0 };
  let remaining = input.amountPence;
  const parts: Array<{row: T; used: number; left: number}> = [];
  for (const row of rows) {
    const amount = creditPence(row.available);
    if (amount > creditPence(row.original)) throw Error('Soldul depășește creditul inițial.');
    totals[row.issuer] += amount;
    if (row.issuer !== input.from || !amount || !remaining) continue;
    const used = Math.min(remaining, amount);
    parts.push({ row, used, left: amount - used });
    remaining -= used;
  }
  if (totals.goodness !== input.balances.goodness || totals.vatra !== input.balances.vatra)
    throw Error('Soldurile s-au schimbat. Redeschide fișa clientului.');
  if (remaining || !Number.isSafeInteger(totals[to] + input.amountPence))
    throw Error('Suma depășește creditul disponibil.');
  return { to, parts };
}
