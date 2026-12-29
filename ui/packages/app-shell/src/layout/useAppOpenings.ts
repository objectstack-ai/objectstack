// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which address opening an app leads to (objectstack#46560): the page this
 * person last had open in it, in this browser, else the app's own address,
 * where its landing is. The one answer for the app menu and the home.
 *
 * The answer is there at once and costs no request about the page. What the
 * menu says is checked here: a page no entry of the app this person sees
 * addresses any more is not opened. What only the page can say (its record was
 * deleted, or is closed to them now) is answered there: `state` marks the
 * address as remembered, and `RememberedPageFallback` then goes to the landing
 * instead of drawing "not found".
 *
 * @module
 */

import { useAuth } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { resolveNavItemLabel, type NavTargetLabelResolver } from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';
import { REMEMBERED_PAGE_STATE } from '../components/RememberedPageFallback.js';
import { WORKBENCH_HOME_ROUTE } from '../console/workbench/workbenchApp.js';
import { isWorkbenchApp } from '../console/workbenchApp.js';
import { useDesktopHome } from '../hooks/useDesktopHome.js';
import { useNavDocTargetCheck } from '../hooks/useNavDocTargetCheck.js';
import { useNavMemberGates } from '../hooks/useNavMemberGates.js';
import { useNavTargetLabel } from '../hooks/useNavTargetLabel.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { appAddressSegment, appIdentityKey, isSameApp } from '../utils/appRoute.js';
import { areaHoldsPage, areaPageEntry, firstAreaPage, menuAreasOnAppAddress, pageAreaId, visibleAppAreas, type AppAreasView } from './appAreas.js';
import { readAreaMemory } from './areaPages.js';
import { SIDEBAR_AREA_STATE } from './sidebarAreaElection.js';
import { useAreaPageScope } from './useAreaNavigation.js';

/** Where opening an app leads. */
export interface AppOpening {
  /** The page last open in the app, else the app's own address. */
  to: string;
  /** The history state to open it with. */
  state?: Record<string, string>;
  /** The name of the menu entry the remembered page belongs to; `null` when the app opens on its landing. */
  lastPage: string | null;
}

/** No app's entries are read for: an entry whose own read has not been asked counts as shown. */
const NO_READS = { areas: [] };

/** `item`'s name, or `null` while only its target's machine name is known. */
function entryName(
  item: NavigationItem,
  t: (key: string, options?: Record<string, unknown>) => string,
  targetLabel: NavTargetLabelResolver,
  language: string,
): string | null {
  let unnamed = item.type !== 'separator' && item.label === undefined;
  const name = resolveNavItemLabel(
    item,
    t,
    (target) => {
      const label = targetLabel(target);
      if (label !== undefined) unnamed = false;
      return label;
    },
    language,
  );
  return unnamed || !name ? null : name;
}

export function useAppOpenings(): (app: any) => AppOpening {
  const { apps: metadataApps } = useMetadata();
  const apps: any[] = metadataApps || [];
  const { t, language } = useObjectTranslation();
  const { user, activeOrganization } = useAuth();
  const scope = useAreaPageScope();
  const { evaluateVisibility, checkPermission, checkCapability, can, readEntry } = useNavMemberGates(NO_READS);
  const targetLabel = useNavTargetLabel({ byName: true });
  const desktopHome = useDesktopHome();

  const remembered = (app: any) => {
    // The workbench is the home: opening it is going home, not back to a page of it.
    if (!app || isWorkbenchApp(app)) return null;
    const appKey = appIdentityKey(apps, app) ?? app.name;
    const { last, pages } = readAreaMemory(scope, appKey);
    return last === undefined ? null : { appKey, areaId: last, page: pages?.[last] };
  };
  // Asked of the remembered apps alone: the check lists the documents where an entry opens one.
  const checkDocTarget = useNavDocTargetCheck(
    apps.filter((app) => remembered(app)).flatMap((app) => menuAreasOnAppAddress(apps, app).map((area) => area.navigation)),
  );
  const gates = {
    evaluateVisibility: ((expression, entry) =>
      (entry !== undefined && readEntry(entry).status === 'pending') ||
      evaluateVisibility(expression, entry)) as typeof evaluateVisibility,
    checkPermission,
    checkCapability,
    checkDocTarget,
    can,
    hasActionHandler: true,
  };
  const templateContext = { currentUserId: user?.id ?? null, currentOrgId: activeOrganization?.id ?? null };

  return (listed) => {
    const app = apps.find((candidate) => isSameApp(candidate, listed)) ?? listed;
    const basePath = `/apps/${appAddressSegment(apps, app) ?? app?.name}`;
    // The desktop's home is one page: its own address, so going home crosses no
    // redirect and draws nothing in between.
    const landing: AppOpening = {
      to: desktopHome && isWorkbenchApp(app) ? `${basePath}/${WORKBENCH_HOME_ROUTE}` : basePath,
      lastPage: null,
    };
    const memory = remembered(app);
    if (!memory) return landing;
    const view: AppAreasView = {
      app,
      appKey: memory.appKey,
      basePath,
      areas: visibleAppAreas(menuAreasOnAppAddress(apps, app), gates),
      gates,
      templateContext,
    };
    // An area picked and left without a page of its own opens on its first entry.
    const page = memory.page === undefined ? firstAreaPage(view, memory.areaId) : `${basePath}${memory.page}`;
    if (page === null) return landing;
    // The remembered area while it still holds the page, else the one its entry moved to.
    const areaId = areaHoldsPage(view, memory.areaId, page) ? memory.areaId : pageAreaId(view, page);
    const entry = areaId === null ? null : areaPageEntry(view, areaId, page);
    if (areaId === null || entry === null) return landing;
    return {
      to: page,
      state: { [SIDEBAR_AREA_STATE]: areaId, [REMEMBERED_PAGE_STATE]: basePath },
      lastPage: entryName(entry, t, targetLabel, language),
    };
  };
}
