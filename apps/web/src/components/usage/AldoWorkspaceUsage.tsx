import { ExternalLinkIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AldoBillingSection, useAldoCheckoutReturn } from "../../aldo/AldoBilling";
import { isAldoCloud } from "../../aldo/api";
import { setAldoSpendLimit } from "../../aldo/accountApi";

import type { AldoWorkspaceUsage, AldoWorkspaceUsageState } from "../../state/aldoWorkspaceUsage";
import { SettingsRow } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { AldoCreditAllowanceMeter } from "../../aldo/AldoCreditAllowance";
import { formatAllowanceCredits } from "../../aldo/creditAllowance";
import {
  aldoPlanEnded,
  aldoUsageAlertCopy,
  aldoUsageFacts,
  aldoUsageFootnote,
  aldoUsageMeter,
  aldoUsageUnmeteredCopy,
  formatCents,
  formatCredits,
} from "./aldoWorkspaceUsageView";

/** The Aldo account page, where capacity and hardware are actually managed. */
const MANAGE_CAPACITY_HREF = "/_devpc/account/billing";

/**
 * Compute credits for the Aldo workspace this UI runs in, beside the token
 * spend it already reports. Renders nothing outside a managed build.
 */
export function AldoWorkspaceUsageSection({
  state,
  onChanged,
  title = "Aldo workspace",
  hideHeaderLimit = false,
}: {
  readonly state: AldoWorkspaceUsageState;
  readonly onChanged?: () => void;
  /** Aldo's Settings → Account names it for what it shows there. */
  readonly title?: string;
  /** Account & billing renders Monthly extra usage cap as its own dedicated SettingsRow. */
  readonly hideHeaderLimit?: boolean;
}) {
  useAldoCheckoutReturn(onChanged);
  if (state.status === "unavailable") return null;
  const usage = state.status === "ready" ? state.usage : state.usage;

  return (
    <>
      <section className="flex flex-col gap-3" aria-labelledby="aldo-workspace-usage-heading">
        <div className="flex items-center justify-between gap-3">
          <h3 id="aldo-workspace-usage-heading" className="text-sm font-medium text-foreground">
            {title}
          </h3>
          {isAldoCloud ? (
            hideHeaderLimit ? null : usage?.bill &&
              !aldoPlanEnded(usage) &&
              usage.seat &&
              !usage.sharedAllowance ? (
              // A seat's limit is its organization's to set (the Plan section says whom to ask).
              <span className="text-xs text-muted-foreground tabular-nums">
                Extra usage cap: {formatCents(usage.bill.spendLimitCents)}
              </span>
            ) : usage?.bill && !aldoPlanEnded(usage) && usage.sharedAllowance ? (
              <span className="text-xs text-muted-foreground tabular-nums">
                Saved extra usage limit {formatCents(usage.bill.spendLimitCents)}
              </span>
            ) : usage?.bill && !aldoPlanEnded(usage) ? (
              <SpendLimitControl
                spendLimitCents={usage.bill.spendLimitCents}
                onChanged={onChanged}
              />
            ) : null
          ) : (
            <Button
              render={<a href={MANAGE_CAPACITY_HREF} target="_blank" rel="noreferrer" />}
              size="xs"
              variant="outline"
            >
              Manage capacity
              <ExternalLinkIcon aria-hidden />
            </Button>
          )}
        </div>
        {usage ? (
          <AldoWorkspaceUsageBody usage={usage} stale={state.status !== "ready"} />
        ) : state.status === "error" ? (
          <p className="text-xs text-muted-foreground">
            Aldo usage could not be loaded. Refresh to try again.
          </p>
        ) : (
          <AldoWorkspaceUsageSkeleton />
        )}
      </section>
      {isAldoCloud && usage ? (
        <AldoBillingSection usage={usage} status={state.status} onChanged={onChanged} />
      ) : null}
    </>
  );
}

/** Promoted SettingsRow for Monthly extra usage cap inside Settings → Account & billing. */
export function AldoExtraUsageCapRow(props: {
  readonly usage: AldoWorkspaceUsage;
  readonly onChanged?: () => void;
}) {
  const { usage } = props;
  if (!usage.bill || aldoPlanEnded(usage)) return null;
  if (usage.sharedAllowance) {
    return (
      <SettingsRow
        id="aldo-extra-usage-cap"
        title="Saved extra usage limit"
        description="Your previous limit is kept for billing history. Additional service usage requires an offer you explicitly accept."
        control={
          <span className="text-sm text-foreground tabular-nums">
            {formatCents(usage.bill.spendLimitCents)}/mo
          </span>
        }
      />
    );
  }
  return (
    <SettingsRow
      id="aldo-extra-usage-cap"
      title="Monthly extra usage cap"
      description={
        usage.seat
          ? `Set by ${usage.seat.org}. Past your plan’s credits, extra Aldo credits stop here.`
          : "Maximum extra Aldo credits billed past your included plan each month. Set to $0 to stop at your plan’s credits."
      }
      inline={!usage.seat}
      control={
        usage.seat ? (
          <span className="text-sm font-medium text-foreground tabular-nums">
            {formatCents(usage.bill.spendLimitCents)}/mo
          </span>
        ) : (
          <SpendLimitControl
            spendLimitCents={usage.bill.spendLimitCents}
            onChanged={props.onChanged}
            prominent
          />
        )
      }
    />
  );
}

function AldoWorkspaceUsageBody({
  usage,
  stale,
}: {
  readonly usage: AldoWorkspaceUsage;
  readonly stale: boolean;
}) {
  // An ended plan's credits can't be used: no warnings or meter, just what it used.
  const ended = aldoPlanEnded(usage);
  const alert = ended ? null : aldoUsageAlertCopy(usage.alert, usage);
  const facts = aldoUsageFacts(usage);
  const footnote = aldoUsageFootnote(usage);
  const meter = usage.credits && !ended ? aldoUsageMeter(usage.credits) : null;

  return (
    <div className={stale ? "flex flex-col gap-3 opacity-64" : "flex flex-col gap-3"}>
      {alert ? (
        <p className="border border-border px-3 py-2 text-xs text-foreground" role="status">
          {alert}
        </p>
      ) : null}
      {usage.sharedAllowance && !ended ? (
        <SharedServiceAllowance allowance={usage.sharedAllowance} />
      ) : null}
      {usage.planAllowance && !ended ? (
        <AldoCreditAllowanceMeter label="Plan credits" allowance={usage.planAllowance} />
      ) : usage.credits && meter ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-2xl font-semibold text-foreground tabular-nums">
              {formatCredits(usage.credits.remaining)}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                {usage.sharedAllowance ? "unused credits" : "credits left"}
              </span>
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{meter.valueText}</span>
          </div>
          <div
            className="h-1 overflow-hidden rounded-full bg-border"
            role="meter"
            aria-label={meter.label}
            aria-valuemin={0}
            aria-valuemax={Math.round(meter.max) || 1}
            aria-valuenow={Math.round(meter.value)}
            aria-valuetext={meter.valueText}
          >
            <div
              className="h-full rounded-full bg-foreground/55"
              style={{ width: `${(meter.fraction * 100).toFixed(1)}%` }}
            />
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{aldoUsageUnmeteredCopy(usage)}</p>
      )}
      {facts.length > 0 ? (
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-1 md:grid-cols-3 2xl:grid-cols-6">
          {facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">{fact.label}</span>
              <span className="text-base font-medium text-foreground tabular-nums">
                {fact.value}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {footnote ? <span className="text-xs text-muted-foreground">{footnote}</span> : null}
    </div>
  );
}

function SharedServiceAllowance({
  allowance,
}: {
  readonly allowance: NonNullable<AldoWorkspaceUsage["sharedAllowance"]>;
}) {
  return (
    <div className="flex flex-col gap-2 border border-border p-3">
      <AldoCreditAllowanceMeter label="Shared service allowance" allowance={allowance} />
      <p className="text-xs text-muted-foreground">
        Windows {formatAllowanceCredits(allowance.windowsCredits)} credits · GPU{" "}
        {formatAllowanceCredits(allowance.gpuCredits)} credits of the same allowance
      </p>
      <p className="text-xs text-muted-foreground">
        Models and computers share these credits. Held credits are reserved for work in progress;
        the final debit replaces the hold. This allowance can run out before other credit limits.
      </p>
    </div>
  );
}

/**
 * Aldo cloud: how much extra usage (billed past the plan's credits) the user
 * allows each month. Agents stop once credits and the limit are used up.
 */
function SpendLimitControl(props: {
  readonly spendLimitCents: number;
  readonly onChanged: (() => void) | undefined;
  readonly prominent?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (editing === null) return;
    // A blank field isn't $0: that would turn extra usage off.
    const dollars = editing.trim() === "" ? Number.NaN : Number(editing);
    if (!Number.isFinite(dollars) || dollars < 0) {
      setError("Enter an amount in dollars, like 20.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setAldoSpendLimit(Math.round(dollars * 100));
      setEditing(null);
      props.onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  if (editing === null) {
    return (
      <Button
        size={props.prominent ? "sm" : "xs"}
        variant="outline"
        className="tabular-nums"
        onClick={() => setEditing(String(props.spendLimitCents / 100))}
      >
        {props.prominent
          ? `${formatCents(props.spendLimitCents)}/mo · Edit`
          : `Extra usage cap: ${formatCents(props.spendLimitCents)}`}
      </Button>
    );
  }
  return (
    <form onSubmit={save} className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted-foreground">$</span>
      <Input
        autoFocus
        aria-label="Monthly extra usage cap in dollars"
        inputMode="decimal"
        className="h-8 w-20 text-xs tabular-nums"
        value={editing}
        onChange={(e) => setEditing(e.currentTarget.value)}
      />
      <Button type="submit" size="sm" disabled={busy}>
        Save
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
        Cancel
      </Button>
      {error ? <span className="w-full text-xs text-destructive-foreground">{error}</span> : null}
    </form>
  );
}

function AldoWorkspaceUsageSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true">
      <div className="h-8 w-40 animate-pulse rounded bg-muted" />
      <div className="h-1 w-full animate-pulse rounded-full bg-muted" />
      <div className="h-10 w-full animate-pulse rounded bg-muted" />
    </div>
  );
}
