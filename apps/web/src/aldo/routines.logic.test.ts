import { describe, expect, it } from "vite-plus/test";

import {
  EMPTY_ROUTINE_FORM,
  routineLastResult,
  routineRequest,
  routineScheduleLabel,
  routineStatus,
} from "./routines.logic";

const form = { ...EMPTY_ROUTINE_FORM, title: " Morning briefing ", instruction: " Brief me. " };

describe("routineRequest", () => {
  it("asks for a name and what to do", () => {
    expect(routineRequest(EMPTY_ROUTINE_FORM)).toEqual({ ok: false, reason: "Give it a name." });
    expect(routineRequest({ ...EMPTY_ROUTINE_FORM, title: "x" })).toEqual({
      ok: false,
      reason: "Say what it should do.",
    });
  });

  it("builds each schedule", () => {
    expect(routineRequest(form)).toEqual({
      ok: true,
      title: "Morning briefing",
      instruction: "Brief me.",
      schedule: { every: "weekdays", at: ["08:00"] },
      webhook: false,
    });
    expect(
      routineRequest({ ...form, frequency: "week", days: ["fri", "mon"], time: "09:30" }),
    ).toMatchObject({
      schedule: { every: "week", days: ["mon", "fri"], at: ["09:30"] },
    });
    expect(routineRequest({ ...form, frequency: "month", dayOfMonth: 31 })).toMatchObject({
      schedule: { every: "month", day: 31, at: ["08:00"] },
    });
    expect(routineRequest({ ...form, frequency: "hours", hours: 3 })).toMatchObject({
      schedule: { every: "hours", hours: 3 },
    });
  });

  it("runs only from a webhook, or from both", () => {
    expect(routineRequest({ ...form, frequency: "webhook" })).toMatchObject({
      schedule: null,
      webhook: true,
    });
    expect(routineRequest({ ...form, frequency: "day", webhook: true })).toMatchObject({
      schedule: { every: "day", at: ["08:00"] },
      webhook: true,
    });
  });

  it("refuses what Aldo would", () => {
    expect(routineRequest({ ...form, frequency: "week", days: [] })).toMatchObject({ ok: false });
    expect(routineRequest({ ...form, time: "25:00" })).toMatchObject({ ok: false });
    expect(routineRequest({ ...form, frequency: "hours", hours: 0 })).toMatchObject({ ok: false });
    expect(routineRequest({ ...form, frequency: "month", dayOfMonth: 32 })).toMatchObject({
      ok: false,
    });
  });
});

describe("routineScheduleLabel", () => {
  const routine = {
    schedule: { every: "weekdays", at: ["07:00"] },
    timeZone: "America/New_York",
    when: "Weekdays at 07:00 (America/New_York)",
  } as const;

  it("uses the saved wall clock, even on a device in a different time zone", () => {
    expect(routineScheduleLabel(routine, true)).toBe("Weekdays · 7 AM New York time");
    expect(routineScheduleLabel(routine, false)).toBe("Weekdays · 07:00 New York time");
    for (const [time, label] of [
      ["00:30", "12:30 AM"],
      ["12:00", "12 PM"],
      ["19:15", "7:15 PM"],
    ] as const) {
      expect(
        routineScheduleLabel(
          {
            ...routine,
            schedule: { every: "day", at: [time] },
            when: `Every day at ${time} (America/New_York)`,
          },
          true,
        ),
      ).toBe(`Every day · ${label} New York time`);
    }
  });

  it("keeps multiple run times and webhook conditions intact", () => {
    const when =
      "Weekdays at 07:00 and 11:00 (America/New_York), and when its webhook is called with priority high";
    expect(routineScheduleLabel({ ...routine, when }, true)).toBe(when);
    expect(routineScheduleLabel({ ...routine, when, schedule: null }, true)).toBe(when);
  });
});

describe("routineStatus", () => {
  const dueIn = () => "tomorrow 8:00 AM";
  it("says when it runs next, or why it doesn't", () => {
    const routine = {
      enabled: true,
      nextRunAt: "2026-10-03T12:00:00Z",
      schedule: null,
      webhook: null,
    };
    expect(routineStatus(routine, dueIn)).toBe("Next tomorrow 8:00 AM");
    expect(routineStatus({ ...routine, enabled: false }, dueIn)).toBe("Paused");
    expect(routineStatus({ ...routine, nextRunAt: null, webhook: "https://x" }, dueIn)).toBe(
      "From its link",
    );
  });
});

describe("routineLastResult", () => {
  it("reads Aldo's note on the last run", () => {
    expect(routineLastResult({ lastResult: null })).toBeNull();
    expect(routineLastResult({ lastResult: "sent to its thread" })).toEqual({
      text: "Sent to its thread",
      failed: false,
    });
    expect(routineLastResult({ lastResult: "failed: Out of credits." })).toEqual({
      text: "Out of credits.",
      failed: true,
    });
    expect(routineLastResult({ lastResult: "skipped: the last run hasn't gone yet" })).toEqual({
      text: "The last run hasn't gone yet",
      failed: false,
    });
  });
});
