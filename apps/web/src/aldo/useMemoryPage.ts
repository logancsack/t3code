import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AldoMemoryPage, AldoMemoryQuery } from "./assistantApi";

/** Keep search results bounded and discard reads from a previous view or search. */
export function useMemoryPage<
  T extends { readonly id: string; readonly kind?: string; readonly title: string },
>(
  read: (query: AldoMemoryQuery) => Promise<AldoMemoryPage<T>>,
  view: AldoMemoryQuery["view"],
  q: string,
  taskType?: string | null,
) {
  const [items, setItems] = useState<T[] | null>(null);
  const [more, setMore] = useState(false);
  const [modern, setModern] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const generation = useRef(0);
  const nextOffset = useRef(0);
  const query = useMemo(
    () => ({ view, q, taskType: taskType ?? null, read }),
    [read, view, q, taskType],
  );
  const activeQuery = useRef(query);
  const drafts = useRef(new Set<string>());
  const outsidePage = useRef(new Set<string>());
  const retainDraft = useCallback((id: string) => {
    const owner = activeQuery.current;
    drafts.current.add(id);
    return () => {
      if (activeQuery.current !== owner) return;
      drafts.current.delete(id);
      if (outsidePage.current.delete(id))
        setItems((previous) => previous?.filter((item) => item.id !== id) ?? null);
    };
  }, []);
  const load = useCallback(
    async (offset: number, refresh = false) => {
      // A save can finish after its editor's search has been replaced.
      if (activeQuery.current !== query) return;
      const ticket = ++generation.current;
      const refreshUntil = refresh ? nextOffset.current : 0;
      setLoading(true);
      setError(null);
      try {
        const incoming = new Map<string, T>();
        let cursor = offset;
        let result: AldoMemoryPage<T>;
        do {
          result = await query.read({
            view: query.view,
            q: query.q,
            taskType: query.taskType,
            offset: cursor,
          });
          if (activeQuery.current !== query || ticket !== generation.current) return;
          const supported = typeof result.more === "boolean";
          const visible = supported
            ? result.items
            : query.view === "archived"
              ? []
              : result.items.filter(
                  (item) =>
                    item.kind === "profile" ||
                    JSON.stringify(item).toLowerCase().includes(query.q.toLowerCase()),
                );
          for (const item of visible) incoming.set(item.id, item);
          const next =
            result.nextOffset ??
            cursor + result.items.filter((item) => item.kind !== "profile").length;
          if (next <= cursor) break;
          cursor = next;
        } while (result.more === true && cursor < refreshUntil);
        setModern(typeof result.more === "boolean");
        setMore(result.more === true);
        nextOffset.current = cursor;
        // Commit the whole refreshed range together, preserving mounted editors
        // when other changes move their rows beyond the pages already loaded.
        setItems((previous) => {
          const combined = new Map(offset ? previous?.map((item) => [item.id, item]) : []);
          for (const [id, item] of incoming) {
            combined.set(id, item);
            outsidePage.current.delete(id);
          }
          if (!offset) {
            outsidePage.current.clear();
            for (const item of previous ?? []) {
              if (drafts.current.has(item.id) && !combined.has(item.id)) {
                combined.set(item.id, item);
                outsidePage.current.add(item.id);
              }
            }
          }
          return [...combined.values()];
        });
      } catch (cause) {
        if (activeQuery.current === query && ticket === generation.current) setError(cause);
      } finally {
        if (activeQuery.current === query && ticket === generation.current) setLoading(false);
      }
    },
    [query],
  );
  useEffect(() => {
    activeQuery.current = query;
    nextOffset.current = 0;
    drafts.current.clear();
    outsidePage.current.clear();
    setItems(null);
    void load(0);
    return () => {
      generation.current++;
    };
  }, [load, query]);
  return {
    items,
    more,
    modern,
    loading,
    error,
    retainDraft,
    isCurrent: () => activeQuery.current === query,
    reload: () => load(0, true),
    loadMore: () => load(nextOffset.current),
  };
}
