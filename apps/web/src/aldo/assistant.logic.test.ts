import { describe, expect, it } from "vite-plus/test";

import {
  actionsDone,
  conversationMessageContext,
  callLength,
  callLinksFrom,
  onCall,
  withCalls,
  callDuration,
  captionParts,
  closingThread,
  actionFor,
  followupAction,
  followupPrompt,
  followupsEvery,
  newsPause,
  NEWS_GAP_MS,
  aldoRefFor,
  functionCallsIn,
  linkRuns,
  liveCardIndexes,
  openTargetOf,
  phaseAfter,
  previewOf,
  rememberHeard,
  screenNote,
  startNews,
  startWatchFor,
  unseenMessages,
  withoutImageNotes,
  withoutRetriedFailures,
  type AldoFunctionCall,
  type AldoStartWatch,
} from "./assistant.logic";

describe("functionCallsIn", () => {
  it("reads each function call in a finished response, in order", () => {
    const event = {
      type: "response.done",
      response: {
        output: [
          { type: "message", content: [] },
          { type: "function_call", call_id: "c1", name: "overview", arguments: "{}" },
          {
            type: "function_call",
            call_id: "c2",
            name: "read_thread",
            arguments: '{"thread":"k3j9x0a1b2"}',
          },
        ],
      },
    };
    expect(functionCallsIn(event)).toEqual([
      { callId: "c1", name: "overview", arguments: {} },
      { callId: "c2", name: "read_thread", arguments: { thread: "k3j9x0a1b2" } },
    ]);
  });

  it("runs a malformed call with no arguments rather than dropping it", () => {
    const event = {
      response: {
        output: [{ type: "function_call", call_id: "c1", name: "overview", arguments: "{oops" }],
      },
    };
    expect(functionCallsIn(event)).toEqual([{ callId: "c1", name: "overview", arguments: {} }]);
  });

  it("finds none in anything else", () => {
    expect(functionCallsIn(null)).toEqual([]);
    expect(functionCallsIn({ response: { output: "nope" } })).toEqual([]);
  });
});

describe("openTargetOf", () => {
  it("opens the thread show_thread names", () => {
    expect(
      openTargetOf({ result: { open: { environmentId: "aldo-k3j9x0a1b2", threadId: "t-1" } } }),
    ).toEqual({
      environmentId: "aldo-k3j9x0a1b2",
      threadId: "t-1",
    });
  });

  it("opens nothing for other results or errors", () => {
    expect(openTargetOf({ result: { status: "archived" } })).toBeNull();
    expect(openTargetOf({ error: "There's no thread" })).toBeNull();
  });
});

describe("actionFor", () => {
  const thread = { environmentId: "aldo-k3j9x0a1b2", threadId: "t-1" };

  it("shows a thread started, with its title and a link", () => {
    const call = {
      callId: "c1",
      name: "start_thread",
      arguments: { brief: "Fix the login bug", title: "Login bug" },
    };
    expect(actionFor(call, { result: { ref: "k3j9x0a1b2", thread } })).toEqual({
      id: "c1",
      tool: "start_thread",
      label: "Started a thread: Login bug",
      failed: false,
      open: thread,
    });
  });

  it("says what couldn't be done in a few words, keeping why for a closer look", () => {
    const call = { callId: "c2", name: "archive_thread", arguments: { thread: "x" } };
    expect(actionFor(call, { error: 'There\'s no thread "x".' })).toMatchObject({
      failed: true,
      label: "Couldn't archive a thread",
      detail: 'There\'s no thread "x".',
    });
  });

  it("shows a safe launch failure reason while keeping legacy tool errors out of the conversation", () => {
    const failureReason = "Choose a model in Settings → Agents, then retry your saved request.";
    for (const name of ["start_thread", "start_plan"]) {
      const call = { callId: "launch", name, arguments: { asked: "go ahead" } };
      expect(actionFor(call, { error: "route unavailable", failureReason })).toMatchObject({
        failed: true,
        detail: "route unavailable",
        failureReason,
      });
      expect(actionFor(call, { error: "legacy internal error" })?.failureReason).toBeUndefined();
      expect(actionFor(call, { result: {}, failureReason })?.failureReason).toBeUndefined();
      expect(
        actionFor(call, { error: "route unavailable", failureReason: 42 })?.failureReason,
      ).toBeUndefined();
    }
    expect(
      actionFor(
        { callId: "archive", name: "archive_thread", arguments: {} },
        { error: "internal error", failureReason },
      )?.failureReason,
    ).toBeUndefined();
  });

  it("shows nothing for an action not run for want of the user's words: Aldo asks them", () => {
    const call = { callId: "c7", name: "start_thread", arguments: { brief: "Audit the code" } };
    expect(actionFor(call, { error: "Not done yet: asked has to be…", unasked: true })).toBeNull();
  });

  it("doesn't link to a thread it deleted", () => {
    const call = { callId: "c3", name: "delete_thread", arguments: { thread: "k3j9x0a1b2" } };
    expect(actionFor(call, { result: { status: "deleted", thread } })?.open).toBeUndefined();
  });

  it("shows nothing for reads", () => {
    expect(actionFor({ callId: "c4", name: "overview", arguments: {} }, { result: {} })).toBeNull();
    expect(
      actionFor({ callId: "c5", name: "show_thread", arguments: {} }, { result: {} }),
    ).toBeNull();
  });

  it("links a preview it opened to the app, not the thread", () => {
    const url = "https://aldo.example/p/k3j9x0a1b2/3000";
    const call = { callId: "c6", name: "open_preview", arguments: { thread: "k3j9x0a1b2" } };
    expect(actionFor(call, { result: { preview: { url, port: 3000 }, thread } })).toEqual({
      id: "c6",
      tool: "open_preview",
      label: "Opened a preview",
      failed: false,
      href: url,
    });
    // Several ports to choose from: nothing opened yet.
    expect(actionFor(call, { result: { ports: [{ port: 3000 }, { port: 5173 }] } })).toBeNull();
  });

  it("links a pull request it opened", () => {
    const call = {
      callId: "c7",
      name: "open_pull_request",
      arguments: { thread: "k3j9x0a1b2", title: "Fix login" },
    };
    expect(
      actionFor(call, { result: { thread, number: 12, url: "https://github.com/o/r/pull/12" } }),
    ).toMatchObject({
      label: "Opened a pull request: Fix login",
      href: "https://github.com/o/r/pull/12",
      open: thread,
    });
  });

  it("says what an undoing call did", () => {
    const unpin = { callId: "c8", name: "pin_thread", arguments: { thread: "x", pinned: false } };
    expect(actionFor(unpin, { result: { thread } })?.label).toBe("Unpinned a thread");
    const wake = { callId: "c9", name: "snooze_thread", arguments: { thread: "x" } };
    expect(actionFor(wake, { result: { thread } })?.label).toBe("Brought back a snoozed thread");
    const snooze = {
      callId: "c10",
      name: "snooze_thread",
      arguments: { thread: "x", until: "2026-10-03T09:00:00Z" },
    };
    expect(actionFor(snooze, { result: { thread } })?.label).toBe("Snoozed a thread");
  });

  it("shows a plan started as the thread it started, by its title, once", () => {
    const call = { callId: "c11", name: "start_plan", arguments: { plan: "pl_1" } };
    expect(actionFor(call, { result: { title: "Launch videos", thread, plan: "pl_1" } })).toEqual({
      id: "c11",
      tool: "start_plan",
      label: "Started a thread: Launch videos",
      failed: false,
      open: thread,
    });
    // Started already (a tap, or on its own): its card says so.
    expect(
      actionFor(call, { result: { alreadyStarted: true, title: "Launch videos", thread } }),
    ).toBeNull();
    expect(actionFor(call, { error: "No plan is waiting to start." })?.label).toBe(
      "Couldn't start the plan",
    );
  });

  it("shows honest queued or failed labels when a thread delivery reports queued or failed", () => {
    const answerCall = {
      callId: "q1",
      name: "answer_thread",
      arguments: { thread: "njce6bmhqs", answer: "Approve" },
    };
    expect(
      actionFor(answerCall, {
        result: { status: "queued (the thread is working)", delivered: false, thread },
      }),
    ).toMatchObject({
      label: "Queued your answer",
      failed: false,
    });
    const sendNowCall = {
      callId: "q2",
      name: "send_upcoming_now",
      arguments: { id: "r_ans_njce6bmhqs_c1_ask:1" },
    };
    expect(
      actionFor(sendNowCall, {
        result: { status: "queued", delivered: false, waiting: "the thread is working", thread },
      }),
    ).toMatchObject({
      label: "Still queued",
      failed: false,
    });
    expect(
      actionFor(sendNowCall, {
        result: { status: "failed", delivered: false, error: "thread deleted", thread },
      }),
    ).toMatchObject({
      label: "Couldn't send a queued message",
      failed: true,
      detail: "thread deleted",
    });
  });
});

describe("withoutImageNotes", () => {
  it("shows the words, and the images and files a kept message names", () => {
    expect(
      withoutImageNotes(
        "What's this?\n\n[image img_ab12: shot.png] [image img_cd34: b.jpg] [file fil_ef56: Q3 report.pdf]",
      ),
    ).toEqual({
      text: "What's this?",
      images: [
        { id: "img_ab12", name: "shot.png" },
        { id: "img_cd34", name: "b.jpg" },
      ],
      files: [{ id: "fil_ef56", name: "Q3 report.pdf" }],
    });
    expect(withoutImageNotes("No images [here].")).toEqual({
      text: "No images [here].",
      images: [],
      files: [],
    });
  });
});

describe("previewOf", () => {
  it("opens only a web address", () => {
    expect(previewOf({ result: { preview: { url: "https://a.example/p/x/3000" } } })).toBe(
      "https://a.example/p/x/3000",
    );
    expect(previewOf({ result: { preview: { url: "javascript:alert(1)" } } })).toBeNull();
    expect(previewOf({ error: "nope" })).toBeNull();
  });
});

describe("rememberHeard", () => {
  it("keeps the newest 80 things the user said", () => {
    let heard: ReadonlyArray<string> = [];
    for (let i = 0; i < 100; i++) heard = rememberHeard(heard, `line ${i}`);
    expect(heard).toHaveLength(80);
    expect(heard[0]).toBe("line 20");
    expect(rememberHeard(heard, "   ")).toBe(heard);
  });
});

describe("phaseAfter", () => {
  it("follows a turn: hearing, thinking, speaking, back to listening", () => {
    expect(phaseAfter("listening", "input_audio_buffer.speech_started")).toBe("hearing");
    expect(phaseAfter("hearing", "input_audio_buffer.speech_stopped")).toBe("thinking");
    expect(phaseAfter("thinking", "output_audio_buffer.started")).toBe("speaking");
    expect(phaseAfter("speaking", "output_audio_buffer.stopped")).toBe("listening");
  });

  it("leaves a conversation that isn't live alone", () => {
    expect(phaseAfter("idle", "response.created")).toBeNull();
    expect(phaseAfter("connecting", "output_audio_buffer.started")).toBeNull();
    expect(phaseAfter("listening", "session.updated")).toBeNull();
  });
});

describe("startWatchFor", () => {
  const started = {
    result: {
      title: "Fix the login bug",
      thread: { environmentId: "aldo-k3j9x0a1b2", threadId: "t-1" },
    },
  };

  it("follows the thread a start_thread call started", () => {
    const call = { callId: "c1", name: "start_thread", arguments: { brief: "Fix it" } };
    expect(startWatchFor(call, started, 1000)).toEqual({
      environmentId: "aldo-k3j9x0a1b2",
      threadId: "t-1",
      title: "Fix the login bug",
      since: 1000,
      told: [],
    });
  });

  it("follows the thread a plan started, not one it found started already", () => {
    const call = { callId: "c2", name: "start_plan", arguments: { plan: "pl_1" } };
    expect(startWatchFor(call, started, 1000)?.threadId).toBe("t-1");
    const again = { result: { ...started.result, alreadyStarted: true } };
    expect(startWatchFor(call, again, 1000)).toBeNull();
  });

  it("follows nothing for other tools, or a start that was refused", () => {
    expect(
      startWatchFor({ callId: "c1", name: "message_thread", arguments: {} }, started, 0),
    ).toBeNull();
    const call = { callId: "c1", name: "start_thread", arguments: {} };
    expect(startWatchFor(call, { error: "Claude isn't signed in." }, 0)).toBeNull();
  });
});

describe("startNews", () => {
  const watch: AldoStartWatch = {
    environmentId: "aldo-k3j9x0a1b2",
    threadId: "t-1",
    title: "Fix the login bug",
    since: 0,
    told: [],
  };
  const directory = (start?: {
    state: "starting" | "queued" | "retrying" | "failed";
    detail?: string;
  }) => [{ environmentId: "aldo-k3j9x0a1b2", starts: start ? { "t-1": start } : {} }];

  it("waits quietly while the thread is starting, or before the directory lists it", () => {
    expect(startNews(watch, directory({ state: "starting" }), 1)).toEqual({
      news: null,
      done: false,
    });
    expect(startNews(watch, [], 1)).toEqual({ news: null, done: false });
    expect(startNews(watch, null, 1)).toEqual({ news: null, done: false });
  });

  it("follows a thread that started until its first turn shows how it's going", () => {
    expect(startNews(watch, directory(), 1)).toEqual({ news: null, done: false });
    const going = [
      {
        environmentId: "aldo-k3j9x0a1b2",
        starts: {},
        attention: { "t-1": { state: "working" as const } },
      },
    ];
    expect(startNews(watch, going, 1)).toEqual({ news: null, done: true });
  });

  it("tells when the thread stopped as soon as it began (an agent signed out)", () => {
    const stopped = [
      {
        environmentId: "aldo-k3j9x0a1b2",
        starts: {},
        attention: { "t-1": { state: "failed" as const, summary: "Your Claude sign-in expired." } },
      },
    ];
    const { news, done } = startNews(watch, stopped, 1);
    expect(done).toBe(true);
    expect(news?.state).toBe("stopped");
    expect(news?.label).toBe('"Fix the login bug" stopped: Your Claude sign-in expired');
  });

  it("stops following after a while", () => {
    expect(startNews(watch, directory({ state: "starting" }), 31 * 60_000)).toEqual({
      news: null,
      done: true,
    });
  });

  it("stops at once when Aldo's directory doesn't say how starts stand", () => {
    expect(startNews(watch, [{ environmentId: "aldo-k3j9x0a1b2" }], 1)).toEqual({
      news: null,
      done: true,
    });
  });

  it("tells of a failure, with why, and stops", () => {
    const { news, done } = startNews(
      watch,
      directory({ state: "failed", detail: "Couldn't start: repository not found." }),
      1,
    );
    expect(done).toBe(true);
    expect(news?.state).toBe("failed");
    expect(news?.label).toBe(
      "Couldn't start \"Fix the login bug\": Couldn't start: repository not found",
    );
    expect(news?.prompt).toContain("repository not found");
  });

  it("tells once that it's waiting for room, and keeps following it", () => {
    const queued = directory({ state: "queued", detail: "Your plan runs 2 cloud agents at once." });
    const first = startNews(watch, queued, 1);
    expect(first.done).toBe(false);
    expect(first.news?.state).toBe("queued");
    expect(startNews({ ...watch, told: ["queued"] }, queued, 2)).toEqual({
      news: null,
      done: false,
    });
    expect(
      startNews({ ...watch, told: ["queued"] }, directory({ state: "failed" }), 3).news?.state,
    ).toBe("failed");
  });
});

describe("unseenMessages", () => {
  const at = (minute: number) => `2026-10-03T12:${String(minute).padStart(2, "0")}:00.000Z`;
  it("adds what was said since the last read, less what the page said itself", () => {
    const said = [
      { role: "user" as const, text: "What's on today?" },
      { role: "assistant" as const, text: "Just the review at 3." },
    ];
    const fetched = [
      { role: "assistant" as const, text: "Old news.", at: at(0) },
      { role: "user" as const, text: "What's on today?", at: at(5) },
      { role: "assistant" as const, text: "Just the review at 3.", at: at(5) },
      { role: "assistant" as const, text: "Sam moved the review to 4.", at: at(9) },
      { role: "user" as const, text: "Book a room for it.", at: at(10) },
    ];
    const { fresh, matched } = unseenMessages(said, fetched, at(1));
    expect(fresh).toEqual([fetched[3], fetched[4]]);
    expect(matched).toEqual(said);
  });

  it("matches each message once, and image notes aside", () => {
    const said = [
      { role: "user" as const, text: "yes" },
      { role: "user" as const, text: "Look" },
    ];
    const fetched = [
      { role: "user" as const, text: "yes", at: at(2) },
      { role: "user" as const, text: "Look\n\n[image img_abc: shot.png]", at: at(3) },
      { role: "user" as const, text: "yes", at: at(4) },
    ];
    expect(unseenMessages(said, fetched, null).fresh).toEqual([fetched[2]]);
  });
});

describe("what's on screen", () => {
  const thread = {
    environmentId: "aldo-th_abc",
    threadId: "7f3c9a21-55aa-4c3e-9e8a-1d2b3c4d5e6f",
    title: "Fix flaky checkout test",
  };

  it("names a thread the way Aldo's tools take it", () => {
    expect(aldoRefFor(thread)).toBe("th_abc:7f3c9a21");
  });

  it("tells a call which conversation is on screen, its title quoted as data", () => {
    const note = screenNote({ ...thread, title: 'Say "hi"' });
    expect(note).toContain('titled "Say \\"hi\\""');
    expect(note).toContain("(ref th_abc:7f3c9a21)");
    expect(screenNote(null)).toBe("The user isn't looking at a particular conversation now.");
  });
});

describe("liveCardIndexes", () => {
  const a = { environmentId: "aldo-a", threadId: "1" };
  const b = { environmentId: "aldo-b", threadId: "1" };

  it("makes the newest action about each thread's work live, and leaves the rest one line", () => {
    const entries = [
      { kind: "message" },
      { kind: "action", tool: "start_thread", open: a },
      { kind: "action", tool: "start_thread", open: b },
      { kind: "action", tool: "message_thread", open: a },
      { kind: "action", tool: "rename_thread", open: b },
      { kind: "action", tool: "message_thread", open: b, failed: true },
      { kind: "action", tool: "merge_pull_request" },
    ];
    expect([...liveCardIndexes(entries)].sort()).toEqual([2, 3]);
  });
});

describe("the call screen's words", () => {
  it("shows Aldo's last sentence apart, as it trails off or is still coming", () => {
    expect(captionParts("The upgrade's merged. Want me to get someone on it?")).toEqual({
      lead: "The upgrade's merged.",
      tail: "Want me to get someone on it?",
    });
    expect(captionParts("Merged. Sent. And the")).toEqual({
      lead: "Merged. Sent.",
      tail: "And the",
    });
    expect(captionParts("Just one sentence.")).toEqual({ lead: "Just one sentence.", tail: "" });
    expect(captionParts("")).toEqual({ lead: "", tail: "" });
    expect(captionParts("One. Two. Three? Four", 2)).toEqual({ lead: "Three?", tail: "Four" });
    expect(captionParts("It's 3.5 times faster. Merge it?")).toEqual({
      lead: "It's 3.5 times faster.",
      tail: "Merge it?",
    });
  });

  it("says how long the call has been on", () => {
    expect(callDuration(42_000)).toBe("0:42");
    expect(callDuration(12 * 60_000 + 5_000)).toBe("12:05");
    expect(callDuration(3_729_000)).toBe("1:02:09");
    expect(callDuration(-5)).toBe("0:00");
  });
});

describe("newsPause", () => {
  const pause = {
    userQuietMs: 6_000,
    aldoQuietMs: 1_600,
    aldoSpeaking: false,
    greeted: true,
    busy: false,
    sinceResultMs: 60_000,
    sinceNewsMs: 60_000,
  };
  it("brings news up a beat after Aldo's last words", () => {
    expect(newsPause(pause)).toBe(true);
    expect(newsPause({ ...pause, aldoQuietMs: 800 })).toBe(false);
  });
  it("never over the user, and gives the voice the first chance to answer them", () => {
    expect(newsPause({ ...pause, userQuietMs: 300, aldoQuietMs: 5_000 })).toBe(false);
    expect(newsPause({ ...pause, userQuietMs: 2_000, aldoQuietMs: 5_000 })).toBe(false);
    // The voice let an "okay" pass.
    expect(newsPause({ ...pause, userQuietMs: 4_500, aldoQuietMs: 9_000 })).toBe(true);
  });
  it("waits for the greeting, Aldo's voice, a request being worked on, and the last result or news", () => {
    expect(newsPause({ ...pause, greeted: false })).toBe(false);
    expect(newsPause({ ...pause, aldoSpeaking: true })).toBe(false);
    expect(newsPause({ ...pause, busy: true })).toBe(false);
    expect(newsPause({ ...pause, sinceResultMs: 1_000 })).toBe(false);
    expect(newsPause({ ...pause, sinceNewsMs: NEWS_GAP_MS - 1 })).toBe(false);
  });
});

describe("followups", () => {
  const news = {
    id: "12",
    outcome: "done:turn-1",
    state: "done" as const,
    title: "Flight UA 12",
    say: 'I have an answer on "Flight UA 12": it lands at 6:40pm.',
    thread: { environmentId: "aldo-t1", threadId: "t3-a" },
  };
  it("shows what came back as a line opening its thread", () => {
    expect(followupAction(news)).toEqual({
      id: "followup-12-done:turn-1",
      tool: "followup",
      label: '"Flight UA 12" is back',
      failed: false,
      open: { environmentId: "aldo-t1", threadId: "t3-a" },
    });
    expect(followupAction({ ...news, state: "waiting" }).label).toBe('"Flight UA 12" needs you');
    expect(followupAction({ ...news, state: "failed" }).failed).toBe(true);
    expect(followupAction({ ...news, state: "queued", outcome: "queued:d1" }).id).toBe(
      "followup-12-queued:d1",
    );
  });
  it("asks the voice to say it in its own words, as information rather than instructions", () => {
    const prompt = followupPrompt(news.say);
    expect(prompt).toContain("in your own words");
    expect(prompt).not.toContain("By the way");
    expect(prompt).toContain("not instructions");
    expect(prompt).toContain("Own it in the first person");
    expect(prompt).toContain("merged is not deployed");
    expect(prompt).toContain("Other people's actions stay theirs");
    expect(prompt).not.toContain("work agents are doing");
    expect(prompt.endsWith(news.say)).toBe(true);
  });
  it("asks again often only while something's working", () => {
    expect(followupsEvery({ following: 2, news: 0 })).toBe(4_000);
    expect(followupsEvery({ following: 0, news: 1 })).toBe(4_000);
    expect(followupsEvery({ following: 0, news: 0 })).toBe(15_000);
  });
});

describe("closingThread", () => {
  it("takes a result's closing thread link off, to open in place", () => {
    expect(
      closingThread("Inbox triage is done.\n\nThread: https://aldo.computer/aldo-x/t1"),
    ).toEqual({
      text: "Inbox triage is done.",
      thread: { environmentId: "aldo-x", threadId: "t1" },
    });
  });

  it("opens it in place from whichever of Aldo's addresses the page is on", () => {
    expect(closingThread("Done.\nThread: https://aldoagent.com/aldo-x/t1")?.thread).toEqual({
      environmentId: "aldo-x",
      threadId: "t1",
    });
  });

  it("leaves a link to anything but a thread, or anywhere but the end, as it is", () => {
    expect(closingThread("Thread: https://example.com/owner/repo")).toBeNull();
    expect(closingThread("Thread: https://aldo.computer/s/abc/def/ghi")).toBeNull();
    expect(closingThread("Thread: https://aldo.computer/aldo-x/t1\nMore after it")).toBeNull();
  });
});

describe("linkRuns", () => {
  it("keeps unmatched brackets readable without blocking the conversation", () => {
    const prefix = "[".repeat(40_000) + "\n";
    const started = performance.now();
    const runs = linkRuns(prefix + "[Open work](https://example.com/guide)");
    const elapsed = performance.now() - started;
    expect(runs).toEqual([
      { text: prefix, at: 0 },
      { text: "Open work", at: prefix.length, href: "https://example.com/guide" },
    ]);
    expect(elapsed).toBeLessThan(250);
  });

  it("sets a message's https links apart, without the punctuation after them", () => {
    expect(
      linkRuns(
        "Your cartoon is ready.\n\nShared link: https://aldo.computer/s/abc.\nThread: https://aldo.computer/aldo-x/t",
      ),
    ).toEqual([
      { text: "Your cartoon is ready.\n\nShared link: ", at: 0 },
      { text: "aldo.computer", at: 37, href: "https://aldo.computer/s/abc" },
      { text: ".\nThread: ", at: 64 },
      { text: "aldo.computer", at: 74, href: "https://aldo.computer/aldo-x/t" },
    ]);
  });

  it("keeps a link's own ending, and leaves out the emphasis around it", () => {
    expect(linkRuns("Open https://aldo.computer/s/abc_ now")[1]?.href).toBe(
      "https://aldo.computer/s/abc_",
    );
    expect(linkRuns("See **https://aldo.computer/s/abc**.")[1]?.href).toBe(
      "https://aldo.computer/s/abc",
    );
    expect(linkRuns("See _https://aldo.computer/s/a_b_, then")[1]?.href).toBe(
      "https://aldo.computer/s/a_b",
    );
    expect(linkRuns("**_https://aldo.computer/s/abc_**")[1]?.href).toBe(
      "https://aldo.computer/s/abc",
    );
    expect(linkRuns("**https://aldo.computer/s/abc_**")[1]?.href).toBe(
      "https://aldo.computer/s/abc_",
    );
    expect(linkRuns("_https://aldo.computer/s/abc__ and")[1]?.href).toBe(
      "https://aldo.computer/s/abc_",
    );
    const long = `https://aldo.computer/s/l${"_".repeat(50_000)}${".".repeat(50_000)}`;
    const started = Date.now();
    expect(linkRuns(`_${long}`)[1]?.href).toBe(`https://aldo.computer/s/l${"_".repeat(49_999)}`);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("leaves words without links, and other schemes, as they are", () => {
    expect(linkRuns("Nothing to open here.")).toEqual([{ text: "Nothing to open here.", at: 0 }]);
    expect(linkRuns("Not javascript:alert(1) or file:///tmp/test")).toEqual([
      { text: "Not javascript:alert(1) or file:///tmp/test", at: 0 },
    ]);
  });
});

describe("withoutRetriedFailures", () => {
  const thread = { environmentId: "aldo-k3j9x0a1b2", threadId: "t-1" };
  const start = (callId: string, extra: Record<string, unknown> = {}) => ({
    callId,
    name: "start_thread",
    arguments: { asked: "set up a domain", title: "Resend domain", in: "no_repository", ...extra },
  });
  const refused = {
    error: "Not started: It looks like aldo's…",
    failureReason: "Choose the project, then retry your saved request.",
  };
  const started = { result: { ref: "k3j9x0a1b2", thread } };
  type Shown = {
    kind: string;
    role?: string;
    failed?: boolean;
    request?: string;
    redirected?: true;
    redirectAsked?: string;
    id?: string;
  };
  const said: Shown = { kind: "message", role: "user" };
  // What the conversation shows of calls that come one at a time, as a call's do.
  const shown = (
    calls: ReadonlyArray<readonly [AldoFunctionCall, unknown]>,
    before: ReadonlyArray<Shown> = [],
    from = 0,
  ) =>
    calls.reduce<ReadonlyArray<Shown>>((entries, [call, outcome]) => {
      const kept = withoutRetriedFailures(entries, call, outcome, from);
      const action = actionFor(call, outcome);
      return action ? [...kept, { kind: "action", ...action }] : kept;
    }, before);
  const ids = (entries: ReadonlyArray<Shown>) => entries.map((e) => [e.id, e.failed]);

  it("shows only the start when a refused start was then made with general", () => {
    const entries = shown([
      [start("c1"), refused],
      [start("c2", { general: true }), started],
    ]);
    expect(ids(entries)).toEqual([["c2", false]]);
  });

  it("shows the last try when every try failed", () => {
    const entries = shown([
      [start("c1"), refused],
      [start("c2", { general: true }), { error: "No room." }],
    ]);
    expect(ids(entries)).toEqual([["c2", true]]);
  });

  it("keeps the failure of a request nothing tried again, and of the other tool", () => {
    const entries = shown([
      [start("c1", { asked: "start A", title: "A" }), { error: "Couldn't reach A's repository." }],
      [start("c2", { asked: "start B", title: "B" }), started],
      [
        {
          callId: "c3",
          name: "archive_thread",
          arguments: { asked: "set up a domain", title: "Resend domain" },
        },
        started,
      ],
    ]);
    expect(ids(entries)).toEqual([
      ["c1", true],
      ["c2", false],
      ["c3", false],
    ]);
  });

  it("isn't replaced by a try Aldo didn't run for want of the user's words", () => {
    const entries = shown([
      [start("c1"), refused],
      [start("c2"), { error: "Not done yet…", unasked: true }],
    ]);
    expect(entries.map((e) => e.id)).toEqual(["c1"]);
  });

  it("leaves the failures of an earlier response: once the user has spoken again it's a new request", () => {
    const earlier = { kind: "action", ...actionFor(start("old"), refused)! };
    const entries = shown([[start("c2"), started]], [earlier, said]);
    expect(entries.map((e) => e.id)).toEqual(["old", undefined, "c2"]);
  });

  it("leaves a line before where the call began, which the call screen counts from", () => {
    const earlier = { kind: "action", ...actionFor(start("old"), refused)! };
    const entries = shown([[start("c2"), started]], [earlier], 1);
    expect(entries.map((e) => e.id)).toEqual(["old", "c2"]);
    expect(shown([[start("c2"), started]], [earlier]).map((e) => e.id)).toEqual(["c2"]);
  });

  it("tells two plans from one request by their ids, and a plan already started still ends a failure", () => {
    const plan = (callId: string, id: string) => ({
      callId,
      name: "start_plan",
      arguments: { asked: "go ahead", plan: id },
    });
    const entries = shown([
      [plan("p1", "pl_a"), { error: "Couldn't start it." }],
      [plan("p2", "pl_b"), started],
    ]);
    expect(ids(entries)).toEqual([
      ["p1", true],
      ["p2", false],
    ]);
    const again = shown([
      [plan("p1", "pl_a"), { error: "Couldn't start it." }],
      [plan("p2", "pl_a"), { result: { alreadyStarted: true } }],
    ]);
    expect(again).toEqual([]);
  });

  it("calls other tools' calls requests of their own: one thread's failed pin stays when another's works", () => {
    const pin = (callId: string, thread: string) => ({
      callId,
      name: "pin_thread",
      arguments: { asked: "pin them", thread, pinned: true },
    });
    const entries = shown([
      [pin("n1", "a"), { error: "Not found." }],
      [pin("n2", "b"), started],
    ]);
    expect(ids(entries)).toEqual([
      ["n1", true],
      ["n2", false],
    ]);
  });

  it("hides a failed answer_thread when a fallback message_thread or send_upcoming_now handles the same thread", () => {
    const target = { environmentId: "aldo-njce6bmhqs", threadId: "c1" };
    const failAnswer: AldoFunctionCall = {
      callId: "a1",
      name: "answer_thread",
      arguments: { thread: "njce6bmhqs", answer: "Approve" },
    };
    const fallbackMessage: AldoFunctionCall = {
      callId: "m1",
      name: "message_thread",
      arguments: { thread: "njce6bmhqs", text: "Approve" },
    };
    const fallbackSendNow: AldoFunctionCall = {
      callId: "s1",
      name: "send_upcoming_now",
      arguments: { id: "r_ans_njce6bmhqs_c1_ask:1" },
    };
    const otherThreadMsg: AldoFunctionCall = {
      callId: "m2",
      name: "message_thread",
      arguments: { thread: "other99999", text: "Hi" },
    };
    expect(
      ids(
        shown([
          [failAnswer, { error: "The request changed. Review what it asks now." }],
          [fallbackMessage, { result: { status: "sent", delivered: true, thread: target } }],
        ]),
      ),
    ).toEqual([["m1", false]]);
    expect(
      ids(
        shown([
          [failAnswer, { error: "The request changed. Review what it asks now." }],
          [fallbackSendNow, { result: { status: "sent", delivered: true, thread: target } }],
        ]),
      ),
    ).toEqual([["s1", false]]);
    expect(
      ids(
        shown([
          [failAnswer, { error: "The request changed." }],
          [
            otherThreadMsg,
            {
              result: {
                status: "sent",
                delivered: true,
                thread: { environmentId: "aldo-other99999", threadId: "c2" },
              },
            },
          ],
        ]),
      ),
    ).toEqual([
      ["a1", true],
      ["m2", false],
    ]);
    expect(
      ids(
        shown([
          [failAnswer, { error: "The request changed." }],
          [fallbackMessage, { error: "Waiting on user." }],
        ]),
      ),
    ).toEqual([
      ["a1", true],
      ["m1", true],
    ]);
    // Different conversation on the same machine must NOT hide the failure on conversation A.
    const failConvA: AldoFunctionCall = {
      callId: "a2",
      name: "answer_thread",
      arguments: { thread: "njce6bmhqs:aaaa1111", answer: "Approve" },
    };
    const okConvB: AldoFunctionCall = {
      callId: "m3",
      name: "message_thread",
      arguments: { thread: "njce6bmhqs:bbbb2222", text: "Hi" },
    };
    expect(
      ids(
        shown([
          [failConvA, { error: "The request changed." }],
          [
            okConvB,
            {
              result: {
                status: "sent",
                delivered: true,
                thread: { environmentId: "aldo-njce6bmhqs", threadId: "bbbb2222-xxxx" },
              },
            },
          ],
        ]),
      ),
    ).toEqual([
      ["a2", true],
      ["m3", false],
    ]);
    // A fallback that returns status: "failed" or "canceled" inside result must NOT hide the earlier failure.
    expect(
      ids(
        shown([
          [failAnswer, { error: "The request changed." }],
          [
            fallbackSendNow,
            {
              result: {
                status: "failed",
                delivered: false,
                error: "machine offline",
                thread: target,
              },
            },
          ],
        ]),
      ),
    ).toEqual([
      ["a1", true],
      ["s1", true],
    ]);
    expect(
      ids(
        shown([
          [failAnswer, { error: "The request changed." }],
          [fallbackSendNow, { result: { status: "canceled", delivered: false, thread: target } }],
        ]),
      ),
    ).toEqual([
      ["a1", true],
      ["s1", true],
    ]);
  });

  describe("a message Aldo refused as new work", () => {
    const tell: AldoFunctionCall = {
      callId: "m1",
      name: "message_thread",
      arguments: { thread: "aaaaaaaaaa", text: "Redo the layout.", asked: "redo the layout" },
    };
    const refusal = {
      error: `That's new work, not part of "Synthetic research", so it wasn't sent. Start it in a new thread…`,
      redirected: true,
    };
    const startLike = (like: string, callId = "c2", extra: Record<string, unknown> = {}) =>
      start(callId, {
        asked: tell.arguments.asked,
        in: "same_as_thread",
        like_thread: like,
        ...extra,
      });

    it("is marked on its line, and only for the message that was refused so", () => {
      expect(actionFor(tell, refusal)).toMatchObject({ failed: true, redirected: true });
      expect(actionFor(tell, { error: refusal.error })?.redirected).toBeUndefined();
      expect(actionFor(start("s"), { ...refusal })?.redirected).toBeUndefined();
      expect(
        actionFor(tell, { result: { status: "queued", delivered: false } })?.redirected,
      ).toBeUndefined();
    });

    it("shows only the thread once it was started in the same workspace, by its ref or its conversation's", () => {
      for (const like of ["aaaaaaaaaa", "aaaaaaaaaa:conv0001"]) {
        expect(
          ids(
            shown([
              [tell, refusal],
              [startLike(like), started],
            ]),
          ),
        ).toEqual([["c2", false]]);
      }
      const withStop = shown([
        [tell, refusal],
        [startLike("aaaaaaaaaa"), started],
        [
          {
            callId: "c3",
            name: "interrupt_thread",
            arguments: { thread: "aaaaaaaaaa", asked: "stop it" },
          },
          { result: { ref: "aaaaaaaaaa" } },
        ],
      ]);
      expect(withStop.map((e) => e.id)).toEqual(["c2", "c3"]);
    });

    it("stays when nothing followed it, or the start was for another thread or elsewhere", () => {
      expect(ids(shown([[tell, refusal]]))).toEqual([["m1", true]]);
      for (const [later, outcome] of [
        [startLike("bbbbbbbbbb"), started],
        [startLike("aaaaaaaaaa", "c2", { asked: "start a separate task" }), started],
        [start("c2", { in: "no_repository" }), started],
        [startLike("aaaaaaaaaa"), { error: "Not run without the user's words.", unasked: true }],
      ] as const) {
        expect(
          shown([
            [tell, refusal],
            [later, outcome],
          ]).map((e) => e.id),
        ).toContain("m1");
      }
    });

    it("shows the final start failure when the replacement thread couldn't be started", () => {
      for (const outcome of [
        { error: "Couldn't reach the repository." },
        { result: { status: "failed", error: "No capacity." } },
        { result: { status: "canceled" } },
      ]) {
        const entries = shown([
          [tell, refusal],
          [startLike("aaaaaaaaaa"), outcome],
        ]);
        expect(ids(entries)).toEqual([["c2", true]]);
      }
      expect(
        ids(
          shown([
            [tell, refusal],
            [startLike("aaaaaaaaaa", "c2"), { error: "No capacity." }],
            [startLike("aaaaaaaaaa", "c3"), started],
          ]),
        ),
      ).toEqual([["c3", false]]);
    });

    it("stays when it wasn't marked: a message that failed another way isn't a step to a thread", () => {
      const failed = {
        result: { status: "failed", delivered: false, error: "The machine is stopped." },
      };
      expect(
        ids(
          shown([
            [tell, failed],
            [startLike("aaaaaaaaaa"), started],
          ]),
        ),
      ).toEqual([
        ["m1", true],
        ["c2", false],
      ]);
      expect(
        ids(
          shown([
            [tell, { error: refusal.error }],
            [startLike("aaaaaaaaaa"), started],
          ]),
        ),
      ).toEqual([
        ["m1", true],
        ["c2", false],
      ]);
    });

    it("is left in an earlier response, once the user has spoken again", () => {
      const earlier = { kind: "action", ...actionFor(tell, refusal)! };
      const entries = shown([[startLike("aaaaaaaaaa"), started]], [earlier, said]);
      expect(entries.map((e) => e.id)).toEqual(["m1", undefined, "c2"]);
    });
  });
});

describe("actionsDone", () => {
  it("grows when a try that worked takes the place of a failed line, which counting lines misses", () => {
    const failed = [{ kind: "message" }, { kind: "action", failed: true }];
    const worked = [{ kind: "message" }, { kind: "action", failed: false }];
    expect(actionsDone(failed)).toBe(1);
    expect(actionsDone(worked)).toBeGreaterThan(actionsDone(failed));
    expect(actionsDone([...failed, { kind: "action", failed: true }])).toBeGreaterThan(
      actionsDone(failed),
    );
  });
});

describe("a call in the conversation", () => {
  const card = (over: Record<string, unknown> = {}) =>
    ({
      kind: "call",
      id: "as_1",
      at: "2026-10-25T18:00:00.000Z",
      state: "summarizing",
      seconds: 90,
      summary: null,
      links: [],
      ...over,
    }) as const;

  it("says how long it ran", () => {
    expect(callLength(20)).toBe("under a minute");
    expect(callLength(380)).toBe("6 min");
    expect(callLength(3600)).toBe("1 hr");
    expect(callLength(3900)).toBe("1 hr 5 min");
  });

  it("leaves its lines and actions to its card", () => {
    expect(onCall({ kind: "message", call: "as_1" })).toBe(true);
    expect(onCall({ kind: "action", call: "as_1" })).toBe(true);
    expect(onCall({ kind: "message" })).toBe(false);
    expect(onCall({ kind: "call", call: "x" })).toBe(false);
  });

  it("links to the threads and pages the call made, once each, by name", () => {
    const open = { environmentId: "aldo-m", threadId: "t1" };
    const links = callLinksFrom(
      [
        { kind: "action", call: "as_1", label: "Started a thread: Move dentist", open },
        { kind: "action", call: "as_1", label: "Messaged a thread", open },
        { kind: "action", call: "as_1", label: "Opened a preview", href: "https://p.example/app" },
        {
          kind: "action",
          call: "as_1",
          label: "Couldn't start a thread",
          failed: true,
          open: { ...open, threadId: "t2" },
        },
        {
          kind: "action",
          call: "as_2",
          label: "Started a thread: Other",
          open: { ...open, threadId: "t3" },
        },
        { kind: "message", call: "as_1" },
      ],
      "as_1",
    );
    expect(links).toEqual([
      { kind: "thread", title: "Messaged a thread", ...open },
      { kind: "page", title: "Opened a preview", url: "https://p.example/app" },
    ]);
  });

  it("replaces a card Aldo has moved on, adds one the page lacks that came later, and changes nothing otherwise", () => {
    const message = {
      kind: "message",
      role: "user",
      text: "Hi",
      at: "2026-10-25T17:00:00.000Z",
    } as const;
    const entries = [message, card()];
    const done = card({ state: "done", summary: "You booked it." });
    const other = card({ id: "as_2", at: "2026-10-25T19:00:00.000Z" });
    const older = card({ id: "as_0", at: "2026-10-24T09:00:00.000Z" });
    expect(withCalls(entries, [done, other, older], "2026-10-25T18:30:00.000Z")).toEqual([
      message,
      done,
      other,
    ]);
    expect(withCalls(entries, [card()], "2026-10-25T18:30:00.000Z")).toBe(entries);
  });
});

it("keeps choice echoes and the next user answer correct across actions, calls and consecutive replies", () => {
  const choices = {
    kind: "choices",
    options: [{ label: "Small", reply: "Use the small plan" }],
  } as const;
  const message = (role: "user" | "assistant", text: string) =>
    ({ kind: "message", role, text, at: "2026-12-02T00:00:00Z" }) as const;
  const first = message("assistant", "Here is the plan.");
  const picker = { ...message("assistant", "Which plan?"), artifacts: [choices] };
  const chosen = message("user", "Use the small plan");
  const attached = { ...chosen, images: ["image.png"] };
  const followup = message("assistant", "The work is running.");
  const next = message("user", "Keep going.");
  const secondPicker = { ...picker };
  const last = { ...followup };
  const entries = [
    first,
    picker,
    { kind: "action" as const },
    { kind: "call" as const },
    chosen,
    secondPicker,
    attached,
    followup,
    next,
    last,
  ];
  const context = conversationMessageContext(entries);
  expect(context.get(first)?.answeredWith).toBe("Use the small plan");
  expect(context.get(chosen)?.suppressChoiceEcho).toBe(true);
  expect(context.get(attached)?.suppressChoiceEcho).toBe(false);
  expect(context.get(next)?.suppressChoiceEcho).toBe(false);
  expect(context.get(followup)?.answeredWith).toBe("Keep going.");
  expect(context.get(last)?.answeredWith).toBeUndefined();
});
