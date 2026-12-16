# Aldo's client

Aldo's app is this directory plus the shared T3 code around it, built with
`VITE_ALDO_CLOUD=1` (`isAldoCloud` in `aldo/api.ts`, `APP_IS_ALDO` in
`branding.ts`) and served by logancsack/aldo from `public/` (`t3-web.json` pins
the release). Nothing else in this repository is what Aldo's users see.

Work from `aldo/cloud-platform`; PRs go there. `main` mirrors upstream T3 and has
no Aldo code (an accidental merge into it was reverted, #112/#113).

## Which file is live

| You want to change           | Edit                                                                                                        | Not this (T3's own, `isAldoCloud` skips it)                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Home                         | `AldoHome.tsx`, `AldoConversationPage.tsx`, `AldoFeed.tsx`, `AldoPresence.tsx`, mounted by `AldoLayers.tsx` | `IndexDraftLanding` in `routes/_chat.index.tsx`, `HostedEmptyState.tsx`, `NoProjectsHero.tsx`                                |
| Settings                     | the pages in `ALDO_SETTINGS_PAGES` (`settings.logic.ts`), e.g. `AldoGeneralPage.tsx`, `AldoAgentsPage.tsx`  | the other `routes/_chat.settings.*` pages and their `components/settings/*` panels: `_chat.settings.tsx` redirects them away |
| Sign-in, first run           | `AldoWelcome.tsx`, `onboarding.ts`                                                                          | `routes/welcome.tsx`, `components/onboarding/`                                                                               |
| Sidebar footer, account menu | `AldoAccountMenu.tsx` (`AldoProfileButton`)                                                                 | the footer in `components/sidebar/SidebarChrome.tsx`                                                                         |
| Notifications                | `notifications.ts`, `serviceWorker.ts`, `attentionBadge.ts`                                                 | `components/ThreadNotificationCoordinator.tsx`                                                                               |
| Thread view, composer        | `components/ChatView.tsx`, `ChatComposer.tsx`: shared and live                                              |                                                                                                                              |
| Boot                         | `aldo/bootstrap.ts` (what a build starts from)                                                              | `bootstrap.ts` (what `vp dev` starts from)                                                                                   |

`src/cloud/` and `components/cloud/` are T3 Connect, not Aldo's cloud mode.
`aldo/deferred/` holds stand-ins the build swaps in for upstream modules so
Home loads less (`vite/aldoDeferred.ts`): edit the real module, not the stand-in,
unless the change is about when it loads.

The rest of the upstream tree stays so the fork keeps merging cleanly. `landingDemo/`
and `replay.html` are the old landing-page replay, built into every release.
`apps/mobile`, `apps/desktop` and `apps/marketing` are T3's apps and never ship
as Aldo. Aldo's website, account page and Android app are in logancsack/aldo.

## Seeing a change

`vp run dev` and the `test-t3-app` skill start T3's own UI, not Aldo's. To see
Aldo's:

```bash
(cd apps/web && VITE_ALDO_CLOUD=1 vp build)
(cd ../aldo && T3_WEB_DIR=../t3code/apps/web/dist pnpm t3-web)   # the dev app on :3000 now serves it
```

`liveFiles.test.ts` fails if a file in this directory is not reached from the
app, which is how a second copy of a screen stays out.
