import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";

import { aldoWho } from "./who";

const KEY = "aldo:home:draft";
const KEEP_MS = 30 * 60_000;
let draft: { who: string; text: string } | null = null;

// The client cannot identify arbitrary vault values. Obvious credentials stay in memory only.
function canKeep(text: string): boolean {
  return (
    text.length <= 32_000 &&
    !/\b(?:password|passwd|passphrase|api[ _-]?key|access[ _-]?token|refresh[ _-]?token|client[ _-]?secret|bearer|private[ _-]?key|vault)\b|-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-|ghp_|github_pat_|AKIA)[A-Za-z0-9_-]{12,}|[A-Za-z0-9+/=_-]{64,}/i.test(
      text,
    )
  );
}

export function clearAldoHomeDraft(): void {
  draft = null;
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* Private mode. */
  }
}

function kept(who: string | null): string | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as unknown;
    if (
      value &&
      typeof value === "object" &&
      "who" in value &&
      value.who === who &&
      who &&
      "text" in value &&
      typeof value.text === "string" &&
      canKeep(value.text) &&
      "until" in value &&
      typeof value.until === "number" &&
      value.until > Date.now()
    )
      return value.text;
    if (value) draft = null;
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* Private mode or malformed storage. */
  }
  return null;
}

function saved(who: string | null): string {
  const text = kept(who);
  if (!who || draft?.who !== who) draft = null;
  if (text !== null && who) draft = { who, text };
  return draft?.text ?? "";
}

function keep(who: string | null, text: string): boolean {
  try {
    if (!who || !text.trim() || !canKeep(text)) {
      window.sessionStorage.removeItem(KEY);
      return false;
    }
    window.sessionStorage.setItem(KEY, JSON.stringify({ who, text, until: Date.now() + KEEP_MS }));
    return true;
  } catch {
    return false;
  }
}

/** Text only, bound to this account and tab. Attachments are never stored here. */
export function useAldoHomeDraft() {
  const [owner] = useState(aldoWho);
  const [text, renderText] = useState(() => saved(owner));
  const [stored, renderStored] = useState(() => kept(owner) !== null);
  const current = useRef(text);
  useEffect(() => {
    const checkOwner = () => {
      if (aldoWho() === owner) return;
      saved(aldoWho());
      current.current = "";
      renderText("");
      renderStored(false);
    };
    window.addEventListener("focus", checkOwner);
    window.addEventListener("pagehide", checkOwner);
    return () => {
      window.removeEventListener("focus", checkOwner);
      window.removeEventListener("pagehide", checkOwner);
    };
  }, [owner]);
  const setText = useCallback(
    (update: SetStateAction<string>) => {
      const who = aldoWho();
      if (who !== owner) {
        saved(who);
        current.current = "";
        renderText("");
        renderStored(false);
        return;
      }
      const previous = current.current;
      const next = typeof update === "function" ? update(previous) : update;
      current.current = next;
      renderText(next);
      if (owner && (!draft || (draft.who === owner && draft.text === previous))) {
        draft = { who: owner, text: next };
        renderStored(keep(owner, next));
      }
    },
    [owner],
  );
  return [aldoWho() === owner ? text : "", setText, stored] as const;
}
