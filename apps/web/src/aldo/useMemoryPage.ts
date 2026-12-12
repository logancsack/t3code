import { useCallback, useEffect, useRef, useState } from "react";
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
  const load = useCallback(
    async (offset: number) => {
      const ticket = ++generation.current;
      setLoading(true);
      setError(null);
      try {
        const result = await read({ view, q, taskType: taskType ?? null, offset });
        if (ticket !== generation.current) return;
        const supported = typeof result.more === "boolean";
        setModern(supported);
        setMore(result.more === true);
        nextOffset.current =
          result.nextOffset ??
          offset + result.items.filter((item) => item.kind !== "profile").length;
        // Older servers ignore search parameters and return their whole active list.
        const incoming = supported
          ? result.items
          : view === "archived"
            ? []
            : result.items.filter(
                (item) =>
                  item.kind === "profile" ||
                  JSON.stringify(item).toLowerCase().includes(q.toLowerCase()),
              );
        setItems((previous) =>
          offset
            ? [
                ...(previous ?? []),
                ...incoming.filter((item) => !previous?.some((p) => p.id === item.id)),
              ]
            : incoming,
        );
      } catch (cause) {
        if (ticket === generation.current) setError(cause);
      } finally {
        if (ticket === generation.current) setLoading(false);
      }
    },
    [read, view, q, taskType],
  );
  useEffect(() => {
    setItems(null);
    void load(0);
    return () => {
      generation.current++;
    };
  }, [load]);
  return {
    items,
    more,
    modern,
    loading,
    error,
    reload: () => load(0),
    loadMore: () => load(nextOffset.current),
  };
}
