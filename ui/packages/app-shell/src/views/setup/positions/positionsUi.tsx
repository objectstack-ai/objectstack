// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: what the list and the position page share — the page's
 * data and write capability (one context, provided by `SetupPositionsPage`),
 * the source badge, the people count and a permission set's one-line summary.
 */

import * as React from 'react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  cn,
} from '@object-ui/components';
import { Check, Minus } from 'lucide-react';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { usePositionsCopy, type PositionsCopyKey } from './positionsCopy.js';
import { joinNames } from './setupAccessWords.js';
import {
  adjustmentOf,
  appDefaultDifferences,
  isAdjustableSource,
  objectGrantGroups,
  sourceOf,
  systemPermissionCount,
  type PeopleCountReason,
  type PositionAdjustment,
  type PositionSource,
  type ServedPermissionSet,
  type ServedPosition,
  type SummaryOp,
} from './positionsModel.js';
import type { SetupPositionsData } from './useSetupPositions.js';
import { submitPositionAdjustment, type AdjustIo } from './positionWrites.js';
import { useAdjustmentAdvisories } from '../useAdjustmentAdvisories.js';
import { ensureCustomizationPackage } from '../../studio-design/packages-io.js';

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

/** The words for each reason a position has no people count (`peopleCountReasonOf`). */
const PEOPLE_REASON_KEY: Record<PeopleCountReason, PositionsCopyKey> = {
  guest: 'people.guest',
  platform: 'people.platform',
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
  deleteOwn: 'ops.deleteOwn',
  export: 'ops.export',
};

/**
 * A permission set's one-line summary: its authored description when it has
 * one, else what it grants on objects, grouped by capability
 * ("Account, Contact: read, create; Quote: read"), with the system functions
 * counted. One set's own grants — never a merge of several. The description is
 * its author's text in its author's language, so it takes its own direction.
 */
export function useSetSummary(): (set: ServedPermissionSet | undefined) => React.ReactNode {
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
      if (typeof set.description === 'string' && set.description.trim()) return <span dir="auto">{set.description.trim()}</span>;
      const groups = objectGrantGroups(set).map(
        (g) =>
          joinNames(g.objects.map((o) => (o === '*' ? c('ops.allObjects') : labels.get(o) ?? o)), c('ops.objSep')) +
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

// ─── Phase 2: an app's position adjusted in place (objectstack#41800) ───────

/** What the page knows of a position's adjustment, and whether it offers to adjust it. */
export interface PositionAdjustState {
  /** The served adjustment; `null` when the server serves none, or for a position that is not an app's. */
  adjustment: PositionAdjustment | null;
  /** The page offers add / remove / restore on the position (an app's, a caller who may author, an adjustment served). */
  adjustable: boolean;
  /** The app package that declares the position. */
  appPackageId: string | null;
  /** The app's name, as the source badge shows it. */
  app: string;
}

export function usePositionAdjust(position: ServedPosition, source: PositionSource): PositionAdjustState {
  const { canWrite } = usePositionsContext();
  return positionAdjustState(position, source, canWrite);
}

/** {@link usePositionAdjust} for a caller that already read the page's write capability. */
export function positionAdjustState(position: ServedPosition, source: PositionSource, canWrite: boolean): PositionAdjustState {
  const appPackageId = typeof position._packageId === 'string' && position._packageId ? position._packageId : null;
  const adjustment = source.kind === 'app' ? adjustmentOf(position) : null;
  return {
    adjustment,
    adjustable: isAdjustableSource(source, canWrite) && adjustment !== null && appPackageId !== null,
    appPackageId,
    app: source.kind === 'app' ? source.app : '',
  };
}

/**
 * The extension writes' IO: the pair, where the row is read, is the ensure
 * door's answer; the row's one write is the server's adjustment door, whose
 * findings are announced as the write lands.
 */
export function useAdjustIo(): AdjustIo {
  const announceAdvisories = useAdjustmentAdvisories();
  return React.useMemo(
    () => ({
      ensurePair: (appPackageId) => ensureCustomizationPackage(appPackageId),
      submit: async (position, request) => {
        const outcome = await submitPositionAdjustment(position, request);
        if (outcome.kind === 'published') announceAdvisories('position_extension', position, outcome.advisories);
        return outcome;
      },
    }),
    [announceAdvisories],
  );
}

/** The 「已调整」 mark of the list row and the page header. */
export function AdjustedBadge({ className, testId = 'position-adjusted' }: { className?: string; testId?: string }): React.ReactElement {
  const { c } = usePositionsCopy();
  return (
    <Badge
      variant="outline"
      className={cn(
        'whitespace-nowrap border-transparent bg-violet-50 text-2xs font-normal text-violet-700 dark:bg-violet-950 dark:text-violet-300',
        className,
      )}
      data-testid={testId}
    >
      {c('adjust.badge')}
    </Badge>
  );
}

/** 「对照应用默认」: two columns, now and the app's default, only the sets that differ. Read-only. */
export function CompareWithAppDefaultDialog({
  positionLabel,
  app,
  adjustment,
  onClose,
}: {
  positionLabel: string;
  app: string;
  adjustment: PositionAdjustment;
  onClose: () => void;
}): React.ReactElement {
  const { c } = usePositionsCopy();
  const { data } = usePositionsContext();
  const rows = appDefaultDifferences(adjustment);
  const mark = (on: boolean) =>
    on ? <Check className="mx-auto h-4 w-4 text-success" aria-label="✓" /> : <Minus className="mx-auto h-3.5 w-3.5 text-muted-foreground" aria-label="—" />;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="position-compare-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('compare.title', { position: positionLabel })}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{c('compare.intro', { app })}</p>
        {rows.length === 0 ? (
          <p className="text-sm" data-testid="position-compare-none">
            {c('compare.none')}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm" data-testid="position-compare-table">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">{c('compare.colSet')}</th>
                  <th className="px-3 py-2 text-center font-medium">{c('compare.colNow')}</th>
                  <th className="px-3 py-2 text-center font-medium">{c('compare.colDefault')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.name} className="border-t" data-testid="position-compare-row" data-set={row.name}>
                    <td className="px-3 py-2">
                      <div className="font-medium">{setLabelOf(data.setsByName, row.name)}</div>
                      <div className="text-xs text-muted-foreground">
                        {row.now ? c('sets.state.added') : c('compare.removedByOrg')}
                      </div>
                    </td>
                    <td className="px-3 py-2" data-testid="position-compare-now" data-on={row.now ? 'yes' : 'no'}>
                      {mark(row.now)}
                    </td>
                    <td className="bg-violet-50/60 px-3 py-2 dark:bg-violet-950/30" data-testid="position-compare-default" data-on={row.appDefault ? 'yes' : 'no'}>
                      {mark(row.appDefault)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} data-testid="position-compare-close">
            {c('compare.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
