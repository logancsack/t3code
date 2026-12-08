// Per-share browser storage for sandboxed HTML pages embedded in Aldo.
// Pages served from /s/<id> stay on an opaque origin (no `allow-same-origin`),
// so native `localStorage` throws SecurityError. AldoShareViewer and PageCard
// hydrate initial state synchronously via `iframe.name`, and AldoShareViewer
// persists validated `postMessage` updates under a capped, per-share key.

import { useSyncExternalStore } from "react";

const SHARE_ID = /^[A-Za-z0-9_-]{16,32}$/;
const STORAGE_PREFIX = "aldo:share-storage:";
const WINDOW_NAME_PREFIX = "aldo:ls:1:";
const MESSAGE_TYPE = "aldo:share-storage";
const MAX_KEYS = 64;
const MAX_CHARS = 16_384;
const MAX_SHARES = 50;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Valid Aldo share id, or null when the item isn't a `/s/<id>` share. */
export function validShareStorageId(id: string | null): string | null {
  return id && SHARE_ID.test(id) ? id : null;
}

/** Iframe URL for AldoShareViewer: marks HTML shares with `?in=viewer` while keeping downloads clean. */
export function viewerPageSrc(url: string, id: string | null, contentType: string): string {
  const validId = validShareStorageId(id);
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (validId && mime === "text/html") return `/s/${validId}?in=viewer`;
  return url;
}

/** Initial `iframe.name` carrying a share's persisted storage map, or undefined when empty. */
export function readShareStorageName(id: string | null): string | undefined {
  const validId = validShareStorageId(id);
  if (!validId || typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${validId}`);
    if (!raw || raw.length > MAX_CHARS) return undefined;
    return `${WINDOW_NAME_PREFIX}${raw}`;
  } catch {
    return undefined;
  }
}

/** Validates and stores a `postMessage` state payload for one share id. */
export function writeShareStorageFromMessage(id: string, data: unknown): boolean {
  const validId = validShareStorageId(id);
  if (!validId || typeof window === "undefined") return false;
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const payload = data as { type?: unknown; state?: unknown };
  if (payload.type !== MESSAGE_TYPE) return false;
  if (!payload.state || typeof payload.state !== "object" || Array.isArray(payload.state)) {
    return false;
  }
  const rawState = payload.state as Record<string, unknown>;
  const entries = Object.entries(rawState);
  if (entries.length > MAX_KEYS) return false;
  const clean: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (FORBIDDEN_KEYS.has(key) || typeof value !== "string") return false;
    clean[key] = value;
  }
  const storageKey = `${STORAGE_PREFIX}${validId}`;
  try {
    if (Object.keys(clean).length === 0) {
      window.localStorage.removeItem(storageKey);
      return true;
    }
    const json = JSON.stringify(clean);
    if (json.length > MAX_CHARS) return false;
    if (window.localStorage.getItem(storageKey) === null) {
      const existing: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k?.startsWith(STORAGE_PREFIX)) existing.push(k);
      }
      if (existing.length >= MAX_SHARES && existing[0]) {
        window.localStorage.removeItem(existing[0]);
      }
    }
    window.localStorage.setItem(storageKey, json);
    return true;
  } catch {
    return false;
  }
}

/** Notifies inline Home page cards to refresh their preview after the viewer saves state. */
export function notifyShareStorageChanged(): void {
  for (const listener of listeners) listener();
}

export function useShareStorageName(id: string | null): string | undefined {
  const validId = validShareStorageId(id);
  return useSyncExternalStore(
    subscribe,
    () => readShareStorageName(validId),
    () => undefined,
  );
}
