import { APP_BASE_NAME, APP_IS_ALDO } from "../../branding";
import { AldoMark } from "../../aldo/AldoMark";
import { T3Wordmark } from "../T3Wordmark";
import { cn } from "../../lib/utils";
import { observeResize } from "../../lib/observeResize";

export function SidebarBrandWidthProbe({
  isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex gap-1">
        <SidebarBrandMark onBackdrop={false} />
        {isElectron ? <div className="w-[calc(2*var(--workspace-titlebar-control-size))]" /> : null}
      </div>
    </div>
  );
}

export function SidebarBrandMark({ onBackdrop }: { onBackdrop: boolean }) {
  if (APP_IS_ALDO) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1">
        <AldoMark className="h-3 w-auto shrink-0" />
        <span className="-translate-y-px truncate text-sm font-semibold tracking-tight">
          {APP_BASE_NAME}
        </span>
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 items-baseline gap-1 text-sm font-medium tracking-tight">
      <T3Wordmark aria-label="T3" className="h-[1cap] w-auto shrink-0" />
      <span
        className={cn(
          "truncate [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1",
          onBackdrop ? "text-white/70" : "text-muted-foreground",
        )}
      >
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
        {"Code"}
      </span>
    </span>
  );
}
