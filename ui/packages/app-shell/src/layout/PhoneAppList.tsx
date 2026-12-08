/**
 * PhoneAppList
 *
 * The phone's list of apps: one flat list in the desktop switcher's order,
 * the current app checked and highlighted where it sits, and a search box at
 * the bottom that narrows it (objectstack#39886). The order never moves with
 * the app you are in, so a row is found by where it always is. One list, two
 * containers: the bottom sheet the app pill opens inside an app
 * (`AppSwitcher` on a phone), and the whole page a phone shows at `/home`.
 *
 * The apps are the launcher's (`useLauncherApps`: active, not hidden, and not
 * withheld by `/me/apps`), the same set the desktop switcher and the Home
 * tiles offer, in its order (`phoneAppListOrder`): the workbench first when
 * the viewer is offered it, the other apps as served, and Setup last — the
 * desktop draws Setup as its menu's 「Settings」 row below the apps, and a
 * phone has no such row, so Setup is the list's last row.
 *
 * @module
 */

import * as React from 'react';
import { Check, Search } from 'lucide-react';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useLauncherApps } from '../hooks/useLauncherApps.js';
import { useServedAppLabel } from '../hooks/useServedAppLabel.js';
import { matchAppBySegment } from '../utils/index.js';
import { SETUP_APP_NAME, SETUP_APP_PACKAGE_ID } from '../console/ConsoleShell.js';
import { workbenchFirst } from '../console/workbenchApp.js';
import { AppMark } from './AppMark.js';

export interface PhoneAppListProps {
  /** The app open now (its route segment or name), checked and highlighted in place. */
  activeAppName?: string;
  /** Called with the picked app. */
  onPick: (app: any) => void;
  /** `sheet` inside the switcher, `page` for `/home`. */
  variant: 'sheet' | 'page';
}

const ROW_CLASS =
  'flex min-h-12 w-full items-center gap-3 rounded-xl border bg-card px-3 text-left text-[15px] font-medium transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring';
/** The current app's row: highlighted where it sits, never moved. */
const CURRENT_ROW_CLASS = 'border-primary/40 bg-primary/5 hover:bg-primary/10';

function isSetupApp(app: { name?: unknown; _packageId?: unknown }): boolean {
  return app?._packageId === SETUP_APP_PACKAGE_ID || app?.name === SETUP_APP_NAME;
}

/**
 * The phone list's order, the desktop switcher's: the workbench first when
 * offered (`workbenchFirst`), the other apps in the launcher's order, Setup
 * last. The app the viewer is in does not change it.
 */
export function phoneAppListOrder<T extends { name?: unknown; _packageId?: unknown }>(launcherApps: readonly T[]): T[] {
  return workbenchFirst([
    ...launcherApps.filter((app) => !isSetupApp(app)),
    ...launcherApps.filter((app) => isSetupApp(app)),
  ]);
}

export function PhoneAppList({ activeAppName, onPick, variant }: PhoneAppListProps) {
  const { t } = useObjectTranslation();
  const { apps: metadataApps } = useMetadata();
  const { apps: launcherApps } = useLauncherApps(metadataApps || []);
  const { appLabel } = useServedAppLabel();
  const [query, setQuery] = React.useState('');

  const current = activeAppName ? matchAppBySegment(launcherApps, activeAppName) : undefined;
  const needle = query.trim().toLocaleLowerCase();
  const matches = (app: any) => !needle || String(appLabel(app) ?? '').toLocaleLowerCase().includes(needle);
  const rows = phoneAppListOrder(launcherApps).filter(matches);

  const row = (app: any) => {
    const isCurrent = app === current;
    return (
      <li key={app.name}>
        <button
          type="button"
          onClick={() => onPick(app)}
          aria-current={isCurrent ? 'true' : undefined}
          data-testid={`phone-app-row-${app.name}`}
          className={cn(ROW_CLASS, isCurrent && CURRENT_ROW_CLASS)}
        >
          <AppMark app={app} size="md" />
          <span className="min-w-0 flex-1 truncate">{appLabel(app)}</span>
          {isCurrent && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
        </button>
      </li>
    );
  };

  const searchLabel = t('layout.appSwitcher.searchApps', { defaultValue: 'Search apps…' });

  return (
    <div
      data-testid={`phone-app-list-${variant}`}
      className={cn('flex min-h-0 flex-col', variant === 'page' ? 'min-h-full' : 'max-h-[80vh]')}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
        {rows.length > 0 ? (
          <ul className="space-y-2" data-testid="phone-app-list-rows">
            {rows.map(row)}
          </ul>
        ) : (
          <p data-testid="phone-app-list-empty" className="px-1 py-6 text-center text-sm text-muted-foreground">
            {t('layout.appSwitcher.noAppsMatch', { defaultValue: 'No apps match' })}
          </p>
        )}
      </div>
      <div
        className={cn(
          'shrink-0 border-t bg-background px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]',
          variant === 'page' && 'sticky bottom-0',
        )}
      >
        <label className="flex h-11 items-center gap-2 rounded-full border bg-muted/50 px-4 text-muted-foreground">
          <Search className="size-4 shrink-0" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchLabel}
            aria-label={searchLabel}
            data-testid="phone-app-list-search"
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
      </div>
    </div>
  );
}
