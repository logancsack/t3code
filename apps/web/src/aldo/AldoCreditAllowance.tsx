import { creditAllowanceCopy, type AldoCreditAllowance } from "./creditAllowance";

/** Uses the gateway's credit balances, including work reserved before its final debit. */
export function AldoCreditAllowanceMeter({
  label,
  allowance,
}: {
  readonly label: string;
  readonly allowance: AldoCreditAllowance;
}) {
  const committed = allowance.usedCredits + allowance.heldCredits;
  const fraction = allowance.totalCredits > 0 ? Math.min(1, committed / allowance.totalCredits) : 1;
  const copy = creditAllowanceCopy(allowance);
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-sm font-medium text-foreground">{label}</h4>
      <p className="text-xs text-foreground tabular-nums">{copy}</p>
      <div
        role="meter"
        aria-label={`${label} used and held`}
        aria-valuemin={0}
        aria-valuemax={Math.round(allowance.totalCredits) || 1}
        aria-valuenow={Math.round(Math.min(allowance.totalCredits, committed))}
        aria-valuetext={copy}
        className="h-1 overflow-hidden rounded-full bg-border"
      >
        <div
          className="h-full rounded-full bg-foreground/55"
          style={{ width: `${fraction * 100}%` }}
        />
      </div>
    </div>
  );
}
