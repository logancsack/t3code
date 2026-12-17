// Home is a conversation, with optional ideas while it is empty. Account
// preferences and navigation stay in Settings and never block the composer.

import { FolderGit2Icon, SparklesIcon, SquarePenIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SidebarInset } from "../components/ui/sidebar";
import { cn } from "~/lib/utils";
import { useAldoAccounts } from "./useAldoAccounts";
import { AldoMobileAccountButton } from "./AldoAccountMenu";
import { AldoConversationPage } from "./AldoConversationPage";
import { AldoSimpleTabs } from "./AldoSimpleRail";
import { AldoWelcome } from "./AldoWelcome";
import {
  loadAldoConversation,
  seedAldoComposer,
  sendText,
  useAldoAssistant,
} from "./assistantSession";
import {
  aldoSupportsGeneralThreads,
  aldoSupportsProjects,
  subscribeAldoEnvironments,
} from "./directory";
import { useAldoFirstViewHold } from "./firstView";
import { useAldoHomeRead } from "./homeFeed";
import { HOST_KINDS, openAldoRepositoryPicker } from "./AldoRepositoryPicker";
import { useStartAldoThread } from "./newThread";
import { ICON_BUTTON } from "./surface";
import { AldoPlacePicker } from "./AldoPlacePicker";
import { forgetAldoRepositories } from "./places";
import { startAldoSandbox } from "./threads";
import { useAfterPaint } from "../hooks/useAfterPaint";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { chipPrompt, composerChips, healthIssues, repoChips } from "./home.logic";
import { loadAldoBrief } from "./briefFeed";
import { setAldoUnderTheHood, useAldoSimple, useAldoUnderTheHood } from "./simpleMode";
import { useIsMobile } from "../hooks/useMediaQuery";

const LAST_SEEN_KEY = "aldo:home:seen";
const AldoUnderTheHood = lazy(() =>
  import("./AldoUnderTheHood").then((m) => ({ default: m.AldoUnderTheHood })),
);
const AldoSimpleNeedsYou = lazy(() =>
  import("./AldoSimplePlaces").then((m) => ({ default: m.AldoSimpleNeedsYou })),
);
const AldoSimpleLibrary = lazy(() =>
  import("./AldoSimplePlaces").then((m) => ({ default: m.AldoSimpleLibrary })),
);
const placeLoading = (
  <SidebarInset className="h-dvh bg-background">
    <p role="status" className="m-auto text-sm text-muted-foreground">
      Loading…
    </p>
  </SidebarInset>
);
/** Shows "now" moving: elapsed times tick without a fetch. */
const TICK_MS = 30_000;

/** When the user last looked at the home screen, for what's new since; recorded as they leave. */
function useLastSeen(): string | null {
  const [lastSeen] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(LAST_SEEN_KEY);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    const record = () => {
      try {
        window.localStorage.setItem(LAST_SEEN_KEY, new Date().toISOString());
      } catch {
        // Private mode: nothing is new next time.
      }
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") record();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", record);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", record);
      record();
    };
  }, []);
  return lastSeen;
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/**
 * The home screen. Coming home renders it once the click or key that came has
 * painted, so the sidebar answers at once: an empty frame, then the page.
 */
export function AldoHome() {
  // Start history before the deferred home render and its other account reads.
  // The session keeps loaded messages when returning from a thread.
  useEffect(() => {
    void loadAldoConversation();
  }, []);
  const ready = useAfterPaint(true, false);
  if (!ready) return <SidebarInset className="h-dvh bg-background" aria-busy />;
  return <AldoHomeContent />;
}

function AldoHomeContent() {
  const { accounts, error: accountsError } = useAldoAccounts();
  const { home, supported, error } = useAldoHomeRead();
  const mobile = useIsMobile();
  // Simple mode's place, which shows in place of the conversation.
  const simplePlace = useAldoSimple((s) => (s.on ? s.place : null));
  // What runs under the conversation, opened from Aldo's status; it closes once
  // the home screen is left, or simple mode goes to another place.
  const underTheHood = useAldoUnderTheHood((s) => s.open);
  useEffect(() => () => setAldoUnderTheHood(false), []);
  useEffect(() => {
    if (simplePlace !== null && simplePlace !== "aldo") setAldoUnderTheHood(false);
  }, [simplePlace]);
  const lastSeen = useLastSeen();
  const now = useNow();

  // The day's first look at the home screen makes Aldo's brief;
  // a page left open overnight has the new day's when it's looked at again.
  useEffect(() => {
    void loadAldoBrief();
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadAldoBrief();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  const conversationEmpty = useAldoAssistant((s) => s.historyLoaded && s.entries.length === 0);

  const sourceReady = HOST_KINDS.some((kind) => accounts?.[kind]?.connected === true);
  // Threads that aren't in a repository need no git host; an older Aldo's do (the directory says, once listed).
  const general = useSyncExternalStore(
    subscribeAldoEnvironments,
    aldoSupportsGeneralThreads,
    () => false,
  );
  // Aldo's own projects need no git host either.
  const projects = useSyncExternalStore(
    subscribeAldoEnvironments,
    aldoSupportsProjects,
    () => false,
  );
  // Give the current view a short chance to load before revealing its own loading states.
  useAldoFirstViewHold(
    (accounts === null && accountsError === null) ||
      (home === null && supported === null && error === null),
  );

  const repos = useMemo(() => (home ? repoChips(home) : []), [home]);
  const issues = useMemo(() => (home ? healthIssues(home) : []), [home]);
  const chips = useMemo(
    () => composerChips(home, { conversationEmpty, lastSeen }),
    [home, conversationEmpty, lastSeen],
  );

  const onChip = useCallback(
    (chip: string) => {
      const words = chipPrompt(chip, lastSeen, Date.now());
      if (words.endsWith(": ")) seedAldoComposer(words);
      else sendText(words);
    },
    [lastSeen],
  );

  // The conversation hides this once a message, work or a decision exists.
  const welcome = <AldoWelcome sourceReady={sourceReady} />;

  if (underTheHood)
    return (
      <Suspense fallback={placeLoading}>
        <AldoUnderTheHood
          home={home}
          error={error}
          repos={repos}
          now={now}
          lastSeen={lastSeen}
          tabs={simplePlace !== null && mobile ? <AldoSimpleTabs /> : null}
        />
      </Suspense>
    );

  if (simplePlace !== null) {
    // On a phone the places are tabs at the foot; on a wider screen they're on the rail.
    const tabs = mobile ? <AldoSimpleTabs /> : null;
    if (simplePlace === "needs") {
      return (
        <Suspense fallback={placeLoading}>
          <AldoSimpleNeedsYou
            home={home}
            supported={supported}
            error={error}
            now={now}
            tabs={tabs}
            issues={issues}
            assistant
          />
        </Suspense>
      );
    }
    if (simplePlace === "library")
      return (
        <Suspense fallback={placeLoading}>
          <AldoSimpleLibrary tabs={tabs} />
        </Suspense>
      );
    return (
      <AldoConversationPage
        home={home}
        supported={supported}
        error={error}
        now={now}
        tabs={tabs}
        actions={null}
        mobileAccount={mobile ? <AldoMobileAccountButton /> : null}
        welcome={welcome}
        issues={issues}
        chips={chips}
        onChip={onChip}
      />
    );
  }

  return (
    <AldoConversationPage
      home={home}
      supported={supported}
      error={error}
      now={now}
      tabs={null}
      actions={
        <NewMenu general={general} projects={projects || sourceReady} repositories={sourceReady} />
      }
      mobileAccount={mobile ? <AldoMobileAccountButton /> : null}
      welcome={welcome}
      issues={issues}
      chips={chips}
      onChip={onChip}
    />
  );
}

/**
 * One "New", an icon in Aldo's conversation, where the way to start something
 * is to say it: it opens where to start a thread (General, a project, or a new
 * Aldo project, which needs no git host), or a thread in repositories once a
 * git host is connected.
 */
function NewMenu(props: {
  readonly general: boolean;
  readonly projects: boolean;
  readonly repositories: boolean;
}) {
  const { start, starting } = useStartAldoThread();
  const handleNewThread = useNewThreadHandler();
  // A new Aldo project, and a thread in it at once.
  const create = async (name: string) => {
    forgetAldoRepositories();
    const projectRef = await startAldoSandbox({
      create: { host: "aldo", name, isPrivate: true },
    }).catch(() => null);
    if (projectRef) await handleNewThread(projectRef);
  };
  const trigger = (
    <button
      type="button"
      aria-label="New task"
      // It opens a menu: open whenever there's somewhere to start, a project included.
      disabled={starting || (!props.general && !props.repositories && !props.projects)}
      className={cn(ICON_BUTTON, "size-9 text-foreground/70")}
    >
      <SquarePenIcon className="size-[18px]" strokeWidth={1.75} />
    </button>
  );
  // An older Aldo can't start a thread outside a repository.
  return props.general ? (
    <AldoPlacePicker
      mode="start"
      current={null}
      align="end"
      trigger={trigger}
      onPick={(place) => void start(place.repos)}
      onCreate={props.projects ? (name) => void create(name) : null}
      onMore={() => openAldoRepositoryPicker(props.projects ? "new" : "existing")}
    />
  ) : (
    <Menu>
      <MenuTrigger render={trigger} />
      <MenuPopup align="end" className="min-w-52">
        {props.repositories ? (
          <MenuItem onClick={() => openAldoRepositoryPicker("existing")}>
            <FolderGit2Icon className="size-4" /> Task in a repository
          </MenuItem>
        ) : null}
        <MenuItem disabled={!props.projects} onClick={() => openAldoRepositoryPicker("new")}>
          <SparklesIcon className="size-4" /> Project
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
