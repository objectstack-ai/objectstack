// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The position page's "What they can do" tab (objectstack#41279; mockup
 * `pos:NAME:what`): per object, what a holder of this position alone can
 * do — read, create, edit, delete, export, transfer, the record scope for
 * viewing and for editing, and which permission sets each grant comes from —
 * optionally with what every member has on top.
 *
 * A read-only summary of the SERVER's answer (`positionWhat.ts`): ⛔ no
 * client-side union of sets (ruling 6416233738 Q1, ADR-0131 D4). It offers
 * no write, so the read-only admin sees the same tab; the page says once that
 * they may view but not change.
 */

import * as React from 'react';
import { Button, Skeleton, cn } from '@object-ui/components';
import { useAdapter } from '@object-ui/react';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { Check, Minus } from 'lucide-react';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { usePositionsCopy } from './positionsCopy.js';
import { isAudienceAnchor } from './positionsModel.js';
import { setLabelOf, usePositionsContext } from './positionsUi.js';
import type { PositionTabProps } from './positionTabs.js';
import {
  PLATFORM_ADMIN_POSITION,
  VERB_COLUMNS,
  failureText,
  httpStatusOf,
  isLevelScope,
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

export function PositionWhatTab({ position }: PositionTabProps): React.ReactElement {
  const { c } = usePositionsCopy();
  const { data } = usePositionsContext();
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const anchor = isAudienceAnchor(position.name);
  const [includeEveryone, setIncludeEveryone] = React.useState(false);
  const [read, setRead] = React.useState<Read>({ state: 'loading' });
  const [attempt, setAttempt] = React.useState(0);
  const { items: objectItems } = useMetadataType('object');

  const objectLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const o of Array.isArray(objectItems) ? objectItems : []) {
      if (o && typeof o.name === 'string') map.set(o.name, typeof o.label === 'string' && o.label ? o.label : o.name);
    }
    return map;
  }, [objectItems]);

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
      <span className="text-xs text-muted-foreground sm:ml-auto">{c('what.readOnlyHint')}</span>
    </div>
  );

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
        setLabel={(name) => setLabelOf(data.setsByName, name)}
      />
    );
  }

  return (
    <div className="space-y-3" data-testid="position-tab-what">
      {toolbar}
      {body}
      {read.state === 'ready' && read.value.objects.length > 0 ? (
        <p className="text-xs text-muted-foreground">{c('what.rulesNote')}</p>
      ) : null}
      <p className="pt-1 text-xs text-muted-foreground">{c('what.personNote')}</p>
    </div>
  );
}

function WhatTable({
  answer,
  objectLabel,
  setLabel,
}: {
  answer: PositionObjectAccessAnswer;
  objectLabel: (name: string) => string;
  setLabel: (name: string) => string;
}): React.ReactElement {
  const { c } = usePositionsCopy();
  const rows = [...answer.objects].sort((a, b) => objectLabel(a.object).localeCompare(objectLabel(b.object)));
  const scopeCell = (row: PositionObjectAccessRow, which: 'read' | 'write') => {
    const shown = which === 'read' ? row.allowRead : row.allowEdit || row.allowDelete;
    if (!shown) return <Minus className="h-3.5 w-3.5 text-muted-foreground" aria-label="—" />;
    const scope = which === 'read' ? row.readScope : row.writeScope;
    return (
      <span
        className={cn(scope === 'org' && 'text-red-600 dark:text-red-400', scope === null && 'text-muted-foreground')}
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
        <table className="w-full min-w-[760px] text-sm" data-testid="position-what-table">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{c('what.colObject')}</th>
              {VERB_COLUMNS.map((col) => (
                <th key={col.key} className="px-2 py-2 text-center font-medium">
                  {c(col.label)}
                </th>
              ))}
              <th className="px-3 py-2 text-left font-medium">{c('what.colReadScope')}</th>
              <th className="px-3 py-2 text-left font-medium">{c('what.colWriteScope')}</th>
              <th className="px-3 py-2 text-left font-medium">{c('what.colFrom')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.object} className="border-t" data-testid={`position-what-row-${row.object}`}>
                <td className="px-3 py-2 font-medium">{objectLabel(row.object)}</td>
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
                <td className="px-3 py-2 text-xs text-muted-foreground" data-testid="position-what-from">
                  {sourcesOf(row, answer, setLabel, (label) => c('what.viaEveryone', { set: label })).join(c('ops.sep'))}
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
