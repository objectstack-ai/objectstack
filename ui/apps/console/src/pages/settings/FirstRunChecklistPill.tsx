// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * <FirstRunChecklistPill> — 「Initial setup n/m」 at the bottom of the sidebar
 * (objectstack#36739, after Attio's 「Getting started 2/6」), drawn into
 * app-shell's `SidebarFooterSlotProvider` by the console's permissions scope,
 * so it is in every app.
 *
 * - Only for the administrator the checklist is for (`useFirstRunChecklist`
 *   answers `null` for anyone else, a member included).
 * - It reads the rows done of the rows drawn, optional ones included, and
 *   stays until EVERY row drawn is done, optional ones included
 *   (`completion.allDone`, objectstack#39042), or until this administrator
 *   hid the checklist on this device. It is the checklist's only place on a
 *   desktop app page, so a row left optional is never left without a way in.
 * - A press opens the checklist in place, in a popover beside the pill; a row's
 *   link closes it as the page it opens loads. Opening it reads every row this
 *   load drew from the device's kept answers (`readNow`, objectstack#42699).
 * - From 768 px up it sits in the sidebar's footer; while the sidebar is folded
 *   to its icon rail it keeps only its icon, the count staying in its
 *   accessible name and tooltip. On a phone, which has no
 *   resident sidebar, it sits after the app's menu on the app's home page.
 *
 * Once it has stood aside, the account menu carries the way back
 * (objectstack#39042): <FirstRunChecklistMenuItem>, drawn into app-shell's
 * `AccountMenuSlotProvider`, reopens the full list in a dialog that
 * <FirstRunChecklistLookBack> holds outside the menu. While it stands aside
 * the provider reads nothing on a full page load (`wasStoodAside`); the item
 * is drawn from the device's record of that, and opening it is what reads.
 *
 * @module
 */

import { createContext, useContext, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ListChecks, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenuItem,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@object-ui/components';
import type { SidebarFooterSlotPlace } from '@object-ui/app-shell';
import { useObjectTranslation } from '@object-ui/i18n';
import { FirstRunChecklist } from './FirstRunChecklist';
import { useFirstRunChecklist, useFirstRunChecklistEntry } from './firstRunChecklistState';

export function FirstRunChecklistPill({ where }: { where: SidebarFooterSlotPlace }) {
  const { t } = useObjectTranslation();
  const data = useFirstRunChecklist();
  const entry = useFirstRunChecklistEntry();
  const location = useLocation();
  // The popover is open on the page it was opened on. A row's link that opens
  // another page closes it for good: the record is cleared while rendering
  // the new page (no effect to run), so coming Back to the page it was opened
  // on does not open it again by itself.
  const here = `${location.pathname}${location.search}`;
  const [openOn, setOpenOn] = useState<string | null>(null);
  if (openOn !== null && openOn !== here) setOpenOn(null);
  const open = openOn === here;
  const setOpen = (next: boolean) => {
    if (next) entry?.readNow();
    setOpenOn(next ? here : null);
  };

  if (!data || data.dismissed || data.completion.allDone) return null;
  const { done, total } = data.completion;
  const label = t('console.firstRunChecklist.pill.label');
  const count = t('console.firstRunChecklist.pill.count', { done, total });
  const phone = where === 'phoneAppHome';

  // On a phone the pill is the app home's last row, and the page's own end
  // padding does not scroll out from under the bottom bar there (the route
  // slot is `h-full` and the page overflows it), so the slot keeps the bar's
  // height (3.5 rem plus the safe area, as `ConsoleLayout` sizes it) free
  // below the pill itself.
  return (
    <div
      className={cn(phone && 'px-4 pt-2 pb-[calc(1rem+3.5rem+env(safe-area-inset-bottom))]')}
      data-testid="first-run-checklist-pill-slot"
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              'flex w-full min-w-0 items-center gap-2 rounded-md border border-sidebar-border bg-background/60 px-2 py-1.5 text-start text-sm',
              'transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
              'group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0',
              phone && 'min-h-11 rounded-xl bg-card px-3',
            )}
            aria-label={t('console.firstRunChecklist.pill.aria', { done, total })}
            title={t('console.firstRunChecklist.pill.aria', { done, total })}
            data-testid="first-run-checklist-pill"
            data-done={done}
            data-total={total}
          >
            <ListChecks className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1 truncate font-medium group-data-[collapsible=icon]:hidden">{label}</span>
            <span
              className="shrink-0 rounded-full bg-primary/10 px-1.5 py-px text-xs font-medium tabular-nums text-primary group-data-[collapsible=icon]:hidden"
              data-testid="first-run-checklist-pill-count"
            >
              {count}
            </span>
          </button>
        </PopoverTrigger>
        {/* No taller than the space on the side it opens to: on a phone it opens
            above the pill, which leaves less than the screen
            (objectstack#43333). The checklist scrolls its rows inside. */}
        <PopoverContent
          side={phone ? 'top' : 'right'}
          align={phone ? 'center' : 'end'}
          sideOffset={8}
          collisionPadding={8}
          className="flex max-h-[min(36rem,var(--radix-popover-content-available-height))] w-[min(28rem,calc(100vw-1rem))] flex-col p-0"
          data-testid="first-run-checklist-popover"
        >
          <FirstRunChecklist placement="popover" onClose={() => setOpen(false)} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * Opens the look-back dialog; `null` where no <FirstRunChecklistLookBack> is
 * mounted.
 */
const LookBackContext = createContext<(() => void) | null>(null);

/**
 * Holds the dialog the account menu's 「Initial setup」 item opens: outside the
 * menu, which closes as the item is chosen. Like the pill's popover, the
 * dialog is open on the page it was opened on, so a row's link that opens
 * another page closes it, and coming Back does not open it again.
 *
 * Opening it asks the provider to read a checklist it left unread because it
 * stands aside; the dialog says it is loading until the reading is in, and
 * closes if the reading finds the checklist is no longer this session's.
 */
export function FirstRunChecklistLookBack({ children }: { children: ReactNode }) {
  const { t } = useObjectTranslation();
  const data = useFirstRunChecklist();
  const entry = useFirstRunChecklistEntry();
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;
  const [openOn, setOpenOn] = useState<string | null>(null);
  if (openOn !== null && openOn !== here) setOpenOn(null);
  const open = openOn === here && (data !== null || Boolean(entry?.standsAside));
  const openLookBack = () => {
    entry?.reopen();
    setOpenOn(here);
  };
  return (
    <LookBackContext.Provider value={openLookBack}>
      {children}
      <Dialog open={open} onOpenChange={(next) => setOpenOn(next ? here : null)}>
        <DialogContent
          className="max-h-[min(40rem,calc(100dvh-2rem))] w-[min(32rem,calc(100vw-1rem))] max-w-none gap-0 overflow-y-auto p-0"
          aria-describedby={undefined}
          data-testid="first-run-checklist-dialog"
        >
          <DialogTitle className="sr-only">{t('console.firstRunChecklist.accountMenuItem')}</DialogTitle>
          {!open ? null : data ? (
            <FirstRunChecklist placement="dialog" onClose={() => setOpenOn(null)} />
          ) : (
            <div
              role="status"
              className="flex items-center gap-2 p-6 text-sm text-muted-foreground"
              data-testid="first-run-checklist-dialog-loading"
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              {t('common.loading')}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </LookBackContext.Provider>
  );
}

/**
 * 「Initial setup」 in the account menu, for the administrator the checklist is
 * for, once the sidebar's entry has stood aside: every row done, or the
 * checklist hidden on this device, as this load read it or, with nothing read,
 * as the device remembers it for this capability set. While the entry is shown
 * it is the way in, and the menu carries nothing.
 */
export function FirstRunChecklistMenuItem() {
  const { t } = useObjectTranslation();
  const entry = useFirstRunChecklistEntry();
  const openLookBack = useContext(LookBackContext);
  if (!entry?.standsAside || !openLookBack) return null;
  return (
    <DropdownMenuItem onSelect={openLookBack} className="cursor-pointer" data-testid="first-run-checklist-menu-item">
      <ListChecks className="me-2 h-4 w-4" aria-hidden />
      {t('console.firstRunChecklist.accountMenuItem')}
    </DropdownMenuItem>
  );
}
