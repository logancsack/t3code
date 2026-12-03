// The visual answers under a message of Aldo's (visual.logic.ts): one figure, steps or places in
// order with their photos, and the pages an answer rests on. Flat cards on the conversation's own
// surface and type, narrow-first: a phone reads each top to bottom, and a wide screen only makes
// the card as wide as the conversation.

import { ArrowUpRightIcon, ClockIcon, MapPinIcon, StarIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../lib/utils";
import { FOCUS, SURFACE } from "./surface";
import {
  hostOf,
  type AldoSourcesArtifact,
  type AldoStatArtifact,
  type AldoTimelineArtifact,
  type AldoTimelineItem,
} from "./visual.logic";
import type { AldoWebImageArtifact } from "./webImage.logic";

const CARD = cn(SURFACE, "flex w-full min-w-0 max-w-full flex-col gap-3 p-4");
/** A quiet link: a thumb's height on a touchscreen, a line's on a pointer. */
const LINK = cn(
  FOCUS,
  "inline-flex min-h-6 items-center gap-1 rounded-md text-[13px] leading-4 underline decoration-foreground/25 underline-offset-4 hover:text-foreground hover:decoration-foreground pointer-coarse:min-h-11",
);

/** One figure that is the answer, big, with what it is and what it's of. */
export function StatCard(props: { readonly stat: AldoStatArtifact }) {
  const { stat } = props;
  return (
    <section data-aldo-stat="" className={CARD}>
      <h3 className="font-medium text-[13px] text-muted-foreground leading-4">{stat.title}</h3>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="min-w-0 break-words font-semibold text-[40px] text-foreground tabular-nums leading-[44px] tracking-tight">
          {stat.value}
        </span>
        {stat.detail ? (
          <span className="text-[15px] text-muted-foreground leading-5">{stat.detail}</span>
        ) : null}
      </p>
    </section>
  );
}

/** A photo from the web and a source link that also works if the image can't load. */
function Photo(props: { readonly photo: AldoWebImageArtifact }) {
  const { photo } = props;
  const [failed, setFailed] = useState(false);
  const host = hostOf(photo.sourceUrl);
  return (
    <figure className="m-0 flex min-w-0 max-w-full flex-col gap-1 sm:max-w-sm">
      {!failed ? (
        <img
          src={photo.url}
          alt={photo.title}
          width={640}
          height={400}
          loading="lazy"
          decoding="async"
          draggable={false}
          // An edge of its own, so a pale photo doesn't fade into the card.
          className="aspect-[8/5] w-full rounded-xl bg-muted object-cover outline-1 outline-foreground/[0.08] -outline-offset-1 dark:outline-white/[0.08]"
          onError={() => setFailed(true)}
        />
      ) : null}
      <figcaption className="min-w-0 text-[12px] text-muted-foreground leading-4">
        <a
          href={photo.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            FOCUS,
            "inline-flex max-w-full items-center rounded-sm hover:text-foreground",
          )}
        >
          <span className="truncate">
            {failed ? "View photo at source" : host ? `Photo: ${host}` : "Photo source"}
          </span>
        </a>
      </figcaption>
    </figure>
  );
}

function Step(props: { readonly item: AldoTimelineItem; readonly last: boolean }) {
  const { item } = props;
  const facts = [
    item.rating ? { Icon: StarIcon, text: item.rating, label: "Rating" } : null,
    item.hours ? { Icon: ClockIcon, text: item.hours, label: "Hours" } : null,
  ].filter((fact) => fact !== null);
  return (
    <li className="relative flex min-w-0 gap-3">
      {/* The rail: a dot at each step, and a line down to the next. */}
      <span aria-hidden className="relative flex w-3 shrink-0 justify-center">
        <span className="z-10 mt-[7px] size-2.5 rounded-full border-2 border-foreground/70 bg-card" />
        {props.last ? null : (
          <span className="absolute top-5 -bottom-3 w-px bg-foreground/15 dark:bg-white/15" />
        )}
      </span>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-1.5", props.last ? "" : "pb-4")}>
        <div className="flex min-w-0 flex-col gap-0.5">
          {item.when ? (
            <p className="text-[13px] text-muted-foreground tabular-nums leading-4">{item.when}</p>
          ) : null}
          <h4 className="break-words font-medium text-[15px] text-foreground leading-5">
            {item.title}
          </h4>
        </div>
        {item.detail ? (
          <p className="break-words text-[14px] text-muted-foreground leading-5">{item.detail}</p>
        ) : null}
        {facts.length > 0 || item.mapUrl ? (
          <ul className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted-foreground">
            {facts.map(({ Icon, text, label }) => (
              <li key={label} className="flex min-w-0 items-center gap-1">
                <Icon aria-hidden className="size-3.5 shrink-0" />
                <span className="sr-only">{label}: </span>
                <span className="min-w-0 break-words">{text}</span>
              </li>
            ))}
            {item.mapUrl ? (
              <li>
                <a href={item.mapUrl} target="_blank" rel="noopener noreferrer" className={LINK}>
                  <MapPinIcon aria-hidden className="size-3.5 shrink-0" />
                  Map
                  <span className="sr-only"> of {item.title}</span>
                </a>
              </li>
            ) : null}
          </ul>
        ) : null}
        {item.photo ? <Photo photo={item.photo} /> : null}
      </div>
    </li>
  );
}

/** Steps or places in the order to take them: when, what, its facts, a map and a photo. */
export function TimelineCard(props: { readonly timeline: AldoTimelineArtifact }) {
  const { timeline } = props;
  return (
    <section data-aldo-timeline="" className={CARD}>
      {timeline.title ? (
        <h3 className="font-medium text-[15px] text-foreground leading-5">{timeline.title}</h3>
      ) : null}
      <ol className="flex min-w-0 flex-col">
        {timeline.items.map((item, i) => (
          // oxlint-disable-next-line react/no-array-index-key -- Steps are fixed once said, and may share a name.
          <Step key={i} item={item} last={i === timeline.items.length - 1} />
        ))}
      </ol>
    </section>
  );
}

/** The pages an answer rests on, as rows to tap: what each is, and where it's from. */
export function SourcesCard(props: { readonly sources: AldoSourcesArtifact }) {
  const { sources } = props;
  return (
    <section data-aldo-sources-card="" aria-label={sources.title} className={cn(CARD, "gap-1")}>
      <h3 className="font-medium text-[13px] text-muted-foreground leading-4">{sources.title}</h3>
      <ul className="flex min-w-0 flex-col">
        {sources.links.map((link) => (
          <li
            key={link.url}
            className="min-w-0 border-foreground/[0.07] border-t first:border-t-0 dark:border-white/[0.08]"
          >
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                FOCUS,
                "-mx-1 flex min-h-11 min-w-0 items-center gap-3 rounded-lg px-1 py-2 text-foreground hover:bg-foreground/[0.04] dark:hover:bg-white/[0.05]",
              )}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="break-words font-medium text-[14px] leading-5">{link.label}</span>
                <span className="truncate text-[12px] text-muted-foreground leading-4">
                  {hostOf(link.url)}
                </span>
              </span>
              <ArrowUpRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
