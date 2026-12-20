import { ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import { sortAldoSettledThreads, sortAldoSidebarThreads } from "./sidebarOrder.logic";

const old = "2026-10-01T00:00:00Z";
const recent = "2026-12-19T00:00:00Z";
const today = "2026-12-20T00:00:00Z";

it("orders by real work or explicit reopen, ignoring metadata on a thread without a run", () => {
  const renamed = makeThreadFixture({ id: ThreadId.make("old"), createdAt: old, updatedAt: today });
  const active = makeThreadFixture({
    id: ThreadId.make("active"),
    createdAt: recent,
    updatedAt: recent,
  });
  expect(sortAldoSidebarThreads([renamed, active])).toEqual([active, renamed]);
  const reopened = { ...renamed, settledOverride: "active" as const, unsettledAt: today };
  expect(sortAldoSidebarThreads([active, reopened])).toEqual([reopened, active]);
});

it("keeps older work behind recent work even when a sweep settled it today", () => {
  const older = makeThreadFixture({
    id: ThreadId.make("older"),
    createdAt: old,
    updatedAt: today,
    settledAt: today,
    settledOverride: "settled",
  });
  const newer = makeThreadFixture({
    id: ThreadId.make("newer"),
    createdAt: old,
    latestUserMessageAt: recent,
    updatedAt: recent,
    settledAt: recent,
    settledOverride: "settled",
  });
  expect(sortAldoSettledThreads([older, newer])).toEqual([newer, older]);
});
