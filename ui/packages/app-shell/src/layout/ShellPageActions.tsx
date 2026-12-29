// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ShellPageActions — the page's top-right button group (objectstack#36111,
 * phase 1 of the top-bar removal, objectstack#36107): from left to right the
 * comments slot, help and the assistant's 「Ask AI」 button (objectstack#37858:
 * last, so it ends the row), at the same place on every in-app page — a list,
 * a record, a dashboard, a report, a custom page. A route whose page draws no
 * group gets the assistant's button at its top end corner
 * (`ShellAssistantFallback`); a page whose own top bar holds controls at that
 * corner draws the group in that bar through the slot instead.
 *
 * The group carries nothing that edits the app (objectstack#36485): the
 * design mode is entered from the app-name menu's 「Edit app」
 * (`SidebarAppMenu`), for an app built here and an installed one alike, and
 * no 「Open {app} in Studio」 is drawn here.
 *
 * The SHELL decides whether it is drawn, not the page: `ConsoleLayout` mounts
 * `ShellPageActionsScope`, which hands the group to the headers through the
 * slot in `shellPageActionsSlot.ts` (a header imports the slot, never this
 * module and its metadata, Studio and AI reads), and each header draws it
 * where its top-right is — the console `PageHeader` after the page's own
 * actions (reports and every custom page draw that header too), the record
 * page's navigation row at its right end (its ✕ is the row's first control,
 * objectstack#36557).
 *
 * From 768 px up the app shell draws no top bar (objectstack#36112), so the
 * group is the page's only home for these buttons; the scope is on unless a
 * caller turns it off.
 *
 * The scope also hands the headers the sidebar's 「Expand」 button for their
 * left edge, drawn while the sidebar is collapsed; a route with none of those
 * headers gets the same button at the content's top-left corner
 * (`ShellSidebarExpandFallback`). Before the button stands what the shell keeps
 * at the app's top left (`appHead`: the home key and the app's logo,
 * objectstack#46560), which the collapsed sidebar has no room for.
 *
 * Outside a scope (Home, the organization pages, Studio, a test that mounts a
 * page bare) the group is never drawn, and on a phone neither: the phone has
 * its own bar. The docs portal's desktop frame (`DocsPortalShell`,
 * objectstack#37197) mounts an `appless` scope: the page is in no app, so the
 * group names none — its help menu offers no app's docs and no app's
 * shortcuts, as the portal's old bar did — however the URL reads or whichever
 * app was open before.
 *
 * The parts are the top bar's own: the AI button IS `AssistantTopBarButton`,
 * and the help menu IS `HelpMenu`.
 *
 * Every button of the group is 28 px high (objectstack#43759); the group is
 * never drawn on a phone, whose own bar keeps the 44 px targets.
 */

import * as React from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { cn, PAGE_BAR_HEIGHT, useSidebar } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useNavigationContext } from '../context/NavigationContext.js';
import { matchAppBySegment } from '../utils/index.js';
// From its own module, not the barrel: the sidebar's app menu reads this hook
// too (objectstack#36758), and the sidebar's suites stub the barrel.
import { appStudioRoutePath } from '../utils/appRoute.js';
import { useStudioEntryGate, type StudioEntry } from '../hooks/useStudioDesignGate.js';
import { useAiSurfaceEnabled } from '../hooks/useAiSurface.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';
import {
  ShellPageActionsSlotContext,
  ShellSidebarExpandSlotContext,
  useShellPageActionsSlot,
  type ShellPageActionsSlotProps,
} from './shellPageActionsSlot.js';
import { LocalizedSidebarTrigger } from './LocalizedSidebarTrigger.js';
import { AssistantTopBarButton } from './AssistantTopBarButton.js';
import { HelpMenu } from './HelpMenu.js';

/**
 * Counts the headers under a scope that place the expand button, so the
 * fallback corner button is drawn only where no header does.
 */
interface ExpandHeaderRegistry {
  add: () => () => void;
  subscribe: (listener: () => void) => () => void;
  count: () => number;
}

function createExpandHeaderRegistry(): ExpandHeaderRegistry {
  let count = 0;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  return {
    add: () => {
      count += 1;
      emit();
      return () => {
        count -= 1;
        emit();
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    count: () => count,
  };
}

const ExpandHeaderRegistryContext = React.createContext<ExpandHeaderRegistry | null>(null);

/** What stands before the expand button: the app's top left, from the shell. */
const CollapsedHeadContext = React.createContext<React.ReactNode>(null);

/**
 * objectstack#37858 — counts the groups drawn under a scope that turned the
 * group on, so the assistant's corner button is drawn only on a route whose
 * page draws no group at all. The same counter as the expand button's.
 */
const ShellGroupRegistryContext = React.createContext<ExpandHeaderRegistry | null>(null);

/** A drawn group counts itself for the assistant's corner fallback. */
function useCountShellGroup() {
  const registry = React.useContext(ShellGroupRegistryContext);
  React.useLayoutEffect(() => registry?.add(), [registry]);
}

/**
 * The shell's decision for the pages under it: the group, on unless `on` is
 * `false`; and, with `sidebarExpand` (only inside the sidebar provider), the
 * expand button for the headers' left edge. Both reach the headers through
 * the slots in `shellPageActionsSlot.ts`, so a header never imports them.
 */
export function ShellPageActionsScope({
  on = true,
  sidebarExpand = false,
  appHead = null,
  appless = false,
  children,
}: {
  on?: boolean;
  sidebarExpand?: boolean;
  /** The app's top left, drawn before the expand button; `null` draws none. */
  appHead?: React.ReactNode;
  /** The pages under it are in no app (the docs portal): the group reads no app. */
  appless?: boolean;
  children: React.ReactNode;
}) {
  const [registry] = React.useState(createExpandHeaderRegistry);
  const [groups] = React.useState(createExpandHeaderRegistry);
  return (
    <ShellGroupRegistryContext.Provider value={on ? groups : null}>
    <ExpandHeaderRegistryContext.Provider value={sidebarExpand ? registry : null}>
    <CollapsedHeadContext.Provider value={appHead}>
      <ShellSidebarExpandSlotContext.Provider value={sidebarExpand ? renderShellSidebarExpand : null}>
        <ShellPageActionsSlotContext.Provider
          value={on ? (appless ? renderApplessShellPageActionsGroup : renderShellPageActionsGroup) : null}
        >
          {children}
        </ShellPageActionsSlotContext.Provider>
      </ShellSidebarExpandSlotContext.Provider>
    </CollapsedHeadContext.Provider>
    </ExpandHeaderRegistryContext.Provider>
    </ShellGroupRegistryContext.Provider>
  );
}

/** The expand slot's value: one stable function, never remade. */
function renderShellSidebarExpand(): React.ReactNode {
  return <ShellSidebarExpandButton />;
}

/** The trigger, named for what it does here: the sidebar is collapsed. */
function SidebarExpandTrigger({ className }: { className?: string }) {
  const { t } = useObjectTranslation();
  return (
    <LocalizedSidebarTrigger
      className={cn('shrink-0', className)}
      aria-label={t('sidebar.expand', { defaultValue: 'Expand sidebar' })}
      data-testid="shell-sidebar-expand"
    />
  );
}

/**
 * A header's expand button: drawn while the desktop sidebar is collapsed. A
 * header that places it counts as one for the fallback, drawn or not.
 */
function ShellSidebarExpandButton() {
  const registry = React.useContext(ExpandHeaderRegistryContext);
  React.useLayoutEffect(() => registry?.add(), [registry]);
  const appHead = React.useContext(CollapsedHeadContext);
  const { open, isMobile } = useSidebar();
  if (isMobile || open) return null;
  if (!appHead) return <SidebarExpandTrigger />;
  return (
    <div className="flex shrink-0 items-center gap-1" data-testid="shell-collapsed-head">
      {appHead}
      <SidebarExpandTrigger className="text-muted-foreground" />
    </div>
  );
}

const noHeaders = () => 0;
const noSubscription = () => () => {};

/**
 * The expand button for a route whose page draws none of the shell's headers
 * (search results, a component page, the app editor): pinned at the content's
 * top start corner (top-left; top-right in a right-to-left language, the
 * sidebar's side, objectstack#37914) while the sidebar is collapsed, opposite
 * the assistant's fallback below. It takes no room of its own; with the app's
 * top left before it ({@link ShellCollapsedBar}) it is drawn there instead.
 */
export function ShellSidebarExpandFallback() {
  const registry = React.useContext(ExpandHeaderRegistryContext);
  const headers = React.useSyncExternalStore(
    registry?.subscribe ?? noSubscription,
    registry?.count ?? noHeaders,
    noHeaders,
  );
  const appHead = React.useContext(CollapsedHeadContext);
  const { open, isMobile } = useSidebar();
  if (!registry || headers > 0 || isMobile || open || appHead) return null;
  return (
    <div className="sticky top-0 z-20 h-0" data-testid="shell-sidebar-expand-fallback">
      <SidebarExpandTrigger className="absolute start-2 top-2.5 bg-background/80 backdrop-blur" />
    </div>
  );
}

/**
 * The same fallback where the shell has an app's top left to keep
 * (objectstack#46560): wider than a corner button, it would cover the page's
 * title, so it takes a bar of its own above the page, as high as a page's
 * header. Mounted beside the route's slot, never in it, so a page that fills
 * the slot stays within the window. The skeletons that draw a page's bar while
 * it loads place the button themselves, so this bar does not come and go there.
 */
export function ShellCollapsedBar() {
  const registry = React.useContext(ExpandHeaderRegistryContext);
  const headers = React.useSyncExternalStore(
    registry?.subscribe ?? noSubscription,
    registry?.count ?? noHeaders,
    noHeaders,
  );
  const appHead = React.useContext(CollapsedHeadContext);
  const { open, isMobile } = useSidebar();
  if (!registry || headers > 0 || isMobile || open || !appHead) return null;
  return (
    <div className={cn('flex shrink-0 items-center gap-1 border-b bg-background px-4', PAGE_BAR_HEIGHT)} data-testid="shell-collapsed-bar">
      {appHead}
      <SidebarExpandTrigger className="text-muted-foreground" />
    </div>
  );
}

/**
 * objectstack#37858 — the assistant's entry for a route whose page draws no
 * group (search results, a component page, the app editor): the same button,
 * pinned at the content's top end corner (top-right; top-left in a
 * right-to-left language), the corner every other page has it in. Like the
 * expand button's fallback it takes no room of its own, so it may only sit
 * over an empty corner: a page that keeps its own controls in its top end
 * corner (the report builder's Save, the inbox's buttons) draws the group in
 * its own header through the slot instead, which also counts it here. Drawn
 * only inside a scope that turned the group on, never on a phone (its top bar
 * carries the entry) and only where the runtime serves AI.
 */
export function ShellAssistantFallback() {
  const registry = React.useContext(ShellGroupRegistryContext);
  const groups = React.useSyncExternalStore(
    registry?.subscribe ?? noSubscription,
    registry?.count ?? noHeaders,
    noHeaders,
  );
  const phone = usePhoneViewport();
  const { enabled: aiEnabled } = useAiSurfaceEnabled();
  if (!registry || groups > 0 || phone || !aiEnabled) return null;
  return (
    <div className="sticky top-0 z-20 h-0" data-testid="shell-assistant-fallback">
      <AssistantTopBarButton className="absolute end-2 top-2.5 bg-background/80 backdrop-blur" />
    </div>
  );
}

/** Whether the group is drawn here: inside a scope that turned it on, and not on a phone. */
export function useShellPageActionsOn(): boolean {
  return useShellPageActionsSlot() !== null;
}

/**
 * The app → Studio entry for the current route (ADR-0080): the app the route
 * is in, and the gate's answer for the Studio path the route opens — the
 * object, view or record route opens the package's Data tab, a dashboard,
 * page or report route its design surface (`appStudioRoutePath`). `null` when
 * this principal or this package gets no entry (`useStudioEntryGate`).
 *
 * The top bar's 「Edit app」 pencil reads it, and the app-name menu's
 * 「Edit app」 reads its gate (objectstack#36485), so the two cannot offer
 * the app to different people.
 */
export function useAppStudioEntry(enabled: boolean, activeAppName?: string): {
  currentApp: unknown;
  entry: StudioEntry | null;
} {
  const location = useLocation();
  const params = useParams();
  const metadata = useMetadata();
  const { currentAppName } = useNavigationContext();
  const pathParts = location.pathname.split('/').filter(Boolean);
  const appNameKey = activeAppName || currentAppName || params.appName || pathParts[1];
  // ADR-0048 (A) — the key may be a package id (route segment); match by it.
  const currentApp = matchAppBySegment(metadata.apps || [], appNameKey);
  const entry = useStudioEntryGate(
    enabled ? appStudioRoutePath(currentApp, true, { type: pathParts[2], name: pathParts[3] }) : null,
  );
  return { currentApp, entry };
}

export type ShellPageActionsProps = ShellPageActionsSlotProps;

/** The group, where the shell turned it on; nothing anywhere else. */
export function ShellPageActions({ comments }: ShellPageActionsProps) {
  const renderGroup = useShellPageActionsSlot();
  return renderGroup ? renderGroup({ comments }) : null;
}

/** The slot's value while the group is on: one stable function, never remade. */
function renderShellPageActionsGroup(props: ShellPageActionsSlotProps): React.ReactNode {
  return <ShellPageActionsGroup {...props} />;
}

/** The app-less scope's slot value: one stable function, never remade. */
function renderApplessShellPageActionsGroup(props: ShellPageActionsSlotProps): React.ReactNode {
  return <ApplessShellPageActionsGroup {...props} />;
}

/** The group on a page in no app: help without an app's docs or shortcuts, then the assistant. */
function ApplessShellPageActionsGroup({ comments, assistantIconOnly }: ShellPageActionsProps) {
  const { enabled: aiEnabled } = useAiSurfaceEnabled();
  useCountShellGroup();
  return (
    <div className="flex shrink-0 items-center gap-0.5" data-testid="shell-page-actions">
      {comments}
      <HelpMenu inApp={false} triggerClassName="h-7 w-7 shrink-0" triggerTestId="shell-page-actions-help" />
      {aiEnabled && <AssistantTopBarButton iconOnly={assistantIconOnly} className="ms-1" />}
    </div>
  );
}

function ShellPageActionsGroup({ comments, assistantIconOnly }: ShellPageActionsProps) {
  // The app only: the group draws no Studio entry, so it reads no gate.
  const { currentApp } = useAppStudioEntry(false);
  const { enabled: aiEnabled } = useAiSurfaceEnabled();
  useCountShellGroup();
  const appPackageId = (currentApp as { _packageId?: string } | undefined)?._packageId;
  return (
    <div className="flex shrink-0 items-center gap-0.5" data-testid="shell-page-actions">
      {comments}
      <HelpMenu inApp appPackageId={appPackageId} triggerClassName="h-7 w-7 shrink-0" triggerTestId="shell-page-actions-help" />
      {/* objectstack#37858 — Ask AI ends the group, so it ends the header's row. */}
      {aiEnabled && <AssistantTopBarButton iconOnly={assistantIconOnly} className="ms-1" />}
    </div>
  );
}
