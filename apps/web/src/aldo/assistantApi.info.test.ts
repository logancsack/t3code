import { afterEach, expect, it, vi } from "vite-plus/test";

import { aldoAssistantInfo } from "./assistantApi";

afterEach(() => {
  vi.unstubAllGlobals();
});

const answer = (body: string, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status })),
  );

it("has the assistant when Aldo answers with its tools", async () => {
  answer(JSON.stringify({ tools: [], images: null, files: { max: 4, maxBytes: 10 } }));
  await expect(aldoAssistantInfo()).resolves.toEqual({
    available: true,
    images: null,
    files: { max: 4, maxBytes: 10 },
  });
});

it("has none on an older Aldo, which answers with the web client's page", async () => {
  answer("<!doctype html><html></html>");
  await expect(aldoAssistantInfo()).resolves.toEqual({
    available: false,
    images: null,
    files: null,
  });
});

it("rejects, so it's asked again, when the request fails rather than answers", async () => {
  answer("Service Unavailable", 503);
  await expect(aldoAssistantInfo()).rejects.toThrow();
  answer(JSON.stringify({ error: "Sign in to continue." }), 401);
  await expect(aldoAssistantInfo()).rejects.toThrow();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
  );
  await expect(aldoAssistantInfo()).rejects.toThrow("Failed to fetch");
});
