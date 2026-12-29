// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useObjectTranslation } from '@object-ui/i18n';
import { UPGRADE_NOTICES_PATH } from '../../views/setup/accessDirectoryRef.js';
import type { ClosedPermissionSet } from './closedSets.js';

/**
 * The permission sets an app update leaves granting nothing, because the
 * adjustment made to each here does not fit the app's new version: each set,
 * how many people hold it (a number, nobody, or not read), the way back, and
 * last the server's reason. Drawn as a caution inside an install result, whose
 * install succeeded, and (`pending`) in the confirm of an update that was
 * stopped for another finding, where nothing has happened yet. Nothing when
 * there is none.
 */
export function ClosedSetsNote({ sets, pending }: { sets: readonly ClosedPermissionSet[] | undefined; pending?: boolean }) {
  const { t } = useObjectTranslation();
  if (!sets || sets.length === 0) return null;
  const k = 'marketplace.install.closedSets';
  const holders = (count: number | null) =>
    count === null ? t(`${k}.holdersUnread`) : count === 0 ? t(`${k}.holdersNone`) : t(`${k}.holders`, { count });
  const reasons = sets.filter((set) => set.reason);
  return (
    <div
      role={pending ? undefined : 'alert'}
      data-testid="closed-sets"
      className="mt-2 flex items-start gap-2 whitespace-normal rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-subtle-foreground"
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{t(pending ? `${k}.pending` : `${k}.done`)}</p>
        <ul className="space-y-1">
          {sets.map((set) => (
            <li key={`${set.packageId} ${set.permissionSet}`} className="break-words" data-testid="closed-set" data-set={set.permissionSet}>
              {t(`${k}.set`, { set: set.label })} {holders(set.holderCount)}
            </li>
          ))}
        </ul>
        {pending ? null : (
          <Link to={UPGRADE_NOTICES_PATH} className="inline-block font-medium underline" data-testid="closed-sets-open">
            {t(`${k}.open`)}
          </Link>
        )}
        <p>{t(pending ? `${k}.wayBackPending` : `${k}.wayBack`)}</p>
        {reasons.map((set) => (
          <p key={`${set.packageId} ${set.permissionSet}`} className="break-words text-xs opacity-80" data-testid="closed-set-reason">
            {t(`${k}.reason`, { reason: sets.length > 1 ? `${set.label}: ${set.reason}` : set.reason })}
          </p>
        ))}
      </div>
    </div>
  );
}
