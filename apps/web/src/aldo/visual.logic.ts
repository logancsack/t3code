// The visual answers Aldo's messages can carry besides charts and tables
// (Aldo's src/lib/assistant/show.ts): one figure that is the answer (`stat`),
// steps or places in order with their facts and photos (`timeline`), and the
// pages an answer rests on (`sources`). Read defensively, like the rest
// (artifacts.logic.ts): what doesn't parse is left out, and every address is
// one a page may link to.

/** One figure that is the answer: "326", "of 650". */
export interface AldoStatArtifact {
  readonly kind: "stat";
  readonly title: string;
  readonly value: string;
  readonly detail?: string;
}

/** A photo from the web, loaded through Aldo (`/api/assistant/web-image/<token>`) and credited to the page it came from. */
export interface AldoWebImage {
  readonly kind: "web_image";
  readonly title: string;
  readonly url: string;
  readonly sourceUrl: string;
}

export interface AldoTimelineItem {
  readonly title: string;
  readonly when?: string;
  readonly detail?: string;
  readonly rating?: string;
  readonly hours?: string;
  readonly mapUrl?: string;
  readonly photo?: AldoWebImage;
}

export interface AldoTimelineArtifact {
  readonly kind: "timeline";
  readonly title: string;
  readonly items: ReadonlyArray<AldoTimelineItem>;
}

export interface AldoSourceLink {
  readonly label: string;
  readonly url: string;
}

export interface AldoSourcesArtifact {
  readonly kind: "sources";
  readonly title: string;
  readonly links: ReadonlyArray<AldoSourceLink>;
}

export type AldoVisualArtifact = AldoStatArtifact | AldoTimelineArtifact | AldoSourcesArtifact;

const MAX_ITEMS = 12;
const MAX_LINKS = 12;
const WEB_IMAGE_PATH = /^\/api\/assistant\/web-image\/[A-Za-z0-9_-]{8,200}$/;

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const optional = (key: string, value: string) => (value ? { [key]: value } : {});

/** A page address a person may be sent to: http(s) only, never a script. */
function webUrl(value: unknown): string | null {
  const raw = text(value, 2048);
  if (!raw || /\s/.test(raw) || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
}

function photoOf(value: unknown): AldoWebImage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const p = value as Record<string, unknown>;
  const url = typeof p.url === "string" ? p.url : "";
  const sourceUrl = webUrl(p.sourceUrl);
  if (p.kind !== "web_image" || !WEB_IMAGE_PATH.test(url) || !sourceUrl) return undefined;
  return { kind: "web_image", title: text(p.title, 160), url, sourceUrl };
}

function itemOf(value: unknown): AldoTimelineItem | null {
  if (!value || typeof value !== "object") return null;
  const i = value as Record<string, unknown>;
  const title = text(i.title, 120);
  if (!title) return null;
  const mapUrl = webUrl(i.mapUrl);
  const photo = photoOf(i.photo);
  return {
    title,
    ...optional("when", text(i.when, 60)),
    ...optional("detail", text(i.detail, 280)),
    ...optional("rating", text(i.rating, 40)),
    ...optional("hours", text(i.hours, 80)),
    ...(mapUrl ? { mapUrl } : {}),
    ...(photo ? { photo } : {}),
  };
}

/** A visual answer as this page draws it, or null for what isn't one (or is too empty to show). */
export function visualArtifactOf(a: Record<string, unknown>): AldoVisualArtifact | null {
  if (a.kind === "stat") {
    const value = text(a.value, 40);
    const title = text(a.title, 120);
    if (!value || !title) return null;
    return { kind: "stat", title, value, ...optional("detail", text(a.detail, 200)) };
  }
  if (a.kind === "timeline") {
    const items = Array.isArray(a.items)
      ? a.items.flatMap((i: unknown) => itemOf(i) ?? []).slice(0, MAX_ITEMS)
      : [];
    return items.length > 0 ? { kind: "timeline", title: text(a.title, 120), items } : null;
  }
  if (a.kind === "sources") {
    const links = Array.isArray(a.links)
      ? a.links
          .flatMap((l: unknown): AldoSourceLink[] => {
            const { label, url } = (l ?? {}) as Record<string, unknown>;
            const href = webUrl(url);
            return href ? [{ label: text(label, 100) || new URL(href).host, url: href }] : [];
          })
          .slice(0, MAX_LINKS)
      : [];
    return links.length > 0
      ? { kind: "sources", title: text(a.title, 120) || "Sources", links }
      : null;
  }
  return null;
}

/** A page's host without "www.", for crediting a photo or a source. */
export function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host.replace(/^www\./, "") : "";
}
