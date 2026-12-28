/**
 * HomeLayout
 *
 * Home (workspace) landing layout. Uses the unified `AppHeader` top bar in
 * `home` variant so that `/home` shares chrome with the rest of the console;
 * deliberately omits the sidebar.
 *
 * It mounts the console's command palette (objectui#12601), so the bar draws
 * its search field and `⌘K` opens the palette here as it does inside an app —
 * the SAME `CommandPalette`, not a second search. Home is outside every app,
 * and the palette's scope is an app: it is given Home's host app, the app the
 * user was last in (re-checked against the live list), else their first
 * openable app — `resolveHostAppSegment`, the resolution Home already uses for
 * the app-independent pages it links into. With no app to host it (the
 * zero-app workspace, or the app list still loading) no palette is mounted, so
 * the bar draws no search field that would open nothing (objectui#11912).
 *
 * It is also Home's navigation predicate scope (objectui#12700). The bell and
 * the activity card build their roster from every app's navigation, and the
 * palette lists the host app's, so every `visible` gate on those entries is
 * evaluated HERE. The `ExpressionProvider` below binds the caller's
 * `/auth/me/permissions` answer (`useExpressionPermissions`) for
 * `current_user.can(object, verb)`: with a permission provider above Home (the
 * console mounts one over `/home` and `/apps/…`), a denied gate withholds its
 * entry as a verdict and a granted one includes it. With none above, nothing is
 * bound and the gate faults and is withheld, as before. `current_user` is the
 * signed-in user through the shared normaliser `buildExpressionUser`, as at
 * every other mount site (objectui#6515), so a gate naming `current_user.id` or
 * `current_user.positions` answers here as it does in the sidebar. `features`
 * is not bound: Home reads no deployment config, as the scope it replaces did.
 *
 * The palette is mounted from the first time it opens, never while Home is
 * merely shown (objectstack#29121). Mounted closed, it read the whole object
 * registry (`useMetadata().objects`, the largest metadata payload of the page)
 * and its host app's package scope for its gates, on every visit, for a dialog
 * nobody had opened. Opened, it is handed the host app's object scope over the
 * objects its navigation lists, read without views: those are the objects its
 * record search reads (`useRecordSearch` searches the navigation's objects and
 * names their groups from these definitions), which is what the palette is
 * handed inside an app as well. Once mounted it stays, so it closes as it
 * always has.
 *
 * It hosts the AI assistant's drawer too (objectstack#34608): the same drawer,
 * the same thread and the same per-tab state as inside an app, opened by the
 * bar's robot. Home has no app, so a build thread here starts unbound.
 *
 * @module
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cn } from '@object-ui/components';
import { useNavigationContext } from '../../context/NavigationContext.js';
import { CONSOLE_FULL_HEIGHT } from '../../layout/chromeBannerHost.js';
import { CommandPaletteProvider, useCommandPalette } from '../../context/CommandPaletteProvider.js';
import { CommandPalette } from '../../chrome/CommandPalette.js';
import { AppHeader } from '../../layout/AppHeader.js';
import { ConnectionBanner } from '../../layout/ConnectionBanner.js';
import { useAdapterConnectionState } from '../../layout/useAdapterConnectionState.js';
import { CONSOLE_TOP_BAR } from '../../layout/consoleTopBar.js';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { useAdapter } from '../../providers/AdapterProvider.js';
import { filterActiveApps, matchAppBySegment, resolveHostAppSegment } from '../../utils/index.js';
import { useAiSurfaceEnabled } from '../../hooks/useAiSurface.js';
import { ExpressionProvider } from '../../providers/ExpressionProvider.js';
import { appEntryNames } from '../appObjectScope.js';
import type { ReadNamesWithoutViews } from '../../hooks/useObjectPresence.js';
import { buildExpressionUser } from '../../providers/expressionUser.js';
import { useAuth } from '@object-ui/auth';
import { useConsoleChatDock } from '../../layout/useConsoleChatDock.js';
import { ChatDockControlProvider } from '../../layout/chatDockControl.js';

/**
 * Home's `app`, `data` and `features`: none. Module constants, not the
 * provider's `= {}` defaults, which mint a new object on every render and so a
 * new evaluator for every gate below.
 */
const NO_SCOPE_INPUT: Record<string, never> = {};

const NO_OBJECTS: any[] = [];

/**
 * The objects the palette searches, while it is open: the host app's object
 * scope over the objects its navigation lists, its areas' included
 * (objectstack#46479), without views (objectstack#29121) — its package's list
 * plus, by name, a listed object the package does not hold; by name alone for
 * an app bound to no package. Once the whole registry is loaded, or on its
 * way, it is that list, and nothing more is asked. A provider without scope
 * reads answers its `objects`.
 */
function useHostAppPaletteObjects(hostApp: Record<string, any>): any[] {
  const metadata = useMetadata();
  const names = appEntryNames(hostApp, (item) => (item.type === 'object' ? item.objectName : undefined));
  const packageId = typeof hostApp._packageId === 'string' && hostApp._packageId ? hostApp._packageId : undefined;
  const { readObjectScope, getTypeStatus } = metadata;
  if (readObjectScope && getTypeStatus?.('object') === 'idle') {
    const read = readObjectScope as ReadNamesWithoutViews;
    if (packageId) return read({ packageId, names, views: false }).objects;
    return names.length > 0 ? read({ names, views: false }).objects : NO_OBJECTS;
  }
  return metadata.objects ?? NO_OBJECTS;
}

export interface HomeCommandPaletteProps {
  apps: any[];
  hostApp: Record<string, any>;
  onAppChange: (segment: string) => void;
  dataSource?: any;
}

/** The palette once opened, with the objects it searches. */
function OpenedHomeCommandPalette({ apps, hostApp, onAppChange, dataSource }: HomeCommandPaletteProps) {
  const objects = useHostAppPaletteObjects(hostApp);
  return (
    <CommandPalette
      apps={apps}
      activeApp={hostApp}
      objects={objects}
      onAppChange={onAppChange}
      dataSource={dataSource}
    />
  );
}

/**
 * Home's palette: mounted from its first open (see the module doc). The docs
 * portal's desktop frame (`DocsPortalShell`) mounts the same one, for the same
 * reason: it is outside every app too.
 */
export function HomeCommandPalette(props: HomeCommandPaletteProps) {
  const { open } = useCommandPalette();
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open ? <OpenedHomeCommandPalette {...props} /> : null;
}

interface HomeLayoutProps {
  children: React.ReactNode;
  /**
   * Signed-in user id. Kept for API stability (callers pass it); the drawer
   * reads the session user itself.
   */
  userId?: string;
  /**
   * The bar's variant: `home` (the default), or `docs` for the documentation
   * portal (`/docs/*`, objectstack#35424), which is the home bar with a
   * 「/ Documentation」 crumb.
   */
  variant?: 'home' | 'docs';
}

export function HomeLayout({ children, variant = 'home' }: HomeLayoutProps) {
  const { setContext, currentAppName } = useNavigationContext();
  const { user, session } = useAuth();
  // The shared `current_user` normaliser, keyed on the session user and its active organization (objectui#6515).
  const expressionUser = useMemo(
    () => buildExpressionUser(user, session?.activeOrganizationId),
    [user, session?.activeOrganizationId],
  );
  const { apps } = useMetadata();
  const dataSource = useAdapter();
  const connectionState = useAdapterConnectionState(dataSource);
  const navigate = useNavigate();
  // The drawer exists only when the server serves AI (or an explicit
  // `VITE_AI_BASE_URL` opt-in is set) — same runtime signal as the rest of the
  // console's AI surface. See useAiSurfaceEnabled.
  const { enabled: showChatbot } = useAiSurfaceEnabled();
  const chatDock = useConsoleChatDock({ enabled: showChatbot, userId: user?.id });

  useEffect(() => {
    setContext('home');
  }, [setContext]);

  // The app the palette searches — see the module doc.
  const activeApps = filterActiveApps(apps);
  const hostApp =
    activeApps.length > 0
      ? matchAppBySegment(activeApps, resolveHostAppSegment(activeApps, currentAppName))
      : undefined;

  const header = (
    <header className={CONSOLE_TOP_BAR}>
      <AppHeader variant={variant} />
    </header>
  );

  return (
    <ExpressionProvider user={expressionUser} app={NO_SCOPE_INPUT} data={NO_SCOPE_INPUT} features={NO_SCOPE_INPUT}>
    <ChatDockControlProvider value={chatDock.control}>
    {/* With the drawer's rail open the page is bounded to the window, so the
        rail spans it and the page scrolls in its own box beside it. */}
    <div
      className={cn('flex w-full flex-col bg-background', chatDock.rail ? CONSOLE_FULL_HEIGHT.svh : CONSOLE_FULL_HEIGHT.minSvh)}
      data-testid="home-layout"
    >
      {/* The provider wraps the bar and the palette only: the page below
          reads neither, so mounting it once the app list arrives re-mounts
          the bar and leaves the page as it is. */}
      {hostApp ? (
        <CommandPaletteProvider>
          {header}
          <HomeCommandPalette
            apps={apps ?? []}
            hostApp={hostApp}
            onAppChange={(segment) => navigate(`/apps/${segment}`)}
            dataSource={dataSource}
          />
        </CommandPaletteProvider>
      ) : (
        header
      )}
      <div className="flex min-h-0 w-full flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {/* objectstack#44284 — the console's connection notice, above the
              page's scroll box. This bar has no connection chip, so a phone's
              banner names a lost connection too. */}
          <ConnectionBanner state={connectionState} offlineInBar />
          <main className="min-h-0 flex-1 overflow-auto pb-20 sm:pb-0">
            {children}
          </main>
        </div>
        {chatDock.rail}
      </div>
      {chatDock.sheet}
    </div>
    </ChatDockControlProvider>
    </ExpressionProvider>
  );
}
