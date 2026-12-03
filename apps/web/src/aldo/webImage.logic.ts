/** A Home photo loaded through Aldo and credited to the page it came from. */
export interface AldoWebImageArtifact {
  readonly kind: "web_image";
  readonly title: string;
  readonly url: string;
  readonly sourceUrl: string;
}

const WEB_IMAGE_PATH = /^\/api\/assistant\/web-image\/[A-Za-z0-9_-][A-Za-z0-9_.~-]*$/;

export function webImageOf(value: unknown): AldoWebImageArtifact | null {
  if (!value || typeof value !== "object") return null;
  const a = value as Record<string, unknown>;
  if (a.kind !== "web_image") return null;
  if (typeof a.url !== "string" || !WEB_IMAGE_PATH.test(a.url)) return null;
  const title = typeof a.title === "string" ? a.title.trim() : "";
  if (!title || typeof a.sourceUrl !== "string" || !/^https:\/\//i.test(a.sourceUrl)) return null;
  if (!URL.canParse(a.sourceUrl)) return null;
  const source = new URL(a.sourceUrl);
  if (source.username || source.password) return null;
  return { kind: "web_image", title, url: a.url, sourceUrl: source.href };
}
