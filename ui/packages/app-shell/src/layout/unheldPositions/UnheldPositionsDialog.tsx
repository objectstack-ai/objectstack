// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Assign an app's positions nobody holds, without leaving the app
 * (objectstack#44221): one row per position, with 「Assign to me」 and
 * 「Choose people」, which opens the Members tab's own add dialog. Both write
 * through `addMembers`, the tab's write, as the signed-in user.
 *
 * The positions and the permission sets are read when the dialog opens, and no
 * button is offered before both are in: a position that makes its holder an
 * administrator says so on its row before the click. A delegated administrator
 * must name a department inside their own, so they are offered only
 * 「Choose people」, whose dialog asks for it.
 *
 * What the console offers a person is read once per page load, so after a
 * person assigns a position to themselves the page is reloaded when the dialog
 * closes. Where the page underneath may hold something the person has not saved
 * it is not: the dialog says so and offers a Reload button.
 */

import * as React from 'react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
  cn,
} from '@object-ui/components';
import { useAuth, type DelegableScope } from '@object-ui/auth';
import { AdministratorCapabilityNotice } from '@object-ui/fields';
import { useLocalization, useObjectTranslation } from '@object-ui/i18n';
import { saveOutcomeMessage, useAdapter, useMetadata } from '@object-ui/react';
import { hasUnsavedEdits } from '../../chrome/unsavedEdits.js';
import { membershipOrganization } from '../../views/metadata-admin/organization-members.js';
import { useMetadataClient } from '../../views/metadata-admin/useMetadata.js';
import type { ServedPermissionSetUsage } from '../../views/setup/permission-sets/permissionSetsModel.js';
import { setCarriesAdministratorCapability } from '../../views/setup/permission-sets/permissionSetAdjustment.js';
import { listedSetsOf, type ServedPosition } from '../../views/setup/positions/positionsModel.js';
import { AddMembersDialog, type AddMembersChoice } from '../../views/setup/positions/members/AddMembersDialog.js';
import { addMembers, reasonOf, said, type AddMembersTarget } from '../../views/setup/positions/members/addMembersWrite.js';
import { useMembersCopy } from '../../views/setup/positions/members/membersCopy.js';
import { calendarZone, delegatePlaceableUnits, isHolding } from '../../views/setup/positions/members/membersModel.js';
import {
  UNIT_OBJECT,
  readAnchorUnits,
  readCandidates,
  readMembersData,
  type MembersReadSource,
} from '../../views/setup/positions/members/membersReads.js';
import { useUnheldPositionsCopy } from './unheldPositionsCopy.js';
import { positionLabelOf } from './unheldPositionsModel.js';

export interface UnheldPositionsDialogProps {
  appLabel: string;
  /** The positions to assign, in the notice's order. They stay listed once assigned. */
  names: string[];
  /** The caller's delegable scope, as the notice read it. */
  report: DelegableScope;
  /** `changed` when a position was assigned, so the notice reads the counts again. */
  onClose: (changed: boolean) => void;
}

interface Row {
  name: string;
  label: string;
  description: string;
  /** One of its sets makes a holder an administrator. */
  administrator: boolean;
}

/**
 * Whether a reload could drop something the person entered: edits a page
 * registered, a form on the page (a create or edit page keeps its entry in the
 * form and registers nothing), or a text not sent yet, such as a chat message.
 */
function pageMayHoldInput(): boolean {
  return (
    hasUnsavedEdits() ||
    document.querySelector('main form') !== null ||
    [...document.querySelectorAll('textarea')].some((area) => area.value.trim() !== '')
  );
}

type Read = { state: 'loading' } | { state: 'failed'; said: string } | { state: 'ready'; rows: Row[] };

function rowsOf(names: readonly string[], positions: readonly ServedPosition[], sets: readonly ServedPermissionSetUsage[]): Row[] {
  const administratorSets = new Set(sets.filter(setCarriesAdministratorCapability).map((s) => s.name));
  return names.flatMap((name) => {
    const position = positions.find((p) => p.name === name);
    if (!position) return [];
    return {
      name,
      label: positionLabelOf(position),
      description: typeof position.description === 'string' ? position.description : '',
      administrator: listedSetsOf(position).some((set) => administratorSets.has(set)),
    };
  });
}

export function UnheldPositionsDialog({ appLabel, names, report, onClose }: UnheldPositionsDialogProps): React.ReactElement {
  const c = useUnheldPositionsCopy();
  const { c: membersC } = useMembersCopy();
  const client = useMetadataClient();
  const adapter = useAdapter() as unknown as (MembersReadSource & AddMembersTarget) | null;
  const { user, activeOrganization } = useAuth();
  const { objects } = useMetadata();
  const { t } = useObjectTranslation();
  const { timezone } = useLocalization();
  const zone = calendarZone(timezone);
  const userId = user?.id ?? null;
  const organizationId = activeOrganization?.id ?? null;
  const unitsRegistered = (objects ?? []).some((o) => (o as { name?: unknown } | null)?.name === UNIT_OBJECT);
  const memberOrganization = membershipOrganization(organizationId, objects);
  const placeable = delegatePlaceableUnits(report);

  const [read, setRead] = React.useState<Read>({ state: 'loading' });
  const [round, setRound] = React.useState(0);
  /** Who was assigned here, by position. */
  const [assigned, setAssigned] = React.useState<ReadonlyMap<string, 'self' | 'others'>>(new Map());
  /** The page may hold unsaved input, asked when the person assigned a position to themselves. */
  const [inputHeld, setInputHeld] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [refusals, setRefusals] = React.useState<Readonly<Record<string, string>>>({});
  /** The position people are being chosen for, and the clock as of opening its dialog. */
  const [choosing, setChoosing] = React.useState<{ row: Row; nowMs: number } | null>(null);

  // The client and the names are read when the dialog opens, never keyed on their identity.
  const asked = React.useRef({ client, names });
  React.useEffect(() => {
    let cancelled = false;
    const { client: from, names: listed } = asked.current;
    Promise.all([
      from.list<ServedPosition>('position', { include: 'grants' }),
      from.list<ServedPermissionSetUsage>('permission', { include: 'usage' }),
    ]).then(
      ([positions, sets]) => !cancelled && setRead({ state: 'ready', rows: rowsOf(listed, positions, sets) }),
      (err) => !cancelled && setRead({ state: 'failed', said: said(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [round]);

  const reloadOwed = [...assigned.values()].includes('self');

  const close = () => {
    if (reloadOwed && !inputHeld) window.location.reload();
    else onClose(assigned.size > 0);
  };

  /** Write one add; answers the refusal text, or `null` when every person landed. */
  const assign = async (row: Row, choice: AddMembersChoice): Promise<string | null> => {
    if (!adapter) return membersC('write.refused');
    try {
      const { rows, people } = await readMembersData(adapter, row.name, { unitsRegistered });
      const { added, refusal } = await addMembers(adapter, choice, {
        position: row.name,
        rows,
        activeOrganizationId: organizationId,
        zone,
        nameOf: (id) => people.get(id)?.label,
        outcomeOf: (err) => saveOutcomeMessage(err, t),
        c: membersC,
      });
      if (added.length > 0) {
        const self = userId !== null && added.includes(userId);
        if (self) setInputHeld(pageMayHoldInput());
        setAssigned((prev) => new Map(prev).set(row.name, self || prev.get(row.name) === 'self' ? 'self' : 'others'));
      }
      return refusal;
    } catch (err) {
      return membersC('write.failed', { reason: reasonOf(err, membersC) });
    }
  };

  const assignSelf = async (row: Row) => {
    if (!userId) return;
    setBusy(row.name);
    setRefusals((prev) => ({ ...prev, [row.name]: '' }));
    try {
      const refusal = await assign(row, {
        userIds: [userId],
        endDay: null,
        businessUnitId: null,
        reason: '',
        labels: { [userId]: user?.name || user?.email || userId },
      });
      if (refusal !== null) setRefusals((prev) => ({ ...prev, [row.name]: refusal }));
    } finally {
      setBusy(null);
    }
  };

  if (choosing && adapter) {
    const { row, nowMs } = choosing;
    return (
      <AddMembersDialog
        positionLabel={row.label}
        zone={zone}
        nowMs={nowMs}
        organizationMembersOnly={memberOrganization !== null}
        administrator={row.administrator}
        loadCandidates={async () => {
          const { rows } = await readMembersData(adapter, row.name, { unitsRegistered });
          const holding = new Set(rows.filter((r) => isHolding(r, nowMs)).map((r) => r.userId));
          return readCandidates(adapter, { organizationId: memberOrganization, holding, unitsRegistered });
        }}
        loadUnits={unitsRegistered ? () => readAnchorUnits(adapter, placeable) : undefined}
        unitRequired={placeable !== null}
        said={said}
        onAdd={(choice) => assign(row, choice)}
        onClose={() => setChoosing(null)}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(next) => !next && busy === null && close()}>
      <DialogContent className="sm:max-w-xl" data-testid="unheld-positions-dialog">
        <DialogHeader>
          <DialogTitle>{c('title', { app: appLabel })}</DialogTitle>
          <DialogDescription>{c('subtitle')}</DialogDescription>
        </DialogHeader>

        {read.state === 'loading' ? (
          <div className="space-y-2" role="status" aria-label={c('loading')} data-testid="unheld-positions-loading">
            {names.map((name) => (
              <Skeleton key={name} className="h-14 w-full" />
            ))}
          </div>
        ) : read.state === 'failed' ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert" data-testid="unheld-positions-read-failed">
            <span className="flex-1 text-destructive">
              {read.said ? c('readFailed', { reason: read.said }) : c('readFailedNoReason')}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setRead({ state: 'loading' });
                setRound((n) => n + 1);
              }}
            >
              {c('retry')}
            </Button>
          </div>
        ) : (
          <ul className="max-h-[55vh] divide-y overflow-y-auto rounded-md border" data-testid="unheld-positions-list">
            {read.rows.map((row) => {
              const holder = assigned.get(row.name);
              return (
                <li key={row.name} className="space-y-2 px-3 py-3" data-testid="unheld-positions-row" data-position={row.name}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <div className={cn('min-w-0 flex-1', !holder && 'basis-56')}>
                      <div className="text-sm font-medium">{row.label}</div>
                      {row.description && <div className="text-xs text-muted-foreground">{row.description}</div>}
                    </div>
                    {holder ? (
                      <Badge variant="secondary" data-testid="unheld-positions-held">
                        {c(holder === 'self' ? 'heldBySelf' : 'held')}
                      </Badge>
                    ) : (
                      <div className="flex shrink-0 gap-2">
                        {placeable === null && (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-8"
                            disabled={busy !== null}
                            aria-label={c('assignSelfOf', { position: row.label })}
                            onClick={() => void assignSelf(row)}
                            data-testid="unheld-positions-assign-self"
                          >
                            {busy === row.name ? c('working') : c('assignSelf')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8"
                          disabled={busy !== null}
                          aria-label={c('chooseOf', { position: row.label })}
                          onClick={() => setChoosing({ row, nowMs: Date.now() })}
                          data-testid="unheld-positions-choose"
                        >
                          {c('choose')}
                        </Button>
                      </div>
                    )}
                  </div>
                  {row.administrator && !holder && <AdministratorCapabilityNotice />}
                  {refusals[row.name] && (
                    <p
                      className="whitespace-pre-line text-sm text-destructive"
                      role="alert"
                      data-testid="unheld-positions-refusal"
                    >
                      {refusals[row.name]}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {reloadOwed && (
          <p className="text-sm text-muted-foreground" role="status" data-testid="unheld-positions-reload-line">
            {c(inputHeld ? 'reloadByHand' : 'reloadOnClose')}
          </p>
        )}
        <DialogFooter className="gap-2">
          {reloadOwed && inputHeld && (
            <Button variant="outline" onClick={() => window.location.reload()} data-testid="unheld-positions-reload">
              {c('reload')}
            </Button>
          )}
          <Button
            variant={reloadOwed && !inputHeld ? 'default' : 'outline'}
            disabled={busy !== null}
            onClick={close}
            data-testid="unheld-positions-done"
          >
            {c('done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
