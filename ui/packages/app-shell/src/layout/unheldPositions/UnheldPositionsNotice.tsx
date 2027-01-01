// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One line over an app's pages: the app ships positions nobody holds, and
 * this person may assign them (objectstack#44221). An app's positions start
 * with no holders, so after an install its actions answer 403 to everyone,
 * the first administrator included, until somebody is assigned. The line says
 * so where the app is opened, and its dialog assigns the positions there.
 *
 * `ConsoleLayout` mounts it only for a caller whose grants admit writing an
 * assignment row, so a member's page makes neither read below. It then reads
 * the positions with their holder counts, and only when one is unheld the
 * caller's delegable scope: the positions the server would let them assign.
 * It grants nothing itself, and a read that fails shows no line, because the
 * app underneath works as it did.
 *
 * The line never moves a page that is drawn (objectstack#45875). Its reads
 * answer after the page's own often enough that a line put above the page then
 * pushed the rows out from under the pointer. So on the page that is open when
 * the answer arrives it lies over the page's lower part, out of the flow, and
 * steps aside at the first press or typing in the page, so no control stays
 * under it. A phone has no room beside the rows, so there it is not drawn on
 * that page at all (objectstack#47411). From the next page on it stands above
 * the page, in the flow from that page's first frame. ⛔ Never hold its place
 * while the reads are pending: every administrator of an app with nothing to
 * say would get the empty strip.
 *
 * 「Don't show again」 is kept in this browser for this person, organization
 * and app, by the names of the positions listed at the time: a position a
 * later version of the app adds shows the line again.
 */

import * as React from 'react';
import { Button, cn } from '@object-ui/components';
import { useAuth, type DelegableScope } from '@object-ui/auth';
import { UsersRound } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useMetadataClient } from '../../views/metadata-admin/useMetadata.js';
import type { ServedPosition } from '../../views/setup/positions/positionsModel.js';
import { useUnheldPositionsCopy } from './unheldPositionsCopy.js';
import {
  openPageOf,
  putAwayStorage,
  readPutAway,
  showsNotice,
  unheldPositionsOf,
  writePutAway,
  type PutAwayScope,
} from './unheldPositionsModel.js';

// The dialog, with the Members tab's add dialog inside it, loads when it opens.
const UnheldPositionsDialog = React.lazy(() =>
  import('./UnheldPositionsDialog.js').then((m) => ({ default: m.UnheldPositionsDialog })),
);

export interface UnheldPositionsNoticeProps {
  /** The package of the open app. */
  packageId: string;
  appLabel: string;
}

interface Answer {
  /** What was asked, so an answer about another app, organization or person is never drawn. */
  key: string;
  unheld: ServedPosition[];
  report: DelegableScope | null;
  /** The page it arrived on, which the line lies over; `null` once another page was opened. */
  over: string | null;
  /** The person pressed or typed in that page, so the line is not drawn over it. */
  aside: boolean;
}

export function UnheldPositionsNotice({ packageId, appLabel }: UnheldPositionsNoticeProps): React.ReactElement | null {
  const client = useMetadataClient();
  const { user, activeOrganization, describeDelegableScope } = useAuth();
  const c = useUnheldPositionsCopy();
  const userId = user?.id ?? null;
  const organizationId = activeOrganization?.id ?? null;
  const key = JSON.stringify([userId, organizationId, packageId]);

  const page = openPageOf(useLocation().pathname);

  const [answer, setAnswer] = React.useState<Answer | null>(null);
  const [putAwayHere, setPutAwayHere] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);
  /** Bumped when the dialog closes after an assignment: the counts are read again. */
  const [round, setRound] = React.useState(0);

  // Held in refs, never keyed on their identity: the effect re-runs on what is asked.
  const current = React.useRef({ client, describeDelegableScope, page });
  React.useEffect(() => {
    current.current = { client, describeDelegableScope, page };
  });
  React.useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    const read = async () => {
      const { client: from, describeDelegableScope: describe } = current.current;
      const positions = await from.list<ServedPosition>('position', { include: 'grants' });
      if (cancelled) return;
      const candidates = positions.filter((p) => p._packageId === packageId && p._holderCount === 0);
      const report = candidates.length > 0 ? await describe() : null;
      if (cancelled) return;
      const unheld = unheldPositionsOf(candidates, packageId, report);
      const arrivedOn = current.current.page;
      // Read again after an assignment, the line keeps the place it has.
      setAnswer((prev) => ({
        key,
        unheld,
        report,
        over: prev?.key === key ? prev.over : arrivedOn,
        aside: prev?.key === key && prev.aside,
      }));
    };
    read().catch(() => {
      /* no line: the app underneath works as it did, and Setup says why a read is refused */
    });
    return () => {
      cancelled = true;
    };
  }, [key, userId, packageId, round]);

  // Set during the render that draws the next page, so the line is above that page in its first frame.
  if (answer !== null && answer.over !== null && answer.over !== page) setAnswer({ ...answer, over: null });

  const scope: PutAwayScope = { userId: userId ?? '', organizationId, packageId };
  const shown =
    userId !== null &&
    answer !== null &&
    answer.key === key &&
    putAwayHere !== key &&
    (open || showsNotice(answer.unheld, readPutAway(putAwayStorage(), scope)));

  const line = React.useRef<HTMLDivElement>(null);
  const lies = shown && answer.over !== null && !answer.aside && !open;
  React.useEffect(() => {
    if (!lies) return undefined;
    // Heard on the way down, so no field can keep the event from the line, and
    // answered in a task of its own. ⛔ Never set state inside the listener, nor
    // in a microtask, which runs before React's own listener too: the browser
    // lets React render between two listeners of one event, before React has
    // read what was typed. A field with an update waiting is then
    // written back to its old value, and the letter is gone.
    let turn: ReturnType<typeof setTimeout> | undefined;
    const stepAside = (event: Event) => {
      if (turn === undefined && event.target instanceof Node && !line.current?.contains(event.target)) {
        turn = setTimeout(() => setAnswer((prev) => prev && { ...prev, aside: true }));
      }
    };
    document.addEventListener('pointerdown', stepAside, true);
    document.addEventListener('input', stepAside, true);
    return () => {
      clearTimeout(turn);
      document.removeEventListener('pointerdown', stepAside, true);
      document.removeEventListener('input', stepAside, true);
    };
  }, [lies]);

  if (!shown) return null;
  const { unheld, report, over, aside } = answer;
  if (over !== null && aside) return null;

  return (
    <>
      <div
        ref={line}
        role="status"
        data-testid="unheld-positions-notice"
        data-package={packageId}
        // The print stylesheet takes it off paper, where it lay on the rows of every sheet.
        data-print-hide=""
        className={cn(
          'flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm',
          over === null
            ? 'border-b bg-muted/40'
            : // Above what a page keeps at its bottom edge (a list's record count, a form's or a
              // record's Save bar), clear of the sidebar at the start, and under every dialog.
              // ⛔ Not below `md`, where it lies on the rows and takes their press.
              'max-md:hidden fixed bottom-20 start-[calc(var(--sidebar-width)+1rem)] max-w-xl z-30 rounded-lg border bg-background shadow-lg',
        )}
      >
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
          <UsersRound className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p className="min-w-0 flex-1">{c('line', { app: appLabel, n: unheld.length })}</p>
        </div>
        <div className="flex shrink-0 gap-2 max-sm:ms-7">
          <Button size="sm" className="h-8" onClick={() => setOpen(true)} data-testid="unheld-positions-assign">
            {c('assign')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8"
            onClick={() => {
              writePutAway(putAwayStorage(), scope, unheld.map((p) => p.name));
              setPutAwayHere(key);
            }}
            data-testid="unheld-positions-put-away"
          >
            {c('putAway')}
          </Button>
        </div>
      </div>
      {open && report && (
        <React.Suspense fallback={null}>
          <UnheldPositionsDialog
            appLabel={appLabel}
            names={unheld.map((p) => p.name)}
            report={report}
            onClose={(changed) => {
              setOpen(false);
              if (changed) setRound((n) => n + 1);
            }}
          />
        </React.Suspense>
      )}
    </>
  );
}
