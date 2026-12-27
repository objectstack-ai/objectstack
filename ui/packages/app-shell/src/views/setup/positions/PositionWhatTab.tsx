// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The position page's "What they can do" tab (objectstack#41279; mockup
 * `pos:NAME:what`): per object, what a holder of this position alone can
 * do — read, create, edit, delete, export, transfer, the record scope for
 * viewing and for editing, how many fields are restricted (#41447), and which
 * permission sets each grant comes from — then the system functions the sets
 * grant (#41447), optionally with what every member has on top.
 *
 * A read-only summary of the SERVER's answer (`positionWhat.ts`): ⛔ no
 * client-side union of sets (ruling 6416233738 Q1, ADR-0131 D4). The read-only
 * admin sees the same tab; the page says once that they may view but not
 * change.
 *
 * On an app's position a caller may adjust (objectstack#41800, S11), the tab
 * offers 「添加权限」 (`SinglePermissionFlow`) and lists the single
 * permissions the position's supplemental set holds, each with 「移除」;
 * removing the last one drops the set's reference from the position and then
 * deletes the set (`removeSinglePermission`).
 */

import * as React from 'react';
import { Button, Skeleton, cn } from '@object-ui/components';
import { useAdapter } from '@object-ui/react';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { useCapabilityLabel } from '@object-ui/fields';
import { Check, Minus } from 'lucide-react';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { overviewRows, type ServedObject } from '../accessOverview/accessOverviewModel.js';
import { usePositionsCopy } from './positionsCopy.js';
import { joinNames } from './setupAccessWords.js';
import { isAudienceAnchor } from './positionsModel.js';
import { useAdjustIo, setLabelOf, usePositionAdjust, usePositionsContext } from './positionsUi.js';
import { SinglePermissionFlow } from './AddPermissionSetDialog.js';
import { refusalSentence, removeSinglePermission } from './positionWrites.js';
import { singlePermissionsOf, supplementalSetName } from './positionsModel.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import type { PositionTabProps } from './positionTabs.js';
import {
  PLATFORM_ADMIN_POSITION,
  VERB_COLUMNS,
  capabilitySourcesOf,
  failureText,
  httpStatusOf,
  isLevelScope,
  restrictedFieldsOf,
  scopeCopyKey,
  sourcesOf,
  type PositionObjectAccessAnswer,
  type PositionObjectAccessRow,
} from './positionWhat.js';

type Read =
  | { state: 'loading' }
  | { state: 'ready'; value: PositionObjectAccessAnswer }
  | { state: 'unserved' }
  | { state: 'failed'; message: string };

export function PositionWhatTab({ position, source }: PositionTabProps): React.ReactElement {
  const { c } = usePositionsCopy();
  const { data } = usePositionsContext();
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const anchor = isAudienceAnchor(position.name);
  const [includeEveryone, setIncludeEveryone] = React.useState(false);
  const [read, setRead] = React.useState<Read>({ state: 'loading' });
  const [attempt, setAttempt] = React.useState(0);
  const [adding, setAdding] = React.useState(false);
  const [removingObject, setRemovingObject] = React.useState<string | null>(null);
  const adjust = usePositionAdjust(position, source);
  const metadataClient = useMetadataClient();
  const adjustIo = useAdjustIo();
  const supplemental = supplementalSetName(position.name);
  const supplementalSet = data.setsByName.get(supplemental);
  const singles =
    adjust.adjustment?.addedSets.some((a) => a.name === supplemental) && supplementalSet ? singlePermissionsOf(supplementalSet) : [];
  const { items: objectItems } = useMetadataType('object');
  // The capability labels Setup's permission-set page shows (`GET /meta/capability`).
  const { items: capabilityItems } = useMetadataType('capability');
  // A platform capability is named from the locale pack, any other by its registry label (objectstack#41608).
  const capabilityLabel = useCapabilityLabel();

  const objectLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const o of Array.isArray(objectItems) ? objectItems : []) {
      if (o && typeof o.name === 'string') map.set(o.name, typeof o.label === 'string' && o.label ? o.label : o.name);
    }
    return map;
  }, [objectItems]);
  const capabilityLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const cap of Array.isArray(capabilityItems) ? capabilityItems : []) {
      if (cap && typeof cap.name === 'string') map.set(cap.name, typeof cap.label === 'string' && cap.label ? cap.label : cap.name);
    }
    return map;
  }, [capabilityItems]);
  // [#41587] The app that owns each listed object, so two objects with one
  // label tell apart. The access overview's own labeller (`overviewRows`)
  // reads the owning package and the platform mark, so both pages name an
  // object's app alike; only those two of its fields are read here.
  const objectApps = React.useMemo(() => {
    const map = new Map<string, string>();
    if (read.state !== 'ready') return map;
    const listed = read.value.objects.map((row) => ({ object: row.object, positions: [], exceptionHolderCount: null }));
    const served = (Array.isArray(objectItems) ? objectItems : []) as ServedObject[];
    for (const row of overviewRows({ organizationId: null, positions: [], objects: listed }, served)) {
      const app = row.system ? c('source.platform') : row.packageId ? (data.packages?.get(row.packageId)?.name ?? row.packageId) : '';
      if (app) map.set(row.object, app);
    }
    return map;
  }, [read, objectItems, data.packages, c]);

  React.useEffect(() => {
    if (!adapter || position.name === PLATFORM_ADMIN_POSITION) return;
    let live = true;
    // Keep the table on screen while the toggle re-reads (ui/AGENTS.md #8).
    setRead((prev) => (prev.state === 'ready' || prev.state === 'loading' ? prev : { state: 'loading' }));
    adapter
      .getClient()
      .security.describePositionObjectAccess(position.name, { includeEveryone: includeEveryone && !anchor })
      .then(
        (value) => live && setRead({ state: 'ready', value }),
        (err: unknown) => {
          if (!live) return;
          if (httpStatusOf(err) === 501) setRead({ state: 'unserved' });
          else setRead({ state: 'failed', message: failureText(err) });
        },
      );
    return () => {
      live = false;
    };
    // `data.positions` changes after a write on the Permission sets tab: read again.
  }, [adapter, position.name, includeEveryone, anchor, attempt, data.positions]);

  const toolbar = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {!anchor && position.name !== PLATFORM_ADMIN_POSITION ? (
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={includeEveryone}
            onChange={(e) => setIncludeEveryone(e.target.checked)}
            data-testid="position-what-include-everyone"
          />
          {c('what.includeEveryone')}
        </label>
      ) : null}
      {adjust.adjustable ? (
        <Button size="sm" variant="outline" className="sm:ms-auto" onClick={() => setAdding(true)} data-testid="position-single-add">
          <Plus className="me-1.5 h-4 w-4" />
          {c('single.add')}
        </Button>
      ) : (
        <span className="text-xs text-muted-foreground sm:ms-auto">{c('what.readOnlyHint')}</span>
      )}
    </div>
  );

  async function removeSingle(object: string) {
    if (!adjust.appPackageId || !supplementalSet) return;
    setRemovingObject(object);
    try {
      const outcome = await removeSinglePermission(metadataClient, adjustIo, {
        position: position.name,
        appPackageId: adjust.appPackageId,
        set: { name: supplemental, packageId: typeof supplementalSet._packageId === 'string' ? supplementalSet._packageId : '' },
        object,
      });
      const objectName = objectLabels.get(object) ?? object;
      if (outcome.kind === 'published') toast.success(c('single.removed', { object: objectName }));
      else if (outcome.kind === 'set-pending-draft') toast.error(c('single.pendingDraft'));
      else if (outcome.kind === 'set-left')
        toast.warning(c('single.setLeft', { set: setLabelOf(data.setsByName, supplemental), reason: refusalSentence(outcome.error) }));
      else toast.error(c('write.failed', { reason: refusalSentence(outcome.error) }));
      await data.refresh();
    } finally {
      setRemovingObject(null);
    }
  }

  const singleSection =
    singles.length > 0 ? (
      <section className="space-y-1.5 rounded-md border p-3" data-testid="position-single-section">
        <h3 className="text-xs font-semibold text-muted-foreground">
          {c('single.section')} · {setLabelOf(data.setsByName, supplemental)}
        </h3>
        <ul className="divide-y text-sm">
          {singles.map((single) => (
            <li key={single.object} className="flex items-center gap-2 py-1.5" data-testid="position-single-row" data-object={single.object}>
              <span className="min-w-0 flex-1">
                <span className="font-medium">{objectLabels.get(single.object) ?? single.object}</span>
                <span className="text-muted-foreground">
                  {' · '}
                  {single.ops.map((op) => c(`single.op.${op}` as const)).join(c('ops.sep'))}
                  {single.scope ? ` · ${c(scopeCopyKey(single.scope))}` : ''}
                </span>
              </span>
              {adjust.adjustable && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7"
                  disabled={removingObject !== null}
                  onClick={() => void removeSingle(single.object)}
                  data-testid="position-single-remove"
                >
                  {c('single.remove')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  let body: React.ReactNode;
  if (position.name === PLATFORM_ADMIN_POSITION) {
    body = (
      <p className="text-sm text-muted-foreground" data-testid="position-what-platform-admin">
        {c('what.platformAdmin')}
      </p>
    );
  } else if (!adapter || read.state === 'loading') {
    body = <Skeleton className="h-24 w-full" data-testid="position-what-loading" />;
  } else if (read.state === 'unserved') {
    body = (
      <p className="text-sm text-muted-foreground" data-testid="position-what-unserved">
        {c('what.unserved')}
      </p>
    );
  } else if (read.state === 'failed') {
    body = (
      <div className="space-y-2" data-testid="position-what-failed">
        <p className="text-sm text-destructive">{c('what.failed', { reason: read.message })}</p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          {c('list.retry')}
        </Button>
      </div>
    );
  } else if (read.value.objects.length === 0) {
    body = (
      <p className="text-sm text-muted-foreground" data-testid="position-what-empty">
        {c('what.empty')}
      </p>
    );
  } else {
    body = (
      <WhatTable
        answer={read.value}
        objectLabel={(name) => objectLabels.get(name) ?? name}
        objectApp={(name) => objectApps.get(name)}
        setLabel={(name) => setLabelOf(data.setsByName, name)}
        fieldColumn
      />
    );
  }

  return (
    <div className="space-y-3" data-testid="position-tab-what">
      {toolbar}
      {singleSection}
      {body}
      {read.state === 'ready' && read.value.objects.length > 0 ? (
        <p className="text-xs text-muted-foreground">{c('what.rulesNote')}</p>
      ) : null}
      {read.state === 'ready' && position.name !== PLATFORM_ADMIN_POSITION ? (
        <CapabilityList
          answer={read.value}
          capabilityLabel={(name) => capabilityLabel(name, capabilityLabels.get(name))}
          setLabel={(name) => setLabelOf(data.setsByName, name)}
        />
      ) : null}
      <p className="pt-1 text-xs text-muted-foreground">{c('what.personNote')}</p>
      {adding && adjust.adjustment && adjust.appPackageId && (
        <SinglePermissionFlow
          position={position}
          appPackageId={adjust.appPackageId}
          adjustment={adjust.adjustment}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}

/**
 * [#41447] The mockup's 系统功能 list under the table: each capability the
 * server says the sets grant, by the label Setup's permission-set page shows,
 * with the sets it comes from.
 */
function CapabilityList({
  answer,
  capabilityLabel,
  setLabel,
}: {
  answer: PositionObjectAccessAnswer;
  capabilityLabel: (name: string) => string;
  setLabel: (name: string) => string;
}): React.ReactElement {
  const { c } = usePositionsCopy();
  const rows = [...answer.capabilities].sort((a, b) => capabilityLabel(a.name).localeCompare(capabilityLabel(b.name)));
  return (
    <div className="space-y-0.5 pt-2" data-testid="position-what-capabilities">
      <div className="text-xs font-semibold text-muted-foreground">{c('what.capabilities')}</div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="position-what-capabilities-none">
          {c('what.capabilitiesNone')}
        </p>
      ) : (
        <ul className="space-y-0.5 text-sm">
          {rows.map((cap) => (
            <li key={cap.name} data-testid="position-what-capability" data-capability={cap.name}>
              · {capabilityLabel(cap.name)}{' '}
              <span className="text-xs text-muted-foreground">
                {c('what.capabilityFrom', {
                  sets: joinNames(capabilitySourcesOf(cap, answer, setLabel, (label) => c('what.viaEveryone', { set: label })), c('ops.sep')),
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function WhatTable({
  answer,
  objectLabel,
  objectApp,
  setLabel,
  fieldColumn = false,
}: {
  answer: PositionObjectAccessAnswer;
  objectLabel: (name: string) => string;
  /** [#41587] The owning app drawn under the object's name; none drawn where it answers nothing. */
  objectApp?: (name: string) => string | undefined;
  setLabel: (name: string) => string;
  /** [#41447] Draw the mockup's 字段 column (the Setup position page does). */
  fieldColumn?: boolean;
}): React.ReactElement {
  const { c } = usePositionsCopy();
  const rows = [...answer.objects].sort(
    (a, b) =>
      objectLabel(a.object).localeCompare(objectLabel(b.object)) ||
      (objectApp?.(a.object) ?? '').localeCompare(objectApp?.(b.object) ?? ''),
  );
  const scopeCell = (row: PositionObjectAccessRow, which: 'read' | 'write') => {
    const shown = which === 'read' ? row.allowRead : row.allowEdit || row.allowDelete;
    if (!shown) return <Minus className="h-3.5 w-3.5 text-muted-foreground" aria-label="—" />;
    const scope = which === 'read' ? row.readScope : row.writeScope;
    return (
      <span
        className={cn(scope === null && 'text-muted-foreground')}
        title={isLevelScope(scope) ? c('what.scope.levelHint') : undefined}
        data-testid={`position-what-${which}-scope`}
        data-scope={scope ?? 'default'}
      >
        {c(scopeCopyKey(scope))}
        {isLevelScope(scope) ? <span className="text-muted-foreground"> *</span> : null}
      </span>
    );
  };
  const anyLevel = rows.some((r) => isLevelScope(r.readScope) || isLevelScope(r.writeScope));
  return (
    <div className="space-y-1">
      <div className="overflow-x-auto rounded-md border">
        <table className={cn('w-full text-sm', fieldColumn ? 'min-w-[840px]' : 'min-w-[760px]')} data-testid="position-what-table">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">{c('what.colObject')}</th>
              {VERB_COLUMNS.map((col) => (
                <th key={col.key} className={cn('px-2 py-2 text-center font-medium', col.key === 'allowDeleteOwn' && 'w-px break-keep')}>
                  {c(col.label)}
                </th>
              ))}
              <th className="px-3 py-2 text-start font-medium">{c('what.colReadScope')}</th>
              <th className="px-3 py-2 text-start font-medium">{c('what.colWriteScope')}</th>
              {fieldColumn ? <th className="px-3 py-2 text-start font-medium">{c('what.colFields')}</th> : null}
              <th className="px-3 py-2 text-start font-medium">{c('what.colFrom')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.object} className="border-t" data-testid={`position-what-row-${row.object}`}>
                <td className="px-3 py-2">
                  <div className="font-medium">{objectLabel(row.object)}</div>
                  {objectApp?.(row.object) ? (
                    <div className="text-xs text-muted-foreground" data-testid="position-what-app">
                      {objectApp(row.object)}
                    </div>
                  ) : null}
                </td>
                {VERB_COLUMNS.map((col) => (
                  <td key={col.key} className="px-2 py-2 text-center" data-testid={`position-what-${col.key}`} data-granted={row[col.key] ? 'yes' : 'no'}>
                    {row[col.key] ? (
                      <Check className="mx-auto h-4 w-4 text-emerald-600" aria-label="✓" />
                    ) : (
                      <Minus className="mx-auto h-3.5 w-3.5 text-muted-foreground" aria-label="—" />
                    )}
                  </td>
                ))}
                <td className="px-3 py-2">{scopeCell(row, 'read')}</td>
                <td className="px-3 py-2">{scopeCell(row, 'write')}</td>
                {fieldColumn ? <FieldsCell row={row} /> : null}
                <td className="px-3 py-2 text-xs text-muted-foreground" data-testid="position-what-from">
                  {joinNames(sourcesOf(row, answer, setLabel, (label) => c('what.viaEveryone', { set: label })), c('ops.sep'))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {anyLevel ? <p className="text-xs text-muted-foreground">* {c('what.scope.levelHint')}</p> : null}
    </div>
  );
}

/** [#41447] The 字段 cell: how many fields a holder is not served whole (`restrictedFieldsOf`), or 全部. */
function FieldsCell({ row }: { row: PositionObjectAccessRow }): React.ReactElement {
  const { c } = usePositionsCopy();
  const restricted = restrictedFieldsOf(row).length;
  return (
    <td
      className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground"
      data-testid="position-what-fields"
      data-restricted={restricted}
    >
      {restricted > 0 ? c('what.fieldsRestricted', { n: restricted }) : c('what.fieldsAll')}
    </td>
  );
}
