import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  readShareStorageName,
  validShareStorageId,
  viewerPageSrc,
  writeShareStorageFromMessage,
} from "./shareStorage";

function stubLocalStorage(): Map<string, string> {
  const values = new Map<string, string>();
  const localStorage = {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
  };
  vi.stubGlobal("window", { localStorage });
  return values;
}

describe("per-share browser storage for sandboxed HTML pages", () => {
  const ID = "z__bzMKb7Fb7P2rxN2GpXQ";
  let store: Map<string, string>;

  beforeEach(() => {
    store = stubLocalStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("marks HTML share URLs with ?in=viewer while leaving non-HTML shares untouched", () => {
    expect(viewerPageSrc(`/s/${ID}`, ID, "text/html")).toBe(`/s/${ID}?in=viewer`);
    expect(viewerPageSrc(`https://aldo.computer/s/${ID}`, ID, "text/html; charset=utf-8")).toBe(
      `/s/${ID}?in=viewer`,
    );
    expect(viewerPageSrc(`/s/${ID}`, ID, "text/markdown")).toBe(`/s/${ID}`);
    expect(viewerPageSrc("/demo/a_1234567890ab/file", null, "text/html")).toBe(
      "/demo/a_1234567890ab/file",
    );
    expect(validShareStorageId("../bad")).toBeNull();
  });

  it("persists validated postMessage state per share and hydrates iframe.name", () => {
    expect(readShareStorageName(ID)).toBeUndefined();
    const state = { "orzo-shopping-checks": '{"a1":true,"b3":true}' };
    expect(writeShareStorageFromMessage(ID, { type: "aldo:share-storage", state })).toBe(true);
    expect(store.get(`aldo:share-storage:${ID}`)).toBe(JSON.stringify(state));
    expect(readShareStorageName(ID)).toBe(`aldo:ls:1:${JSON.stringify(state)}`);

    // Clearing all keys removes the share's localStorage entry.
    expect(writeShareStorageFromMessage(ID, { type: "aldo:share-storage", state: {} })).toBe(true);
    expect(store.has(`aldo:share-storage:${ID}`)).toBe(false);
    expect(readShareStorageName(ID)).toBeUndefined();
  });

  it("rejects malformed, oversized, or forbidden-key messages", () => {
    expect(writeShareStorageFromMessage(ID, { type: "other", state: { a: "1" } })).toBe(false);
    expect(writeShareStorageFromMessage(ID, { type: "aldo:share-storage", state: ["a"] })).toBe(
      false,
    );
    expect(
      writeShareStorageFromMessage(ID, { type: "aldo:share-storage", state: { k: 123 } }),
    ).toBe(false);
    expect(
      writeShareStorageFromMessage(ID, {
        type: "aldo:share-storage",
        state: JSON.parse('{"__proto__":"bad"}'),
      }),
    ).toBe(false);
    expect(
      writeShareStorageFromMessage(ID, {
        type: "aldo:share-storage",
        state: { big: "x".repeat(20_000) },
      }),
    ).toBe(false);
    expect(store.size).toBe(0);
  });
});
