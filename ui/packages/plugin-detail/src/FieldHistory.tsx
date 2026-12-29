/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One field's change history (objectstack#36290, part ③): a small card, opened
 * in place from the record page's field or a list cell's context menu, that
 * lists only that field's changes on one record — who, when, old → new,
 * newest first, ten at a time — or, when the field was never changed, says so
 * with who created the record and when.
 *
 * The changes are the record's activity rows (`sys_activity`), the same rows
 * the record page's activity stream draws. The server serves each row's
 * field-change code narrowed to the reader (plugin-audit
 * `activity-field-redaction.ts`): a change of a field the reader may not read
 * is never sent. So the card reads what it is served and adds nothing, and
 * the entry points are not offered at all on a field the reader may not read
 * ({@link useFieldHistoryOffered}). Nor on a field whose old → new values the
 * writer never records (`resolveFieldHistory` from `@objectstack/spec/data`,
 * the predicate plugin-audit's writer keeps values by): there the card could
 * only say 「No changes recorded」 of a field that was changed. The compliance
 * ledger (`sys_audit_log`) is not read: it stays the administrators'.
 *
 * The rows are read by record, never by field: a query naming the change
 * columns (`changed_fields`, `metadata`) is refused for a reader withheld any
 * field of the object (plugin-audit `parent-field-query-guard.ts`), so the
 * card pages the record's rows newest first and keeps those that changed the
 * field. One open, and each "Load more", reads at most
 * {@link FIELD_HISTORY_SCAN_BATCHES_PER_LOAD} batches of
 * {@link FIELD_HISTORY_SCAN_BATCH} rows: it stops sooner when it has the page it
 * shows or the rows run out, and otherwise stops there and offers "Load more"
 * to read on, so a rarely-changed field on a busy record costs a bounded
 * number of reads per click, never one read per fifty rows of the record.
 */

import * as React from 'react';
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from '@object-ui/components';
import { History, Loader2 } from 'lucide-react';
import { useDisplayLocale, useSafeTranslate } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import type { DataSource, FieldChangeEntry } from '@object-ui/types';
import { formatDateTime, toDisplayDate } from '@object-ui/core';
import { resolveFieldHistory } from '@objectstack/spec/browser-safe';
import { FieldChangeItem } from './FieldChangeItem';
import { companyChangeOf, useNamedCompanyChange } from './companyChange';
import { useFieldChangeWording } from './fieldChangeText';
import {
  activityActorLine,
  activityFieldChangesOf,
  activityTimestamp,
  isRefusedFeedRead,
  AGENT_ACTOR_FALLBACK,
  AGENT_RUN_FALLBACK,
  IMPERSONATED_ACTOR_FALLBACK,
  type ActivityFieldChange,
  type SysActivityRow,
} from './renderers/recordActivityFeed';
import { CONNECTED_APP_ACTOR_FALLBACK, CONNECTED_APP_FALLBACK } from './renderers/connectedAppActor';
import { NON_EDITABLE_SYSTEM_FIELDS } from './systemFields';
import { useDetailTranslation } from './useDetailTranslation';

/** How many changes the card shows at first, and how many more each "Load more" adds. */
export const FIELD_HISTORY_PAGE_SIZE = 10;

/** How many activity rows of the record one read asks for while looking for the field's changes. */
export const FIELD_HISTORY_SCAN_BATCH = 50;

/**
 * How many batches one user action reads at most — the open, or one "Load
 * more" — before it stops and offers "Load more" to read on.
 */
export const FIELD_HISTORY_SCAN_BATCHES_PER_LOAD = 4;

/** One change of the field, as the card draws it. */
export interface FieldHistoryEntry {
  id: string;
  /** Who made the change, as the activity row names them. */
  actor: string;
  /** When, as the row's timestamp. */
  at: string;
  change: ActivityFieldChange;
}

/** Who created the record and when, as its creation row says. */
export interface FieldHistoryCreation {
  actor: string;
  at: string;
}

export interface FieldHistoryState {
  /** The changes found so far, newest first. */
  entries: FieldHistoryEntry[];
  /** How many of them the card shows. */
  shown: number;
  /** The record's creation row, once a read reached it. */
  creation: FieldHistoryCreation | null;
  /** The record's rows have all been read. */
  exhausted: boolean;
  /**
   * This action's batches are spent with rows left unread: the scan has
   * stopped and waits for "Load more". With no change found yet, the card says
   * the recent activity holds none rather than that the field was never changed.
   */
  paused: boolean;
  loading: boolean;
  /** The read was refused (401 / 403): the reader may not see this record's activity. */
  denied: boolean;
  /** The read failed otherwise. */
  failed: boolean;
  /** Whether "Load more" is offered: a found change not shown yet, or the scan paused with rows not read yet. */
  hasMore: boolean;
  loadMore: () => void;
}

export interface UseFieldHistoryOptions {
  dataSource: DataSource | null | undefined;
  objectName: string | null | undefined;
  recordId: string | number | null | undefined;
  field: string | null | undefined;
}

function rowsOf(res: unknown): SysActivityRow[] {
  const raw = (res as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(raw) ? (raw as SysActivityRow[]) : [];
}

/**
 * Read one field's changes on one record, newest first, a page at a time
 * (see the file header for why the rows are read by record).
 */
export function useFieldHistory({ dataSource, objectName, recordId, field }: UseFieldHistoryOptions): FieldHistoryState {
  // The actor words `record:activity` reads, read the same way: the
  // impersonation line is a template its caller fills, so it is read raw.
  const tt = useSafeTranslate();
  const systemActorLabel = tt('detail.systemActor', 'System');
  const impersonatedActorTemplate = tt('detail.impersonatedActor', IMPERSONATED_ACTOR_FALLBACK);
  const unknownUserLabel = tt('detail.unknownUser', 'Unknown');
  // An AI employee's write names the agent and the run in the reader's
  // language, by the templates `record:activity` fills (objectstack#41776).
  const agentActorTemplate = tt('detail.agentActor', AGENT_ACTOR_FALLBACK);
  const agentRunTemplate = tt('detail.agentRun', AGENT_RUN_FALLBACK);
  // A connected application's write names the application (objectstack#42850).
  const connectedAppActorTemplate = tt('detail.connectedAppActor', CONNECTED_APP_ACTOR_FALLBACK);
  const connectedAppLabel = tt('detail.connectedApp', CONNECTED_APP_FALLBACK);

  const [wanted, setWanted] = React.useState(FIELD_HISTORY_PAGE_SIZE);
  const [entries, setEntries] = React.useState<FieldHistoryEntry[]>([]);
  const [creation, setCreation] = React.useState<FieldHistoryCreation | null>(null);
  const [scanned, setScanned] = React.useState(0);
  // Batches this action may still read: the open, or the latest "Load more".
  const [budget, setBudget] = React.useState(FIELD_HISTORY_SCAN_BATCHES_PER_LOAD);
  const [exhausted, setExhausted] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  const id = recordId === null || recordId === undefined || recordId === '' ? null : String(recordId);
  const canRead = typeof dataSource?.find === 'function' && !!objectName && id !== null && !!field;

  // A different record or field starts over.
  React.useEffect(() => {
    setWanted(FIELD_HISTORY_PAGE_SIZE);
    setEntries([]);
    setCreation(null);
    setScanned(0);
    setBudget(FIELD_HISTORY_SCAN_BATCHES_PER_LOAD);
    setExhausted(false);
    setDenied(false);
    setFailed(false);
  }, [dataSource, objectName, id, field]);

  // Read the next batch of the record's rows while the card wants more changes
  // than it has found, rows remain, and this action has batches left. Each
  // answer moves `scanned` and spends one batch, which runs this again until
  // one of the three stops it.
  const wantsMore = canRead && !exhausted && !denied && !failed && entries.length < wanted;
  const needsRead = wantsMore && budget > 0;
  React.useEffect(() => {
    if (!needsRead) return undefined;
    let cancelled = false;
    setLoading(true);
    Promise.resolve(
      (dataSource as DataSource).find('sys_activity', {
        $filter: { object_name: objectName as string, record_id: id as string },
        $orderby: { timestamp: 'desc' },
        $skip: scanned,
        // One row past the batch says whether rows remain.
        $top: FIELD_HISTORY_SCAN_BATCH + 1,
        // The actor's record in place of its id, for a row with no `actor_name`.
        $expand: ['actor_id'],
      }),
    )
      .then((res) => {
        if (cancelled) return;
        const rows = rowsOf(res);
        const batch = rows.slice(0, FIELD_HISTORY_SCAN_BATCH);
        const found: FieldHistoryEntry[] = [];
        let created: FieldHistoryCreation | null = null;
        batch.forEach((row, index) => {
          const actor = activityActorLine(row, systemActorLabel, impersonatedActorTemplate, unknownUserLabel, {
            actor: agentActorTemplate,
            run: agentRunTemplate,
            app: connectedAppActorTemplate,
            unnamedApp: connectedAppLabel,
          });
          const at = activityTimestamp(row);
          if (row.type === 'created') {
            created = { actor, at };
            return;
          }
          const company = companyChangeOf(row.metadata);
          const change = activityFieldChangesOf(row)?.find((c) => c.field === field) ?? (company?.field === field ? company : undefined);
          if (change) found.push({ id: String(row.id ?? `${scanned + index}`), actor, at, change });
        });
        // A row written while the card pages shifts `$skip` by one, so the next
        // batch can repeat the last row read: keep each change once.
        if (found.length > 0) {
          setEntries((prev) => {
            const seen = new Set(prev.map((e) => e.id));
            return [...prev, ...found.filter((e) => !seen.has(e.id))];
          });
        }
        if (created) setCreation(created);
        setScanned(scanned + batch.length);
        setBudget((b) => b - 1);
        setExhausted(rows.length <= FIELD_HISTORY_SCAN_BATCH);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isRefusedFeedRead(err)) setDenied(true);
        else setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [needsRead, dataSource, objectName, id, field, scanned, systemActorLabel, impersonatedActorTemplate, unknownUserLabel, agentActorTemplate, agentRunTemplate, connectedAppActorTemplate, connectedAppLabel]);

  // One more page to show, and a fresh budget of batches to find it with.
  const loadMore = React.useCallback(() => {
    setWanted((n) => n + FIELD_HISTORY_PAGE_SIZE);
    setBudget(FIELD_HISTORY_SCAN_BATCHES_PER_LOAD);
  }, []);
  const shown = Math.min(entries.length, wanted);
  const paused = wantsMore && budget <= 0;
  return {
    entries,
    shown,
    creation,
    exhausted,
    paused,
    loading: loading || needsRead,
    denied,
    failed,
    hasMore: !denied && !failed && (entries.length > wanted || (!exhausted && entries.length >= wanted) || paused),
    loadMore,
  };
}

/**
 * Whether a field offers its change history to this reader: a field of the
 * object, not one of the platform's own record columns (`id`, `created_at`, …,
 * which no edit changes), one whose changes the writer records with their
 * values, and one the reader may read.
 *
 * - Recorded: `resolveFieldHistory(field, object)` from `@objectstack/spec/data`,
 *   the one predicate plugin-audit's writer keeps old → new by. It is false for
 *   `fieldHistory: false` on the field, `enable.fieldHistory: false` on the
 *   object, a credential field, and a type whose values are off by default
 *   (image, file, JSON, …) unless the field opts in. Asked of the object schema
 *   the caller passes; a caller with no schema in hand is not narrowed by it.
 * - Readable: the answer `usePermissions().checkField(object, field, 'read')`
 *   gives, the gate the record page and the list already draw the field by;
 *   with no permission provider mounted there is no answer to narrow by and
 *   the server's narrowing of the served changes is the floor.
 */
export function useFieldHistoryOffered(
  objectName: string | null | undefined,
  field: string | null | undefined,
  objectSchema?: unknown,
): boolean {
  return fieldHistoryOffered(usePermissions(), objectName, field, objectSchema);
}

interface FieldHistorySchema {
  managedBy?: unknown;
  enable?: { fieldHistory?: unknown } | null;
  fields?: Record<string, { type?: unknown; fieldHistory?: unknown; trackHistory?: unknown } | undefined> | null;
}

/** {@link useFieldHistoryOffered}'s answer for a caller that already holds the permissions (one call per field of a list). */
export function fieldHistoryOffered(
  perms: Pick<ReturnType<typeof usePermissions>, 'isLoaded' | 'checkField'> | null | undefined,
  objectName: string | null | undefined,
  field: string | null | undefined,
  objectSchema?: unknown,
): boolean {
  if (!objectName || !field) return false;
  if (NON_EDITABLE_SYSTEM_FIELDS.has(field)) return false;
  if (objectSchema && typeof objectSchema === 'object') {
    const schema = objectSchema as FieldHistorySchema;
    const def = schema.fields && Object.prototype.hasOwnProperty.call(schema.fields, field) ? schema.fields[field] : undefined;
    if (!resolveFieldHistory(def, schema)) return false;
  }
  if (perms?.isLoaded && !perms.checkField(objectName, field, 'read')) return false;
  return true;
}

/** When, in the face a `datetime` cell of the same record draws: the display zone, the declared locale. */
function formatWhen(at: string, locale: string): string {
  const date = toDisplayDate(at);
  return Number.isNaN(date.getTime()) ? at : formatDateTime(date, { locale, style: 'compact' });
}

export interface FieldHistoryCardProps {
  dataSource: DataSource | null | undefined;
  objectName: string;
  recordId: string | number;
  field: string;
  /** The object's schema, for the field's label and option labels. */
  objectSchema?: unknown;
  className?: string;
}

/**
 * The card's content: the field's name, then its changes newest first, each
 * `who · when` over `old → new`, with "Load more"; or, for a field never
 * changed, 「No changes recorded」 and who created the record and when.
 */
export const FieldHistoryCard: React.FC<FieldHistoryCardProps> = ({
  dataSource,
  objectName,
  recordId,
  field,
  objectSchema,
  className,
}) => {
  const { t } = useDetailTranslation();
  const locale = useDisplayLocale();
  const { labelOfField, changeSideText } = useFieldChangeWording(objectName, objectSchema);
  const history = useFieldHistory({ dataSource, objectName, recordId, field });
  const label = labelOfField(field);
  // A move to another company is recorded by id (objectstack#44086): its names are read here.
  const isCompany = (change: FieldChangeEntry) => change.field === 'owning_company_id';
  const namedCompanyChange = useNamedCompanyChange(dataSource, history.entries.map((entry) => entry.change).filter(isCompany));
  const visible = history.entries.slice(0, history.shown).flatMap((entry) => {
    const change = isCompany(entry.change) ? namedCompanyChange(entry.change) : entry.change;
    return change ? [{ ...entry, change }] : [];
  });
  const settled = !history.loading || visible.length > 0;
  const none = settled && !history.loading && visible.length === 0 && history.exhausted;
  // The scan stopped at this action's batches with nothing found: the recent
  // activity holds no change of the field, which is not "never changed".
  const noneRecent = settled && !history.loading && visible.length === 0 && history.paused;

  return (
    <div className={cn('flex flex-col gap-2 text-sm', className)} data-field-history={field}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-medium text-foreground" data-field-history-label="">{label}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{t('detail.fieldHistory')}</span>
      </div>
      {history.denied ? (
        <p className="text-xs text-muted-foreground" data-field-history-denied="">
          {t('detail.activityAccessDenied')}
        </p>
      ) : history.failed ? (
        <p className="text-xs text-muted-foreground" data-field-history-failed="">
          {t('detail.activityLoadFailed')}
        </p>
      ) : none ? (
        <div className="flex flex-col gap-1" data-field-history-none="">
          <p className="text-muted-foreground">{t('detail.fieldHistoryNone')}</p>
          {history.creation && (
            <p className="text-xs text-muted-foreground" data-field-history-created="">
              {t('detail.createdBy')} {history.creation.actor}
              {' · '}
              <time dateTime={history.creation.at}>{formatWhen(history.creation.at, locale)}</time>
            </p>
          )}
        </div>
      ) : noneRecent ? (
        <p className="text-xs text-muted-foreground" data-field-history-none-recent="">
          {t('detail.fieldHistoryNoneRecent')}
        </p>
      ) : (
        <ol className="flex max-h-80 flex-col gap-2 overflow-y-auto" data-field-history-entries="">
          {visible.map((entry) => (
            <li key={entry.id} className="flex min-w-0 flex-col gap-0.5" data-field-history-entry="">
              <span className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground/80" data-field-history-actor="">{entry.actor}</span>
                {' · '}
                <time dateTime={entry.at}>{formatWhen(entry.at, locale)}</time>
              </span>
              <FieldChangeItem
                change={entry.change}
                // The card names the field once, above; each line is its values.
                label=""
                oldText={changeSideText(entry.change, 'old')}
                newText={changeSideText(entry.change, 'new')}
                emptyLabel={t('detail.fieldChangeEmpty')}
                expandLabel={t('detail.fieldChangeExpand')}
                collapseLabel={t('detail.fieldChangeCollapse')}
              />
            </li>
          ))}
        </ol>
      )}
      {history.loading && (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground" data-field-history-loading="">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          {t('detail.loading')}
        </span>
      )}
      {!history.loading && history.hasMore && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 self-start px-2 text-xs"
          onClick={history.loadMore}
          data-field-history-more=""
        >
          {t('detail.loadMore')}
        </Button>
      )}
    </div>
  );
};

/** The card's width and padding, one face for every entry point. */
const FIELD_HISTORY_POPOVER_CLASS = 'w-80 p-3';

export interface FieldHistoryButtonProps extends Omit<FieldHistoryCardProps, 'className'> {
  className?: string;
}

/**
 * The record page's entry point: a history button beside a field's value,
 * shown on hover and focus like the field's copy button, that opens the card
 * in place.
 */
export const FieldHistoryButton: React.FC<FieldHistoryButtonProps> = ({ className, ...card }) => {
  const { t } = useDetailTranslation();
  const [open, setOpen] = React.useState(false);
  const label = t('detail.fieldHistory');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  'h-6 w-6 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                  open && 'opacity-100',
                  className,
                )}
                aria-label={label}
                data-field-history-trigger={card.field}
                onClick={(e) => e.stopPropagation()}
              >
                <History className="h-3 w-3" />
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <PopoverContent align="end" className={FIELD_HISTORY_POPOVER_CLASS} onClick={(e) => e.stopPropagation()}>
        {open && <FieldHistoryCard {...card} />}
      </PopoverContent>
    </Popover>
  );
};

export interface FieldHistoryPopoverProps extends FieldHistoryCardProps {
  /** Where to open, in viewport coordinates (a list cell's context-menu point). */
  at: { x: number; y: number };
  onClose: () => void;
}

/**
 * The list's entry point: the card opened at a point, after the cell's
 * context menu chose 「Change history」. Mounted only while open.
 */
export const FieldHistoryPopover: React.FC<FieldHistoryPopoverProps> = ({ at, onClose, className, ...card }) => (
  <Popover open onOpenChange={(open) => { if (!open) onClose(); }}>
    <PopoverTrigger asChild>
      <span
        aria-hidden
        tabIndex={-1}
        data-testid="field-history-anchor"
        className="pointer-events-none fixed h-px w-px"
        style={{ left: at.x, top: at.y }}
      />
    </PopoverTrigger>
    <PopoverContent align="start" className={cn(FIELD_HISTORY_POPOVER_CLASS, className)}>
      <FieldHistoryCard {...card} />
    </PopoverContent>
  </Popover>
);
