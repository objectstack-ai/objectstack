// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: what the list and the position page share — the page's
 * data and write capability (one context, provided by `SetupPositionsPage`),
 * the source badge, the people count and a permission set's one-line summary.
 */

import * as React from 'react';
import { Badge, cn } from '@object-ui/components';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { usePositionsCopy, type PositionsCopyKey } from './positionsCopy.js';
import {
  objectGrantGroups,
  sourceOf,
  systemPermissionCount,
  type PositionSource,
  type ServedPermissionSet,
  type ServedPosition,
  type SummaryOp,
} from './positionsModel.js';
import type { SetupPositionsData } from './useSetupPositions.js';

export interface PositionsContextValue {
  data: SetupPositionsData;
  /** Whether this caller holds the authoring capability; the server decides each write. */
  canWrite: boolean;
}

export const PositionsContext = React.createContext<PositionsContextValue | null>(null);

export function usePositionsContext(): PositionsContextValue {
  const value = React.useContext(PositionsContext);
  if (!value) throw new Error('usePositionsContext: no SetupPositionsPage above this component');
  return value;
}

/** The source of a position or a set, read against the page's package list. */
export function usePositionSourceOf(): {
  position: (p: ServedPosition) => PositionSource;
  set: (s: ServedPermissionSet) => PositionSource;
} {
  const { data } = usePositionsContext();
  return React.useMemo(
    () => ({
      position: (p: ServedPosition) => sourceOf(p, data.packages, { position: true }),
      set: (s: ServedPermissionSet) => sourceOf(s, data.packages, { position: false }),
    }),
    [data.packages],
  );
}

const SOURCE_TONE: Record<PositionSource['kind'], string> = {
  builtin: 'bg-muted text-muted-foreground border-transparent',
  app: 'bg-blue-50 text-blue-700 border-transparent dark:bg-blue-950 dark:text-blue-300',
  own: 'bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-950 dark:text-emerald-300',
  platform: 'bg-muted text-muted-foreground border-transparent',
};

export function sourceLabel(source: PositionSource, c: ReturnType<typeof usePositionsCopy>['c']): string {
  switch (source.kind) {
    case 'builtin':
      return c('source.builtin');
    case 'own':
      return c('source.own');
    case 'platform':
      return c('source.platform');
    case 'app':
      return c('source.app', { app: source.app });
  }
}

export function SourceBadge({
  source,
  className,
  testId = 'position-source',
}: {
  source: PositionSource;
  className?: string;
  testId?: string;
}): React.ReactElement {
  const { c } = usePositionsCopy();
  return (
    <Badge
      variant="outline"
      className={cn('whitespace-nowrap text-[11px] font-normal', SOURCE_TONE[source.kind], className)}
      data-testid={testId}
      data-source={source.kind}
    >
      {sourceLabel(source, c)}
    </Badge>
  );
}

/**
 * Why a position has no people count. `guest`: the server never counts the
 * guest anchor, whose holders are signed-out visitors (objectstack#41587);
 * `unknown`: the caller may not read the holders, or no organization is active.
 */
export type PeopleCountReason = 'guest' | 'unknown';

const PEOPLE_REASON_KEY: Record<PeopleCountReason, PositionsCopyKey> = {
  guest: 'people.guest',
  unknown: 'people.unknown',
};

/** The served people count, or "—" with its reason — ⛔ never 0 for a count nobody measured. */
export function PeopleCount({
  count,
  reason = 'unknown',
}: {
  count: number | null;
  /** Why a `null` count has no number; read only when `count` is `null`. */
  reason?: PeopleCountReason;
}): React.ReactElement {
  const { c } = usePositionsCopy();
  if (count === null) {
    return (
      <span
        className="text-muted-foreground"
        title={c(PEOPLE_REASON_KEY[reason])}
        data-testid="position-people"
        data-reason={reason}
      >
        —
      </span>
    );
  }
  return (
    <span className="tabular-nums" data-testid="position-people">
      {count}
    </span>
  );
}

const OP_KEY: Record<SummaryOp, PositionsCopyKey> = {
  read: 'ops.read',
  create: 'ops.create',
  edit: 'ops.edit',
  delete: 'ops.delete',
};

/**
 * A permission set's one-line summary: its authored description when it has
 * one, else what it grants on objects, grouped by capability
 * ("Account, Contact: read, create; Quote: read"), with the system functions
 * counted. One set's own grants — never a merge of several.
 */
export function useSetSummary(): (set: ServedPermissionSet | undefined) => string {
  const { c } = usePositionsCopy();
  const { items } = useMetadataType('object');
  const labels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const o of Array.isArray(items) ? items : []) {
      if (o && typeof o.name === 'string') map.set(o.name, typeof o.label === 'string' && o.label ? o.label : o.name);
    }
    return map;
  }, [items]);
  return React.useCallback(
    (set: ServedPermissionSet | undefined) => {
      if (!set) return '';
      if (typeof set.description === 'string' && set.description.trim()) return set.description.trim();
      const groups = objectGrantGroups(set).map(
        (g) =>
          g.objects.map((o) => (o === '*' ? c('ops.allObjects') : labels.get(o) ?? o)).join(c('ops.objSep')) +
          c('ops.colon') +
          g.ops.map((op) => c(OP_KEY[op])).join(c('ops.sep')),
      );
      const system = systemPermissionCount(set);
      const parts = [...groups];
      if (system > 0) parts.push(c('sets.summarySystem', { n: system }));
      return parts.length > 0 ? parts.join(c('ops.groupSep')) : c('sets.summaryNone');
    },
    [c, labels],
  );
}

/** A set's display label: its served label, else its name. */
export function setLabelOf(setsByName: ReadonlyMap<string, ServedPermissionSet>, name: string): string {
  const set = setsByName.get(name);
  return typeof set?.label === 'string' && set.label ? set.label : name;
}

/** A position's display label: its served label, else its name. */
export function positionLabelOf(position: ServedPosition): string {
  return typeof position.label === 'string' && position.label ? position.label : position.name;
}
