// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's 「My apps」 rail and its empty-environment block.
 *
 * - {@link WorkbenchAppsRail} — the person's other apps (`workbenchRailApps`:
 *   the switcher's order, less the workbench, Setup last), each a link into the
 *   app, then 「Add app」's doors (`useAddAppEntries`) for the viewers who may
 *   add an app (`useMayAddApp`, the sidebar app menu's own gate). From 1280 px
 *   the page draws it as a right rail; below that, after the main column.
 * - {@link WorkbenchAddApps} — on an environment with no product app, the same
 *   「Add app」 doors expanded as buttons in the main column, where the start
 *   wizard will sit. An administrator who may not author metadata is told why
 *   there are none (objectstack#8270); anyone else, that their administrator
 *   has not installed an app yet. No 「Build with AI」 (objectstack#37227).
 *
 * @module
 */

import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { useAddAppEntries, useMayAddApp } from '../../hooks/useAddAppEntries.js';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { useServedAppLabel } from '../../hooks/useServedAppLabel.js';
import { appAddressSegment } from '../../utils/appRoute.js';
import { AppMark } from '../../layout/AppMark.js';
import { workbenchRailApps } from './workbenchApp.js';

const RAIL_ROW_CLASS =
  'flex h-10 w-full items-center gap-2.5 px-3 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none max-sm:h-11';

export interface WorkbenchAppsRailProps {
  /** The launcher's apps (`useLauncherApps`), in the switcher's order. */
  launcherApps: readonly any[];
  /** Every app the router knows, for each app's address (`appAddressSegment`). */
  routeApps: readonly any[];
}

export function WorkbenchAppsRail({ launcherApps, routeApps }: WorkbenchAppsRailProps) {
  const { t } = useObjectTranslation();
  const { appLabel } = useServedAppLabel();
  const mayAddApp = useMayAddApp();
  const apps = workbenchRailApps(launcherApps);
  if (apps.length === 0 && !mayAddApp) return null;
  return (
    <aside data-testid="workbench-apps-rail" aria-labelledby="workbench-apps-rail-title" className="min-w-0 xl:w-[248px]">
      <h2 id="workbench-apps-rail-title" className="mb-2 text-sm font-medium tracking-tight">
        {t('workbench.apps.title', { defaultValue: 'My apps' })}
      </h2>
      <div className="overflow-hidden rounded-lg border bg-card">
        {apps.length > 0 && (
          <ul>
            {apps.map((app) => (
              <li key={app.name} className="border-t first:border-t-0">
                <Link
                  to={`/apps/${appAddressSegment(routeApps as any[], app) ?? app.name}`}
                  data-testid={`workbench-app-${app.name}`}
                  className={RAIL_ROW_CLASS}
                >
                  <AppMark app={app} size="md" />
                  <span className="min-w-0 flex-1 truncate">{appLabel(app)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {mayAddApp && <RailAddApp bordered={apps.length > 0} />}
      </div>
    </aside>
  );
}

/** 「Add app」 at the rail's foot: its heading, then one row per door. */
function RailAddApp({ bordered }: { bordered: boolean }) {
  const { t } = useObjectTranslation();
  const entries = useAddAppEntries();
  if (entries.length === 0) return null;
  return (
    <div className={bordered ? 'border-t' : undefined} data-testid="workbench-apps-rail-add">
      <p className="flex h-9 items-center gap-1.5 px-3 text-xs text-muted-foreground">
        <Plus className="h-3.5 w-3.5" aria-hidden />
        {t('home.addApp', { defaultValue: 'Add app' })}
      </p>
      <ul>
        {entries.map((entry) => (
          <li key={entry.key}>
            <Link to={entry.to} data-testid={`workbench-add-app-${entry.key}`} className={RAIL_ROW_CLASS}>
              <span className="inline-flex size-[26px] shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <entry.icon className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WorkbenchAddApps() {
  const { t } = useObjectTranslation();
  const mayAddApp = useMayAddApp();
  const { isAdmin } = useWorkspaceAdminStatus();
  const canAuthorMetadata = useCanAuthorMetadata();
  return (
    <section
      data-testid="workbench-add-apps"
      data-workbench-slot="add-apps"
      aria-labelledby="workbench-add-apps-title"
      className="rounded-lg border border-dashed bg-card px-5 py-6"
    >
      <h2 id="workbench-add-apps-title" className="text-sm font-medium tracking-tight">
        {t('home.noAppsTitle', { defaultValue: 'No applications yet' })}
      </h2>
      {mayAddApp ? (
        <>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('home.noAppsAddDescription', {
              defaultValue: 'Build your first app, or start from a template or the app marketplace.',
            })}
          </p>
          <AddAppButtons />
        </>
      ) : isAdmin && !canAuthorMetadata ? (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="workbench-add-apps-authoring-gate">
          {t('home.build.noCapability', {
            defaultValue:
              "Building apps isn't available in this system — it requires the “Manage Metadata” permission, which your account doesn't have.",
          })}
        </p>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="workbench-add-apps-member">
          {t('workbench.noApps.member', { defaultValue: "Your administrator hasn't installed any apps yet." })}
        </p>
      )}
    </section>
  );
}

/** The 「Add app」 doors as buttons, the first one primary. */
function AddAppButtons() {
  const entries = useAddAppEntries();
  if (entries.length === 0) return null;
  return (
    <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {entries.map((entry, index) => (
        <Button key={entry.key} asChild variant={index === 0 ? 'default' : 'outline'} size="sm" className="max-sm:h-11">
          <Link to={entry.to} data-testid={`workbench-add-apps-${entry.key}`}>
            <entry.icon className="mr-2 h-4 w-4" />
            {entry.label}
          </Link>
        </Button>
      ))}
    </div>
  );
}
