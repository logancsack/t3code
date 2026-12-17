/** A server-calculated allowance balance; the client never converts provider costs. */
export interface AldoCreditAllowance {
  readonly totalCredits: number;
  readonly usedCredits: number;
  readonly heldCredits: number;
  readonly remainingCredits: number;
}

export function isAldoCreditAllowance(value: unknown): value is AldoCreditAllowance {
  if (!value || typeof value !== "object") return false;
  const balance = value as Record<string, unknown>;
  return [
    balance.totalCredits,
    balance.usedCredits,
    balance.heldCredits,
    balance.remainingCredits,
  ].every((amount) => typeof amount === "number" && Number.isFinite(amount) && amount >= 0);
}

const CREDITS = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** Credit copy rounds to the nearest whole credit. Use the original balance for calculations. */
export function formatAllowanceCredits(value: number): string {
  return CREDITS.format(value);
}

/** All four balances stay visible, including holds that are not final debits yet. */
export function creditAllowanceCopy(
  balance: Omit<AldoCreditAllowance, "heldCredits"> & { readonly heldCredits?: number },
): string {
  const held =
    balance.heldCredits === undefined
      ? ""
      : ` · ${formatAllowanceCredits(balance.heldCredits)} held`;
  return `${formatAllowanceCredits(balance.usedCredits)} used${held} · ${formatAllowanceCredits(balance.remainingCredits)} remaining of ${formatAllowanceCredits(balance.totalCredits)} credits`;
}
