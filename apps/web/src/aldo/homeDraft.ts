import { useCallback, useRef, useState, type SetStateAction } from "react";

import { aldoWho } from "./who";

let draft: { who: string; text: string } | null = null;

function saved(who: string | null): string {
  if (!who || draft?.who !== who) draft = null;
  return draft?.text ?? "";
}

/** An unsent Home draft lasts for this document and this account only. */
export function useAldoHomeDraft() {
  const [owner] = useState(aldoWho);
  const [text, renderText] = useState(() => saved(owner));
  const current = useRef(text);
  const setText = useCallback(
    (update: SetStateAction<string>) => {
      const who = aldoWho();
      if (who !== owner) {
        saved(who);
        current.current = "";
        renderText("");
        return;
      }
      const previous = current.current;
      const next = typeof update === "function" ? update(previous) : update;
      current.current = next;
      renderText(next);
      // A delayed send from an old composer must not erase a newer draft.
      if (owner && (!draft || (draft.who === owner && draft.text === previous))) {
        draft = { who: owner, text: next };
      }
    },
    [owner],
  );

  return [aldoWho() === owner ? text : "", setText] as const;
}
