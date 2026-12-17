import { useCallback } from "react";
import { createSettingsResource, useSettingsResource } from "../aldo/settingsResource";

import { isAldoBilling, type AldoBilling } from "../aldo/billing.logic";
import { isAldoCloud } from "../aldo/api";
import { isLandingDemo } from "../landingDemo/mode";
import { isAldoCreditAllowance, type AldoCreditAllowance } from "../aldo/creditAllowance";

/**
 * Aldo compute usage for the signed-in workspace, as the gateway summarizes it.
 *
 * The gateway owns every derived number here (credit balances, hourly rate,
 * plan copy) so billing math lives in one place; this client only renders.
 * `metered` is false for complimentary workspaces and for environments without
 * billing, in which case the credit, bill, and plan facts are null.
 */
export interface AldoWorkspaceUsage {
  readonly configured: boolean;
  readonly metered: boolean;
  readonly plan: {
    readonly id: string;
    readonly name: string;
    readonly includedCredits: number;
  } | null;
  readonly period: {
    readonly status: string;
    readonly start: string;
    readonly end: string;
    readonly cancelAtPeriodEnd: boolean;
  } | null;
  readonly credits: {
    readonly used: number;
    readonly included: number;
    readonly authorized: number;
    readonly remaining: number;
    readonly includedRemaining: number;
    readonly overageRemaining: number;
    readonly projected: number | null;
    /** Past the authorized credits, agents on the user's own subscriptions keep working one at a time on these, not billed (newer gateways only). */
    readonly economyIncluded?: number;
    readonly economyRemaining?: number;
    /** Of the credits used, Aldo's models'; the most of the plan's they may use, and what's left of it (newer Aldo, where its models are offered). */
    readonly ai?: number;
    readonly aiIncluded?: number;
    readonly aiRemaining?: number;
  } | null;
  readonly bill: {
    readonly estimatedCents: number;
    readonly projectedCents: number | null;
    readonly spendLimitCents: number;
    /** What extra usage costs, in cents a credit (newer gateways only). */
    readonly extraCentsPerCredit?: number;
  } | null;
  readonly machine: {
    readonly class: "standard" | "full_power";
    readonly label: string;
    readonly creditsPerHour: number;
    readonly status: string;
    readonly lifecyclePending: boolean;
  } | null;
  readonly alert: AldoUsageAlertLevel;
  readonly updatedAt: string | null;
  readonly sharedAllowance?: AldoSharedAllowance | null;
  readonly includedModelAllowance?: AldoIncludedModelAllowance | null;
  readonly planAllowance?: AldoIncludedModelAllowance | null;
  /** Aldo cloud: the plans and what the user can do about theirs (newer Aldo only). */
  readonly billing?: AldoBilling;
  /** Aldo cloud: what the user's assistant used of this period's allowances; null without a plan (newer Aldo only). */
  readonly prime?: AldoPrimeUsage | null;
  readonly assistantAllowances?: AldoPrimeUsage | null;
  /** Aldo cloud: what the user keeps (projects, shared files, recordings), of what the plan keeps (newer Aldo only). */
  readonly storage?: { readonly usedBytes: number; readonly includedBytes: number };
  /** Aldo cloud: a stopped Windows computer's disk, kept for next time; null without one (newer Aldo only). */
  readonly windowsDisk?: AldoWindowsDisk | null;
  readonly windows?: {
    readonly disposable: true;
    readonly creditsPerHour: number;
    readonly extraHourlyUsd: number;
    readonly concurrentLimit: number;
  } | null;
  /** Aldo cloud: Windows & GPU rates and currently running computers (newer Aldo only). */
  readonly computers?: AldoComputersSummary | null;
  /** Aldo cloud: the plan is a seat on the user's organization's, whose owners and admins set its limit (newer Aldo, only for a seat). */
  readonly seat?: AldoSeat;
}

export interface AldoSharedAllowance extends AldoCreditAllowance {
  readonly resetAt: string;
  readonly status: "available" | "warning" | "exhausted";
  readonly windowsCredits: number;
  readonly gpuCredits: number;
}

export interface AldoIncludedModelAllowance extends AldoCreditAllowance {
  readonly resetAt: string;
}

export interface AldoActiveComputer {
  readonly kind: "windows" | "gpu";
  readonly status: "starting" | "running" | "stopping";
  readonly environmentId: string | null;
  readonly t3ThreadId: string | null;
}

export interface AldoComputersSummary {
  readonly windows: {
    readonly disposable: true;
    readonly creditsPerHour: number;
    readonly extraHourlyUsd: number;
    readonly concurrentLimit: number;
  } | null;
  readonly includedWindows?: {
    readonly disposable: true;
    readonly creditsPerHour: number;
    readonly concurrentLimit: number;
  };
  readonly gpu: {
    readonly configured: boolean;
    readonly creditsPerHour: number;
    readonly idleMinutes: number;
  };
  readonly active: readonly AldoActiveComputer[];
}

export interface AldoSeat {
  readonly org: string;
  /** Its owners' and admins' addresses, owners first. */
  readonly admins: readonly string[];
}

export interface AldoAllowanceUse {
  readonly used: number;
  readonly included: number;
}

export interface AldoPrimeUsage {
  readonly deepAsks: AldoAllowanceUse;
  readonly voiceMinutes: AldoAllowanceUse;
  readonly texts: AldoAllowanceUse;
  readonly quickReplies:
    | Omit<AldoCreditAllowance, "heldCredits">
    /** Older gateways' fair-use reading is accepted, but never shown as a percentage-only model allowance. */
    | { readonly usedPercent: number };
}

export interface AldoWindowsDisk {
  readonly creditsPerHour: number;
  /** When it's deleted (as Aldo says it, "Oct 25") while the plan can't pay for it; null while it can. */
  readonly deletedOn: string | null;
}

export type AldoUsageAlertLevel =
  | "none"
  | "included_warning"
  | "included_exhausted"
  | "spend_warning"
  | "spend_reached";

const ALERT_LEVELS: ReadonlySet<string> = new Set([
  "none",
  "included_warning",
  "included_exhausted",
  "spend_warning",
  "spend_reached",
]);

const ALDO_WORKSPACE_USAGE_PATH = "/_devpc/account/usage";
/** Aldo cloud's own usage API: the same summary, for the signed-in user. */
const ALDO_CLOUD_USAGE_PATH = "/api/usage";
const REQUEST_TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || isFiniteNumber(value);
}

function isAllowanceUse(value: unknown): value is AldoAllowanceUse {
  return isRecord(value) && isFiniteNumber(value.used) && isFiniteNumber(value.included);
}

function isSharedAllowance(value: unknown): value is AldoSharedAllowance {
  if (!isRecord(value) || !isAldoCreditAllowance(value)) return false;
  return (
    [value.windowsCredits, value.gpuCredits].every(
      (amount) => isFiniteNumber(amount) && amount >= 0,
    ) &&
    typeof value.resetAt === "string" &&
    Number.isFinite(Date.parse(value.resetAt)) &&
    (value.status === "available" || value.status === "warning" || value.status === "exhausted")
  );
}

function isPrimeUsage(value: unknown): value is AldoPrimeUsage {
  return (
    isRecord(value) &&
    isAllowanceUse(value.deepAsks) &&
    isAllowanceUse(value.voiceMinutes) &&
    isAllowanceUse(value.texts) &&
    isRecord(value.quickReplies) &&
    (isFiniteNumber(value.quickReplies.usedPercent) ||
      [
        value.quickReplies.totalCredits,
        value.quickReplies.usedCredits,
        value.quickReplies.remainingCredits,
      ].every((amount) => isFiniteNumber(amount) && amount >= 0))
  );
}

function isWindowsDisk(value: unknown): value is AldoWindowsDisk {
  return (
    isRecord(value) &&
    isFiniteNumber(value.creditsPerHour) &&
    (value.deletedOn === null || typeof value.deletedOn === "string")
  );
}

function isComputersSummary(value: unknown): value is AldoComputersSummary {
  if (!isRecord(value)) return false;
  if (
    value.windows !== null &&
    !(
      isRecord(value.windows) &&
      value.windows.disposable === true &&
      isFiniteNumber(value.windows.creditsPerHour) &&
      isFiniteNumber(value.windows.extraHourlyUsd) &&
      isFiniteNumber(value.windows.concurrentLimit)
    )
  ) {
    return false;
  }
  if (
    value.includedWindows !== undefined &&
    !(
      isRecord(value.includedWindows) &&
      value.includedWindows.disposable === true &&
      isFiniteNumber(value.includedWindows.creditsPerHour) &&
      isFiniteNumber(value.includedWindows.concurrentLimit)
    )
  ) {
    return false;
  }
  if (
    !(
      isRecord(value.gpu) &&
      typeof value.gpu.configured === "boolean" &&
      isFiniteNumber(value.gpu.creditsPerHour) &&
      isFiniteNumber(value.gpu.idleMinutes)
    )
  ) {
    return false;
  }
  return (
    Array.isArray(value.active) &&
    value.active.every(
      (item) =>
        isRecord(item) &&
        (item.kind === "windows" || item.kind === "gpu") &&
        (item.status === "starting" || item.status === "running" || item.status === "stopping") &&
        (item.environmentId === null || typeof item.environmentId === "string") &&
        (item.t3ThreadId === null || typeof item.t3ThreadId === "string"),
    )
  );
}

/**
 * Accept only a payload this build understands. A gateway that predates or
 * outruns the bundle answers with a different shape, and rendering half of it
 * would show wrong numbers with full confidence.
 */
export function isAldoWorkspaceUsage(value: unknown): value is AldoWorkspaceUsage {
  if (!isRecord(value)) return false;
  if (typeof value.configured !== "boolean" || typeof value.metered !== "boolean") return false;
  if (typeof value.alert !== "string" || !ALERT_LEVELS.has(value.alert)) return false;
  if (value.updatedAt !== null && typeof value.updatedAt !== "string") return false;

  const { plan, period, credits, bill, machine } = value;
  if (
    plan !== null &&
    !(
      isRecord(plan) &&
      typeof plan.id === "string" &&
      typeof plan.name === "string" &&
      isFiniteNumber(plan.includedCredits)
    )
  ) {
    return false;
  }
  if (
    period !== null &&
    !(
      isRecord(period) &&
      typeof period.status === "string" &&
      typeof period.start === "string" &&
      typeof period.end === "string" &&
      typeof period.cancelAtPeriodEnd === "boolean"
    )
  ) {
    return false;
  }
  if (
    credits !== null &&
    !(
      isRecord(credits) &&
      isFiniteNumber(credits.used) &&
      isFiniteNumber(credits.included) &&
      isFiniteNumber(credits.authorized) &&
      isFiniteNumber(credits.remaining) &&
      isFiniteNumber(credits.includedRemaining) &&
      isFiniteNumber(credits.overageRemaining) &&
      isNullableFiniteNumber(credits.projected) &&
      isOptionalFiniteNumber(credits.economyIncluded) &&
      isOptionalFiniteNumber(credits.economyRemaining) &&
      isOptionalFiniteNumber(credits.ai) &&
      isOptionalFiniteNumber(credits.aiIncluded) &&
      isOptionalFiniteNumber(credits.aiRemaining)
    )
  ) {
    return false;
  }
  if (
    bill !== null &&
    !(
      isRecord(bill) &&
      isFiniteNumber(bill.estimatedCents) &&
      isNullableFiniteNumber(bill.projectedCents) &&
      isFiniteNumber(bill.spendLimitCents) &&
      isOptionalFiniteNumber(bill.extraCentsPerCredit)
    )
  ) {
    return false;
  }
  if (
    machine !== null &&
    !(
      isRecord(machine) &&
      (machine.class === "standard" || machine.class === "full_power") &&
      typeof machine.label === "string" &&
      isFiniteNumber(machine.creditsPerHour) &&
      typeof machine.status === "string" &&
      typeof machine.lifecyclePending === "boolean"
    )
  ) {
    return false;
  }
  if (value.billing !== undefined && !isAldoBilling(value.billing)) return false;
  if (
    value.sharedAllowance !== undefined &&
    value.sharedAllowance !== null &&
    !isSharedAllowance(value.sharedAllowance)
  )
    return false;
  for (const allowance of [value.includedModelAllowance, value.planAllowance]) {
    if (
      allowance !== undefined &&
      allowance !== null &&
      !(
        isRecord(allowance) &&
        isAldoCreditAllowance(allowance) &&
        typeof allowance.resetAt === "string" &&
        Number.isFinite(Date.parse(allowance.resetAt))
      )
    )
      return false;
  }
  if (value.prime !== undefined && value.prime !== null && !isPrimeUsage(value.prime)) return false;
  if (
    value.assistantAllowances !== undefined &&
    value.assistantAllowances !== null &&
    !isPrimeUsage(value.assistantAllowances)
  )
    return false;
  if (
    value.storage !== undefined &&
    !(
      isRecord(value.storage) &&
      isFiniteNumber(value.storage.usedBytes) &&
      isFiniteNumber(value.storage.includedBytes)
    )
  ) {
    return false;
  }
  if (
    value.windowsDisk !== undefined &&
    value.windowsDisk !== null &&
    !isWindowsDisk(value.windowsDisk)
  ) {
    return false;
  }
  if (
    value.windows !== undefined &&
    value.windows !== null &&
    !(
      isRecord(value.windows) &&
      value.windows.disposable === true &&
      isFiniteNumber(value.windows.creditsPerHour) &&
      isFiniteNumber(value.windows.extraHourlyUsd) &&
      isFiniteNumber(value.windows.concurrentLimit)
    )
  )
    return false;
  if (
    value.computers !== undefined &&
    value.computers !== null &&
    !isComputersSummary(value.computers)
  ) {
    return false;
  }
  if (
    value.seat !== undefined &&
    !(
      isRecord(value.seat) &&
      typeof value.seat.org === "string" &&
      Array.isArray(value.seat.admins) &&
      value.seat.admins.every((admin) => typeof admin === "string")
    )
  ) {
    return false;
  }
  // A metered summary always carries its plan, period, credits, and bill.
  if (value.metered && (plan === null || period === null || credits === null || bill === null)) {
    return false;
  }
  return true;
}

export type AldoWorkspaceUsageState =
  /** Not a managed Aldo build, or the landing demo: nothing to show. */
  | { readonly status: "unavailable" }
  | { readonly status: "loading"; readonly usage: AldoWorkspaceUsage | null }
  | { readonly status: "ready"; readonly usage: AldoWorkspaceUsage }
  | { readonly status: "error"; readonly usage: AldoWorkspaceUsage | null };

function aldoWorkspaceUsageAvailable(): boolean {
  return isAldoCloud && !isLandingDemo();
}

/**
 * Loads the gateway's usage summary once on mount and again on `refresh()`.
 *
 * Errors keep the last good summary so a blip during refresh does not blank
 * the card; the page's refresh control is the way back.
 */
const usageResource = createSettingsResource(async () => {
  const response = await fetch(isAldoCloud ? ALDO_CLOUD_USAGE_PATH : ALDO_WORKSPACE_USAGE_PATH, {
    credentials: "same-origin",
    cache: "no-store",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !isAldoWorkspaceUsage(payload)) throw new Error("Couldn't read usage.");
  return payload;
});

export function useAldoWorkspaceUsage(): {
  readonly state: AldoWorkspaceUsageState;
  readonly refresh: () => void;
} {
  const available = aldoWorkspaceUsageAvailable();
  const cached = useSettingsResource(usageResource, available);
  const state: AldoWorkspaceUsageState = !available
    ? { status: "unavailable" }
    : cached.error
      ? { status: "error", usage: cached.data ?? null }
      : cached.data === undefined || cached.loading
        ? { status: "loading", usage: cached.data ?? null }
        : { status: "ready", usage: cached.data };
  const refresh = useCallback(() => {
    if (available) void usageResource.refresh().catch(() => undefined);
  }, [available]);
  return { state, refresh };
}
