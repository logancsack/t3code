import { useState, type RefObject } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { api, threadIdForEnvironment } from "./api";

export const aldoLegacyContinuationLabel = "Start a follow-up with another model";

export function AldoLegacyContinuation(props: {
  environmentId: string;
  threadId: string;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
  providers: ReadonlyArray<{ id: "opencode" | "antigravity"; label: string }>;
}) {
  const [copyFiles, setCopyFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async (provider: (typeof props.providers)[number]["id"]) => {
    setBusy(true);
    setError(null);
    try {
      const { link } = await api<{ link: string }>(
        `/api/environments/${threadIdForEnvironment(props.environmentId)}/actions`,
        {
          method: "POST",
          body: JSON.stringify({
            action: "continue_on_new_machine",
            t3ThreadId: props.threadId,
            provider,
            copyFiles,
          }),
        },
      );
      if (!link?.startsWith("/aldo-")) throw new Error("The new conversation couldn’t be opened.");
      window.location.assign(link);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn't start the follow-up. Try again.");
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next && !busy) props.onClose();
      }}
    >
      <DialogPopup finalFocus={props.returnFocus}>
        <DialogHeader>
          <DialogTitle>{aldoLegacyContinuationLabel}</DialogTitle>
          <DialogDescription>
            This thread’s computer uses an older version of Aldo. Start a separate thread on a new
            computer with a connected model. The new agent will read this conversation before
            continuing.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={copyFiles}
              onChange={(event) => setCopyFiles(event.target.checked)}
            />{" "}
            Bring the workspace files the thread needs
          </label>
          <div className="flex flex-wrap gap-2">
            {props.providers.map(({ id, label }) => (
              <Button
                key={id}
                disabled={busy}
                size="sm"
                variant="outline"
                onClick={() => void start(id)}
              >
                Use {label}
              </Button>
            ))}
          </div>
          {busy ? (
            <p role="status" className="text-sm">
              Starting a new thread…
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
