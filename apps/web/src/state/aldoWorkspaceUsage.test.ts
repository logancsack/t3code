import { describe, expect, it } from "vite-plus/test";

import { isAldoWorkspaceUsage } from "./aldoWorkspaceUsage";

const metered = {
  configured: true,
  metered: true,
  plan: { id: "starter", name: "Starter", includedCredits: 60 },
  period: {
    status: "active",
    start: "2026-08-15T00:00:00.000Z",
    end: "2026-09-15T00:00:00.000Z",
    cancelAtPeriodEnd: false,
  },
  credits: {
    used: 12,
    included: 60,
    authorized: 60,
    remaining: 48,
    includedRemaining: 48,
    overageRemaining: 0,
    projected: 30,
  },
  bill: { estimatedCents: 2_900, projectedCents: 2_900, spendLimitCents: 2_900 },
  machine: {
    class: "standard",
    label: "Standard",
    creditsPerHour: 1,
    status: "running",
    lifecyclePending: false,
  },
  alert: "none",
  updatedAt: "2026-09-03T10:00:00.000Z",
};

describe("isAldoWorkspaceUsage", () => {
  it("accepts an optional credit allowance and rejects invalid balances", () => {
    const sharedAllowance = {
      totalCredits: 21,
      usedCredits: 15,
      heldCredits: 2,
      remainingCredits: 4,
      resetAt: "2026-10-01T00:00:00.000Z",
      status: "warning",
      windowsCredits: 1,
      gpuCredits: 3,
    };
    expect(isAldoWorkspaceUsage({ ...metered, sharedAllowance })).toBe(true);
    expect(isAldoWorkspaceUsage({ ...metered, sharedAllowance: null })).toBe(true);
    const includedModelAllowance = {
      totalCredits: 100,
      usedCredits: 20,
      heldCredits: 5,
      remainingCredits: 75,
      resetAt: sharedAllowance.resetAt,
    };
    expect(isAldoWorkspaceUsage({ ...metered, includedModelAllowance })).toBe(true);
    expect(isAldoWorkspaceUsage({ ...metered, planAllowance: includedModelAllowance })).toBe(true);
    expect(
      isAldoWorkspaceUsage({
        ...metered,
        includedModelAllowance: { ...includedModelAllowance, heldCredits: -1 },
      }),
    ).toBe(false);
    for (const invalid of [
      { ...sharedAllowance, usedCredits: Number.NaN },
      { ...sharedAllowance, heldCredits: -1 },
      { ...sharedAllowance, remainingCredits: -1 },
      { ...sharedAllowance, remainingCredits: undefined },
      { ...sharedAllowance, totalCredits: "21" },
      { ...sharedAllowance, resetAt: "tomorrow" },
      { ...sharedAllowance, status: "unknown" },
      { ...sharedAllowance, gpuCredits: undefined },
    ]) {
      expect(isAldoWorkspaceUsage({ ...metered, sharedAllowance: invalid })).toBe(false);
    }
  });

  it("accepts the credits-only Usage response while legacy payment fields are absent", () => {
    expect(
      isAldoWorkspaceUsage({
        ...metered,
        assistantAllowances: {
          deepAsks: { used: 4, included: 100 },
          voiceMinutes: { used: 2, included: 40 },
          texts: { used: 3, included: 100 },
          quickReplies: { totalCredits: 150, usedCredits: 4.9876, remainingCredits: 145.0124 },
        },
        windows: null,
        computers: {
          windows: null,
          includedWindows: { disposable: true, creditsPerHour: 38.4, concurrentLimit: 5 },
          gpu: { configured: true, creditsPerHour: 310, idleMinutes: 10 },
          active: [],
        },
      }),
    ).toBe(true);
  });
  it("accepts metered and unmetered gateway summaries", () => {
    expect(isAldoWorkspaceUsage(metered)).toBe(true);
    expect(
      isAldoWorkspaceUsage({
        configured: false,
        metered: false,
        plan: null,
        period: null,
        credits: null,
        bill: null,
        machine: null,
        alert: "none",
        updatedAt: null,
      }),
    ).toBe(true);
    expect(
      isAldoWorkspaceUsage({ ...metered, credits: { ...metered.credits, projected: null } }),
    ).toBe(true);
    expect(
      isAldoWorkspaceUsage({
        ...metered,
        credits: { ...metered.credits, ai: 30, aiIncluded: 1000, aiRemaining: 970 },
      }),
    ).toBe(true);
    expect(
      isAldoWorkspaceUsage({ ...metered, credits: { ...metered.credits, aiRemaining: null } }),
    ).toBe(false);
  });

  it("rejects shapes this build cannot render truthfully", () => {
    expect(isAldoWorkspaceUsage(null)).toBe(false);
    expect(isAldoWorkspaceUsage({ error: { code: "GATEWAY_SESSION_EXPIRED" } })).toBe(false);
    expect(isAldoWorkspaceUsage({ ...metered, alert: "on_fire" })).toBe(false);
    expect(isAldoWorkspaceUsage({ ...metered, credits: { ...metered.credits, used: "12" } })).toBe(
      false,
    );
    expect(isAldoWorkspaceUsage({ ...metered, credits: { ...metered.credits, used: NaN } })).toBe(
      false,
    );
    expect(isAldoWorkspaceUsage({ ...metered, machine: { ...metered.machine, class: "xl" } })).toBe(
      false,
    );
    // A metered summary must carry its numbers; a half-summary is a mismatch, not data.
    expect(isAldoWorkspaceUsage({ ...metered, credits: null })).toBe(false);
  });

  it("accepts Aldo's allowances, storage and kept disk, and an older Aldo without them", () => {
    const windows = {
      disposable: true,
      creditsPerHour: 38.4,
      extraHourlyUsd: 0.48,
      concurrentLimit: 5,
    };
    expect(isAldoWorkspaceUsage({ ...metered, windows, windowsDisk: null })).toBe(true);
    expect(
      isAldoWorkspaceUsage({ ...metered, windows: { ...windows, extraHourlyUsd: "0.90" } }),
    ).toBe(false);
    const prime = {
      deepAsks: { used: 12, included: 100 },
      voiceMinutes: { used: 3.5, included: 40 },
      texts: { used: 20, included: 100 },
      quickReplies: { usedPercent: 4 },
    };
    const storage = { usedBytes: 1_288_490_189, includedBytes: 10_737_418_240 };
    const windowsDisk = { creditsPerHour: 2, deletedOn: null };
    expect(isAldoWorkspaceUsage({ ...metered, prime, storage, windowsDisk })).toBe(true);
    expect(
      isAldoWorkspaceUsage({
        ...metered,
        prime: {
          ...prime,
          quickReplies: { totalCredits: 100, usedCredits: 4, remainingCredits: 96 },
        },
      }),
    ).toBe(true);
    expect(isAldoWorkspaceUsage({ ...metered, prime: null, storage, windowsDisk: null })).toBe(
      true,
    );
    expect(
      isAldoWorkspaceUsage({ ...metered, windowsDisk: { ...windowsDisk, deletedOn: "Oct 25" } }),
    ).toBe(true);
    // Present, each must be whole: a misread allowance would show a wrong number.
    expect(isAldoWorkspaceUsage({ ...metered, prime: { ...prime, texts: { used: 20 } } })).toBe(
      false,
    );
    expect(
      isAldoWorkspaceUsage({ ...metered, prime: { ...prime, quickReplies: { usedPercent: "4" } } }),
    ).toBe(false);
    expect(isAldoWorkspaceUsage({ ...metered, storage: { usedBytes: 1 } })).toBe(false);
    expect(isAldoWorkspaceUsage({ ...metered, storage: null })).toBe(false);
    expect(
      isAldoWorkspaceUsage({ ...metered, windowsDisk: { creditsPerHour: 2, deletedOn: 7 } }),
    ).toBe(false);
  });
});
