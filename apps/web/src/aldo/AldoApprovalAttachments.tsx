import { ImageIcon, Maximize2Icon } from "lucide-react";
import { useState } from "react";

import type { AldoApproval } from "./homeApi";
import { openAldoShare } from "./shareViewer";
import { FOCUS } from "./surface";

type Attachment = NonNullable<AldoApproval["attachments"]>[number];

function AttachmentThumbnail({ attachment }: { readonly attachment: Attachment }) {
  const [failed, setFailed] = useState(false);
  return (
    <li className="w-40 shrink-0 snap-start sm:w-48">
      <button
        type="button"
        aria-label={`Open ${attachment.title} full screen`}
        className={`${FOCUS} flex w-full flex-col overflow-hidden rounded-lg border border-border bg-background text-start transition-colors hover:bg-muted active:bg-muted`}
        onClick={() =>
          openAldoShare({
            id: /^\/s\/([A-Za-z0-9_-]+)/.exec(attachment.url)?.[1] ?? null,
            url: attachment.url,
            title: attachment.title,
            contentType: attachment.contentType,
            share: null,
            fullScreen: true,
          })
        }
      >
        <span className="relative flex aspect-[4/3] w-full items-center justify-center bg-muted/40">
          {failed ? (
            <span className="flex flex-col items-center gap-2 p-3 text-muted-foreground text-xs">
              <ImageIcon className="size-5" aria-hidden />
              Preview unavailable
            </span>
          ) : (
            <img
              src={attachment.previewUrl}
              alt=""
              loading="lazy"
              className="absolute inset-0 size-full object-contain"
              onError={() => setFailed(true)}
            />
          )}
        </span>
        <span className="flex min-h-11 w-full items-center gap-2 px-3 py-2">
          <span className="min-w-0 flex-1 break-words text-[13px] font-medium leading-4">
            {attachment.title}
          </span>
          <Maximize2Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </span>
      </button>
    </li>
  );
}

export function ApprovalAttachments({ approval }: { readonly approval: AldoApproval }) {
  if (!approval.attachments?.length) return null;
  return (
    <ul
      aria-label="Review attachments"
      className="-mx-1 mt-3 flex snap-x gap-2 overflow-x-auto p-1 [scrollbar-width:thin]"
    >
      {approval.attachments.map((attachment) => (
        <AttachmentThumbnail key={attachment.url} attachment={attachment} />
      ))}
    </ul>
  );
}
