// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the home's left menu draws beside its entries (objectstack#46560), from
 * the desktop-home width up (`useDesktopHome`):
 *
 * - {@link HomeMenuHead}: the deployment's logo and product name, where an app
 *   has its app menu.
 * - {@link HomeAppsSection}: one row per product app, then 「All apps」. The
 *   list belongs to the menu, so no layout of the home page can take away the
 *   way into an app. An app this person sees two or more areas of carries an
 *   arrow that opens them under its row, closed until pressed; the areas are
 *   the ones the app menu lists (`MenuAppAreas`).
 *
 * @module
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Layers, LayoutGrid } from 'lucide-react';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  cn,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { getIcon } from '../utils/getIcon.js';
import { getLogoUrl, getProductName } from '../runtime-config.js';
import { appIdentityKey } from '../utils/appRoute.js';
import { isProductApp } from '../utils/homePath.js';
import { useLauncherApps } from '../hooks/useLauncherApps.js';
import { useServedAppLabel } from '../hooks/useServedAppLabel.js';
import { appSwitcherOrder } from '../console/workbenchApp.js';
import { useWorkbenchAddAppsKind } from '../console/workbench/WorkbenchAppDock.js';
import { WorkbenchAllAppsPanel } from '../console/workbench/WorkbenchAllAppsPanel.js';
import { AppMark } from './AppMark.js';
import { MenuAppAreas, useAreaLabel, type AreasOf } from './MenuAppAreas.js';
import { useAppOpenings } from './useAppOpenings.js';
import { useAreaNavigation } from './useAreaNavigation.js';

/** The deployment's logo and product name. Not a control: the reader is home already. */
export function HomeMenuHead() {
  const productName = getProductName();
  const logoUrl = getLogoUrl();
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center gap-2 px-1.5" data-testid="sidebar-home-head">
      {logoUrl ? (
        <img src={logoUrl} alt="" className="size-[22px] shrink-0 object-contain" />
      ) : (
        <span
          className="flex size-[22px] shrink-0 items-center justify-center rounded-[5px] bg-primary text-primary-foreground"
          aria-hidden
        >
          <Layers className="size-3.5" />
        </span>
      )}
      <span className="min-w-0 truncate text-sm font-semibold text-sidebar-foreground" title={productName}>
        {productName}
      </span>
    </div>
  );
}

function HomeAppRow({ app, appKey, areasOf }: { app: any; appKey: string; areasOf: AreasOf }) {
  const { t } = useObjectTranslation();
  const { appLabel } = useServedAppLabel();
  const areaLabel = useAreaLabel();
  const openingOf = useAppOpenings();
  const { openArea } = useAreaNavigation();
  const [open, setOpen] = React.useState(false);
  const listId = React.useId();
  const label = appLabel(app);
  const view = areasOf(app);
  const { to, state } = openingOf(app);
  const areasLabel = t('layout.appSwitcher.areasOf', { defaultValue: 'Areas of {{app}}', app: label });
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild tooltip={label}>
        <Link to={to} state={state} data-testid={`sidebar-home-app-${appKey}`}>
          <AppMark app={app} size="sm" className="-mx-[3px]" />
          <span>{label}</span>
        </Link>
      </SidebarMenuButton>
      {view && (
        <SidebarMenuAction
          onClick={() => setOpen(!open)}
          aria-label={areasLabel}
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          data-testid={`sidebar-home-app-toggle-${appKey}`}
          className="text-muted-foreground"
        >
          <ChevronRight className={cn('transition-transform', open ? 'rotate-90' : 'rtl:rotate-180')} aria-hidden />
        </SidebarMenuAction>
      )}
      {view && open && (
        <SidebarMenuSub id={listId} aria-label={areasLabel} data-testid={`sidebar-home-app-areas-${appKey}`}>
          {view.areas.map((area) => {
            const Icon = getIcon(area.icon);
            return (
              <SidebarMenuSubItem key={area.id}>
                <SidebarMenuSubButton asChild>
                  <button
                    type="button"
                    className="w-full text-start"
                    onClick={() => openArea(view, area.id)}
                    data-testid={`sidebar-home-app-${appKey}-area-${area.id}`}
                  >
                    <Icon aria-hidden />
                    <span>{areaLabel(area)}</span>
                  </button>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      )}
    </SidebarMenuItem>
  );
}

/** The person's apps, in the switchers' order, and the panel of every app they may open. */
export function HomeAppsSection({ apps }: { apps: readonly any[] }) {
  const { t } = useObjectTranslation();
  const launcher = useLauncherApps(apps);
  const addAppsKind = useWorkbenchAddAppsKind();
  const headingId = React.useId();
  // Until the first answer says which apps a permission set hides, none is
  // drawn and then taken away.
  if (launcher.pending) return null;
  const listed = appSwitcherOrder(launcher.apps).filter(isProductApp);
  const allApps = t('workbench.dock.allApps', { defaultValue: 'All apps' });
  return (
    <SidebarGroup className="pt-1" role="group" aria-labelledby={headingId} data-testid="sidebar-home-apps">
      <SidebarGroupLabel id={headingId} className="text-muted-foreground">
        {t('workbench.dock.label', { defaultValue: 'Apps' })}
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          <MenuAppAreas apps={apps} listed={listed} open={null}>
            {(areasOf) =>
              listed.map((app) => {
                const key = appIdentityKey(apps, app) ?? app.name;
                return <HomeAppRow key={key} app={app} appKey={key} areasOf={areasOf} />;
              })
            }
          </MenuAppAreas>
          {listed.length === 0 && addAppsKind === null && (
            <li className="px-2 py-1.5 text-sm text-muted-foreground" data-testid="sidebar-home-apps-empty">
              {t('workbench.dock.empty', { defaultValue: 'No apps have been set up for you yet' })}
            </li>
          )}
          <SidebarMenuItem>
            <WorkbenchAllAppsPanel launcherApps={launcher.apps} routeApps={apps}>
              <SidebarMenuButton
                aria-haspopup="dialog"
                className="text-muted-foreground"
                data-testid="sidebar-home-all-apps"
              >
                <LayoutGrid aria-hidden />
                <span>{allApps}</span>
              </SidebarMenuButton>
            </WorkbenchAllAppsPanel>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
