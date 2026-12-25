// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One line above an app's pages: the app ships positions nobody holds, and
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
 * 「Don't show again」 is kept in this browser for this person, organization
 * and app, by the names of the positions listed at the time: a position a
 * later version of the app adds shows the line again.
 */

import * as React from 'react';
import { Button } from '@object-ui/components';
import { useAuth, type DelegableScope } from '@object-ui/auth';
import { UsersRound } from 'lucide-react';
import { useMetadataClient } from '../../views/metadata-admin/useMetadata.js';
import type { ServedPosition } from '../../views/setup/positions/positionsModel.js';
import { useUnheldPositionsCopy } from './unheldPositionsCopy.js';
import {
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
}

export function UnheldPositionsNotice({ packageId, appLabel }: UnheldPositionsNoticeProps): React.ReactElement | null {
  const client = useMetadataClient();
  const { user, activeOrganization, describeDelegableScope } = useAuth();
  const c = useUnheldPositionsCopy();
  const userId = user?.id ?? null;
  const organizationId = activeOrganization?.id ?? null;
  const key = JSON.stringify([userId, organizationId, packageId]);

  const [answer, setAnswer] = React.useState<Answer | null>(null);
  const [putAwayHere, setPutAwayHere] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);
  /** Bumped when the dialog closes after an assignment: the counts are read again. */
  const [round, setRound] = React.useState(0);

  // Held in refs, never keyed on their identity: the effect re-runs on what is asked.
  const readers = React.useRef({ client, describeDelegableScope });
  React.useEffect(() => {
    readers.current = { client, describeDelegableScope };
  });
  React.useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    const read = async () => {
      const { client: from, describeDelegableScope: describe } = readers.current;
      const positions = await from.list<ServedPosition>('position', { include: 'grants' });
      if (cancelled) return;
      const candidates = positions.filter((p) => p._packageId === packageId && p._holderCount === 0);
      const report = candidates.length > 0 ? await describe() : null;
      if (!cancelled) setAnswer({ key, unheld: unheldPositionsOf(candidates, packageId, report), report });
    };
    read().catch(() => {
      /* no line: the app underneath works as it did, and Setup says why a read is refused */
    });
    return () => {
      cancelled = true;
    };
  }, [key, userId, packageId, round]);

  if (!userId || answer === null || answer.key !== key || putAwayHere === key) return null;
  const scope: PutAwayScope = { userId, organizationId, packageId };
  const { unheld, report } = answer;
  if (!open && !showsNotice(unheld, readPutAway(putAwayStorage(), scope))) return null;

  return (
    <>
      <div
        role="status"
        data-testid="unheld-positions-notice"
        data-package={packageId}
        className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-muted/40 px-4 py-2 text-sm"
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
