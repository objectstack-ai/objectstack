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
 * tiles offer, in the switchers' one order (`appSwitcherOrder`, which the
 * desktop sidebar's app menu draws too), less the workbench: it is the home,
 * which the bottom bar opens, not an app to switch to (objectstack#46639). The
 * apps stand as served, and Setup last — the
 * desktop draws Setup as its menu's 「Settings」 row below the apps, and a
 * phone has no such row, so Setup is the list's last row.
 *
 * In the sheet an app that has areas (objectstack#46242) shows them in its row's
 * card, four in a row: the open app's at once, another app's from the arrow at
 * the end of its row. The page at `/home` lists apps alone.
 *
 * @module
 */

import * as React from 'react';
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useLauncherApps } from '../hooks/useLauncherApps.js';
import { useServedAppLabel } from '../hooks/useServedAppLabel.js';
import { matchAppBySegment } from '../utils/index.js';
import { appIdentityKey, isSameApp } from '../utils/appRoute.js';
import { appSwitcherOrder, isSwitchedOn, isWorkbenchApp } from '../console/workbenchApp.js';
import { AppMark } from './AppMark.js';
import { AppAreaGrid, MenuAppAreas, useAreaLabel, type AreasOf } from './MenuAppAreas.js';
import type { OpenAppAreas } from './appAreas.js';
import type { AreaNavigation } from './useAreaNavigation.js';

export interface PhoneAppListProps {
  /** The app open now (its route segment or its `appIdentityKey`), checked and highlighted in place. */
  activeAppName?: string;
  /** Called with the picked app. */
  onPick: (app: any) => void;
  /** `sheet` inside the switcher, `page` for `/home`. */
  variant: 'sheet' | 'page';
  /** With `sheet`: the open app's areas, as the sidebar shows them. */
  openAreas?: OpenAppAreas | null;
  /** With `sheet`: called when a press opens an area, so the sheet closes. */
  onAreaOpened?: () => void;
  /**
   * With `sheet`: opens the areas. The caller's, because an answer about a
   * record can come after the sheet has closed.
   */
  areaNavigation?: AreaNavigation;
}

/** How an app's name reads and answers in every row. */
const ROW_TEXT_CLASS =
  'text-start text-[15px] font-medium transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring';
const ROW_CLASS =
  `flex min-h-12 w-full items-center gap-3 rounded-xl border bg-card px-3 ${ROW_TEXT_CLASS}`;
/** The row's name inside the card of an app with areas, which carries the border. */
const CARD_ROW_CLASS =
  `flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 ${ROW_TEXT_CLASS}`;
const NO_AREAS: AreasOf = () => null;
/** The current app's row: highlighted where it sits, never moved. */
const CURRENT_ROW_CLASS = 'border-primary/40 bg-primary/5 hover:bg-primary/10';

export function PhoneAppList(props: PhoneAppListProps) {
  const { apps } = useMetadata();
  const { apps: launcherApps } = useLauncherApps(apps || []);
  if (props.variant === 'page') return <PhoneAppRows {...props} areasOf={NO_AREAS} />;
  return (
    <MenuAppAreas apps={apps || []} listed={launcherApps} open={props.openAreas ?? null}>
      {(areasOf) => <PhoneAppRows {...props} areasOf={areasOf} />}
    </MenuAppAreas>
  );
}

function PhoneAppRows({
  activeAppName,
  onPick,
  variant,
  openAreas,
  onAreaOpened,
  areaNavigation,
  areasOf,
}: PhoneAppListProps & { areasOf: AreasOf }) {
  const { t } = useObjectTranslation();
  const { apps: metadataApps } = useMetadata();
  const apps = metadataApps || [];
  const { apps: launcherApps } = useLauncherApps(apps);
  const { appLabel } = useServedAppLabel();
  const [query, setQuery] = React.useState('');
  // The apps whose areas the reader opened or closed; the open app's start open.
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  const areaLabel = useAreaLabel();

  const current = activeAppName
    ? matchAppBySegment(apps.filter(isSwitchedOn), activeAppName)
    : undefined;
  const needle = query.trim().toLocaleLowerCase();
  const matches = (text: string) => text.toLocaleLowerCase().includes(needle);
  const areaHits = (app: any) => (needle ? (areasOf(app)?.areas ?? []).filter((area) => matches(areaLabel(area))) : []);
  const rows = appSwitcherOrder(launcherApps).filter(
    (app: any) =>
      !isWorkbenchApp(app) && (!needle || matches(String(appLabel(app) ?? '')) || areaHits(app).length > 0),
  );

  const row = (app: any) => {
    const isCurrent = isSameApp(app, current);
    const key = appIdentityKey(apps, app) ?? app.name;
    const view = areasOf(app);
    if (view) {
      const hits = areaHits(app);
      const areasOpen = hits.length > 0 || (expanded[key] ?? isCurrent);
      const areasLabel = t('layout.appSwitcher.areasOf', { defaultValue: 'Areas of {{app}}', app: appLabel(app) });
      return (
        <li key={key} className={cn('rounded-xl border bg-card', isCurrent && 'border-primary/40')}>
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => {
                onPick(app);
              }}
              aria-current={isCurrent ? 'true' : undefined}
              data-testid={`phone-app-row-${key}`}
              className={CARD_ROW_CLASS}
            >
              <AppMark app={app} size="md" />
              <span className="min-w-0 flex-1 truncate">{appLabel(app)}</span>
            </button>
            {/* What a search found is shown as found: there is nothing to close. */}
            {hits.length === 0 && (
              <button
                type="button"
                aria-label={areasLabel}
                aria-expanded={areasOpen}
                onClick={() => setExpanded((prev) => ({ ...prev, [key]: !areasOpen }))}
                data-testid={`phone-app-toggle-${key}`}
                className="flex size-12 shrink-0 items-center justify-center rounded-xl text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                {areasOpen ? (
                  <ChevronDown className="size-5" aria-hidden />
                ) : (
                  <ChevronRight className="size-5 rtl:rotate-180" aria-hidden />
                )}
              </button>
            )}
          </div>
          {areasOpen && (
            <AppAreaGrid
              variant="sheet"
              label={areasLabel}
              areas={hits.length > 0 ? hits : view.areas}
              activeAreaId={isCurrent ? openAreas?.activeAreaId : null}
              onPick={(areaId) => {
                areaNavigation?.openAreaMenu(view, areaId);
                onAreaOpened?.();
              }}
              testIdPrefix={`phone-app-${key}`}
            />
          )}
        </li>
      );
    }
    return (
      <li key={key}>
        <button
          type="button"
          onClick={() => onPick(app)}
          aria-current={isCurrent ? 'true' : undefined}
          data-testid={`phone-app-row-${key}`}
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
