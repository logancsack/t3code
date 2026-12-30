import { expect, it } from "vite-plus/test";
import { adaptTaskProgress, type AldoHomeConversation } from "./homeApi";
import { boardFor, needsYouKind } from "./home.logic";
const at = new Date().toISOString();
const base: AldoHomeConversation = {
  ref: "t",
  thread: { environmentId: "aldo-t", threadId: "c" },
  title: "Task",
  repos: [],
  branch: "aldo/t",
  machine: "asleep",
  state: "failed",
  at,
};
const progress = {
  execution: "failed",
  verdict: "unknown",
  next: { owner: "aldo", kind: "delivery" },
  label: "Paused; retry scheduled",
  detail: "Aldo has retained the next step.",
} as const;
it("adapts old and new server responses without asking the user to restart scheduled work", () => {
  const scheduled = adaptTaskProgress({ ...base, progress });
  expect(scheduled.state).toBe("scheduled");
  expect(boardFor([scheduled], Date.now()).working).toEqual([]);
  expect(needsYouKind(scheduled)).toBeNull();
  expect(adaptTaskProgress(base)).toEqual(base);
  expect(adaptTaskProgress({ ...base, resultState: "unfinished" }).state).toBe("unfinished");
  const question = {
    ...base,
    state: "waiting",
    progress,
    pending: { kind: "question", requestId: "q", questions: [] },
  } as const;
  expect(needsYouKind(adaptTaskProgress(question))).toBe("question");
  expect(
    adaptTaskProgress({
      ...base,
      progress: { ...progress, execution: "stopped", next: { owner: "none", kind: "none" } },
    }).state,
  ).toBe("stopped");
});

it("places recorded user-owned next steps in Needs you while preserving execution and Stop", () => {
  for (const state of ["done", "working", "failed"] as const) {
    const waiting = adaptTaskProgress({
      ...base,
      state,
      progress: { ...progress, next: { owner: "you", kind: "release" } },
    });
    expect(waiting.state).toBe("waiting");
    expect(waiting.progress?.execution).toBe("failed");
    expect(needsYouKind(waiting)).toBe("waiting");
    expect(boardFor([waiting], Date.now()).needsYou).toEqual([waiting]);
    expect(boardFor([waiting], Date.now()).done).toEqual([]);
  }
  const stopped = adaptTaskProgress({
    ...base,
    state: "stopped",
    progress: { ...progress, next: { owner: "you", kind: "input" } },
  });
  expect(stopped.state).toBe("stopped");
  expect(needsYouKind(stopped)).toBeNull();
});

it("uses the shared need even when an older progress hint says Aldo owns the next step", () => {
  expect(needsYouKind({ ...base, activity: { working: false, needsYou: true }, progress })).toBe(
    "failed",
  );
  expect(
    needsYouKind({ ...base, state: "waiting", activity: { working: false, needsYou: false } }),
  ).toBeNull();
});

it("retires the previous warning only once work resumes and keeps a real decision", () => {
  const old = {
    ...progress,
    execution: "replied",
    verification: "failed",
    verdict: "finished",
    next: { owner: "none", kind: "none" },
  } as const;
  for (const state of ["starting", "working", "retrying", "queued"]) {
    const current = adaptTaskProgress({ ...base, state, progress: old, resultState: "unfinished" });
    expect(current.state).toBe(state);
    expect(current.progress).toBeUndefined();
  }
  expect(adaptTaskProgress({ ...base, state: "done", progress: old }).progress).toEqual(old);
  const ask = adaptTaskProgress({
    ...base,
    state: "waiting",
    pending: { kind: "question", requestId: "x", questions: [] },
    progress: old,
  });
  expect(needsYouKind(ask)).toBe("question");
});
