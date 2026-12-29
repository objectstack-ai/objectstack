// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The way home from an app (objectstack#46560), from the desktop-home width up
 * (`useDesktopHome`): one key before the app's logo, in the sidebar's head and,
 * while the sidebar is collapsed, in the page's header. It opens the home page
 * itself, never the page of the workbench last visited. It shows the product's
 * mark in the bar's muted text color, so the app's logo beside it stays the
 * brighter one; a deployment with a logo of its own gets a plain grid instead.
 *
 * The home's menu is where notifications and approvals are listed, and no bell
 * is drawn beside the key, so the key carries a dot while either waits. Its
 * accessible name and its tooltip say how many of each; the dot has no number.
 *
 * A deployment that does not register the workbench has no such home:
 * {@link useHomeKey} answers `null`, no key is drawn and the bell stays.
 *
 * @module
 */

import { Link } from 'react-router-dom';
import { LayoutGrid } from 'lucide-react';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { ObjectOsMark } from '../chrome/ObjectOsMark.js';
import { useDesktopHome } from '../hooks/useDesktopHome.js';
import { useInboxBell } from '../hooks/useInboxBell.js';
import { usePlatformHomePath } from '../hooks/usePlatformHomePath.js';
import { useWaitingCounts } from '../hooks/useWaitingCounts.js';
import { getLogoUrl } from '../runtime-config.js';
import { SidebarAppMenu, SidebarDocsPortalMenu, type SidebarAppMenuProps } from './SidebarAppMenu.js';
import { useOpenAppAreas } from './OpenAppAreasContext.js';

/**
 * The home page's address (`usePlatformHomePath`), or `null` where this window
 * or this deployment has no desktop home. The page's own, not the workbench's
 * root, which redirects there: going home draws nothing in between.
 */
export function useHomeKey(): string | null {
  const desktopHome = useDesktopHome();
  const home = usePlatformHomePath();
  return desktopHome ? home : null;
}

/** What a way home says and shows: its name with both counts, and whether anything waits. */
export function useHomeKeyNotice(enabled: boolean): { label: string; waiting: boolean } {
  const { t } = useObjectTranslation();
  const { unread, approvals } = useWaitingCounts(enabled);
  const waitingApprovals = approvals ?? 0;
  return {
    label: [
      t('home.nav', { defaultValue: 'Home' }),
      ...(unread > 0 ? [t('notifications.badgeNotifications', { defaultValue: '{{count}} unread topics', count: unread })] : []),
      ...(waitingApprovals > 0
        ? [t('notifications.badgeApprovals', { defaultValue: '{{count}} pending approvals', count: waitingApprovals })]
        : []),
    ].join(', '),
    waiting: unread > 0 || waitingApprovals > 0,
  };
}

/**
 * The dot of a way home, at its top end corner. The element around it is
 * `relative`. In the danger TEXT color, which stays bright on a dark bar where
 * the danger surface does not.
 */
export function HomeKeyDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      data-testid="home-key-dot"
      className={cn('absolute end-0.5 top-0.5 size-[7px] rounded-full bg-current text-destructive', className)}
    />
  );
}

/** The key and the divider after it; nothing where there is no desktop home. */
export function HomeKey() {
  const to = useHomeKey();
  const { label, waiting } = useHomeKeyNotice(to !== null);
  if (to === null) return null;
  return (
    <>
      <Link
        to={to}
        aria-label={label}
        title={label}
        data-testid="home-key"
        className="relative inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      >
        {getLogoUrl() ? (
          <LayoutGrid className="size-4" aria-hidden />
        ) : (
          <ObjectOsMark variant="small" tone="mono" className="size-5" />
        )}
        {waiting && <HomeKeyDot />}
      </Link>
      <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
    </>
  );
}

/**
 * Keeps new messages announced where no bell is drawn: the toast and the
 * desktop notification are started by the hook every bell mounts.
 */
export function InboxArrivals() {
  useInboxBell();
  return null;
}

/**
 * The app's top left while its sidebar is collapsed, for the page's header: the
 * home key, and the app's logo, which opens the app menu.
 */
export function CollapsedAppHead({ activeAppName, onAppChange }: Pick<SidebarAppMenuProps, 'activeAppName' | 'onAppChange'>) {
  const openAreas = useOpenAppAreas();
  if (useHomeKey() === null) return null;
  return (
    <>
      <HomeKey />
      <SidebarAppMenu
        logoOnly
        activeAppName={activeAppName}
        onAppChange={onAppChange}
        openAreas={openAreas}
        gates={openAreas?.gates}
      />
    </>
  );
}

/** {@link CollapsedAppHead} for the documentation portal, which is in no app. */
export function CollapsedDocsHead({ onAppChange }: Pick<SidebarAppMenuProps, 'onAppChange'>) {
  if (useHomeKey() === null) return null;
  return (
    <>
      <HomeKey />
      <SidebarDocsPortalMenu logoOnly onAppChange={onAppChange} />
    </>
  );
}
