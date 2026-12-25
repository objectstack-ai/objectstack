// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MetadataResourceHistoryPage — durable change log for one item
 * (Phase 3c).
 *
 * Calls `client.history(type, name)`, naming the item page's `?package=`
 * when it has one (objectstack#32905: a by-package name's versions are its
 * holders' interleaved, and a bare read of a name two hold is refused). The framework returns
 * `{ events: MetadataEvent[] }` where each event records who saved
 * what, with a monotonic `seq`. We render a vertical timeline; clicking
 * an event expands its payload diff.
 *
 * Rollback is intentionally not exposed in MVP — restoring a previous
 * version is just `client.save(type, name, oldPayload)` which already
 * works, but a one-click revert needs a confirmation flow we'll add
 * once admins ask for it.
 */

import * as React from 'react';
import { formatDateTimeStamp } from '@object-ui/core';
import { useDisplayLocale } from '@object-ui/i18n';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw, Loader2, RotateCcw } from 'lucide-react';
import { Button } from '@object-ui/components';
import { Badge } from '@object-ui/components';
import { Empty, EmptyTitle, EmptyDescription } from '@object-ui/components';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@object-ui/components';
import { t, tFormat, translateConsoleValue, useMetadataLocale } from '../metadata-admin/i18n.js';
import { useHistoryActorNames, type HistoryActorName } from './historyActors.js';
import { PageShell } from '../metadata-admin/PageShell.js';
import { isPackageAddressedHistoryMetaType } from '@objectstack/spec/browser-safe';
import { useMetadataAreaHost } from '../metadata-admin/metadataAreaHost.js';
import {
  useMetadataClient,
  useMetadataTypes,
  type RichMetadataTypeEntry,
} from '../metadata-admin/useMetadata.js';

export interface MetadataResourceHistoryPageProps {
  type?: string;
  name?: string;
}

type HistoryEvent = {
  seq?: number;
  /** Newer framework field — `create | update | delete | publish | revert`. */
  op?: string;
  /** Legacy field — kept for backward compat with older servers. */
  kind?: string;
  /** Per-(type,name) monotonic version used by rollback. */
  version?: number;
  /**
   * Who wrote it: a `sys_user` id (`sys_metadata_history.recorded_by`), or
   * `null` for a write no person made. Shown by the user's name
   * ({@link useHistoryActorNames}).
   */
  actor?: string | null;
  /**
   * The change note recorded with the write (`sys_metadata_history.change_note`,
   * `HistoryMetaItemResponseSchema` `events[].message`): a save's or publish's
   * note, ADR-0146 D1. Shown under the row; one the server wrote itself is
   * shown in the reader's language ({@link shownNote}).
   */
  message?: string;
  at?: string | number;
  /** ISO timestamp on newer servers. */
  ts?: string | number;
  payload?: unknown;
  hash?: string;
  [k: string]: unknown;
};

export function MetadataResourceHistoryPage({
  type: typeProp,
  name: nameProp,
}: MetadataResourceHistoryPageProps) {
  const params = useParams<{ type?: string; name?: string }>();
  const type = typeProp ?? params.type ?? '';
  const name = nameProp ?? params.name ?? '';
  const navigate = useNavigate();
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const { entries } = useMetadataTypes(client);
  const entry: RichMetadataTypeEntry | undefined = entries.find((t) => t.type === type);

  const [refreshKey, setRefreshKey] = React.useState(0);
  const [eventCount, setEventCount] = React.useState(0);
  // objectstack ADR-0146 D1 (#28561) — under Studio's "All metadata" area a
  // read-only package offers no rollback, and "Back to item" names the area's
  // item page with the query it came with (its `?package=` and scope).
  const areaHost = useMetadataAreaHost();
  const { pathname, search } = useLocation();
  // Anywhere else the item page is this URL minus its last (`history`)
  // segment, with the same query, under whatever route nesting mounted the
  // page. Cut from the URL as it is spelled, never resolved against the
  // matched route: that drops the whole route, and a relative `..` hands back
  // the item name decoded.
  const goBackToItem = () =>
    areaHost
      ? navigate(`${areaHost.basePath}/${encodeURIComponent(type)}/${encodeURIComponent(name)}${search}`)
      : navigate({ pathname: pathname.replace(/\/[^/]+\/?$/, ''), search });
  // objectstack#32905 — the item page's `?package=` names whose versions of a
  // by-package name (ADR-0150 D3) the timeline reads and a rollback restores:
  // the same holder the item page reads (`layered()`'s `packageId`). `all`
  // and the empty spelling name no package, as on the server's doors.
  const packageId = historyPackageOf(search);

  return (
    <PageShell
      entry={entry ?? { type, label: type }}
      itemName={name}
      subtitle={t('engine.edit.historySubtitle', locale)}
      stats={[{ label: t('engine.edit.historyEvents', locale), value: eventCount }]}
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={goBackToItem}
          >
            <ArrowLeft className="h-4 w-4 me-1" />
            {t('engine.edit.backToItem', locale)}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setRefreshKey((k) => k + 1)}
            aria-label={t('engine.edit.refresh', locale)}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
        </>
      }
    >
      <div className="p-6 max-w-4xl">
        <HistoryPanel
          type={type}
          name={name}
          refreshKey={refreshKey}
          onCount={setEventCount}
          client={client}
          locale={locale}
          packageId={packageId}
          onRollback={areaHost?.readOnly ? undefined : () => setRefreshKey((k) => k + 1)}
        />
      </div>
    </PageShell>
  );
}

/**
 * The package a history URL's `?package=` names, or `undefined` for none:
 * absent, empty or `all` — the spellings the server's history and rollback
 * doors fold to "no package".
 */
export function historyPackageOf(search: string): string | undefined {
  const value = new URLSearchParams(search).get('package');
  return value && value !== 'all' ? value : undefined;
}

/**
 * Embeddable version of the history timeline. Re-used by both the
 * routed full page and the right-side sheet on the edit page so we
 * keep a single visual + fetching implementation.
 *
 * Pass `onRollback` to enable the per-event Rollback action — the
 * embedded version inside ResourceEditPage uses it to refresh the
 * editor's layered view after restoring a previous version.
 */
export function HistoryPanel({
  type,
  name,
  refreshKey = 0,
  onCount,
  client,
  onRollback,
  rollbackConfirm,
  rollbackLabel,
  locale: localeProp,
  packageId,
}: {
  type: string;
  name: string;
  /**
   * objectstack#32905 — the holder of a by-package name (ADR-0150 D3) whose
   * versions to list and restore into, sent as `?package=` on both doors.
   * Omitted, a name two holders hold is refused 409 naming both, and the
   * refusal shows as the timeline's error; one holder reads as before.
   * Sent only for a type the doors address by package
   * (`isPackageAddressedHistoryMetaType`, a page, dashboard, report, app or
   * view included): they refuse `?package=` `400` on every
   * other type, whose log is the name's alone, so an object or capability opened
   * under a package reads and restores bare, as before.
   */
  packageId?: string;
  refreshKey?: number;
  onCount?: (n: number) => void;
  client: ReturnType<typeof useMetadataClient>;
  /** UI locale for the badges and notes. Omitted, the session's own. */
  locale?: string;
  /** Called after a successful rollback so the parent can refresh. */
  onRollback?: (version: number) => void;
  /** Confirmation message — defaults to a literal English string. */
  rollbackConfirm?: (version: number) => string;
  /** Tooltip / button label — defaults to "Rollback". */
  rollbackLabel?: string;
}) {
  const sessionLocale = useMetadataLocale();
  const locale = localeProp ?? sessionLocale;
  // The event time reads the DISPLAY locale — not `locale` above, which picks
  // the badge strings (objectui#9909).
  const displayLocale = useDisplayLocale();
  const [events, setEvents] = React.useState<HistoryEvent[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState<number | null>(null);
  const [rollingBack, setRollingBack] = React.useState<number | null>(null);
  // objectui#13333 — the version a rollback is being confirmed for, asked in
  // the in-app AlertDialog below rather than the browser's native `confirm()`.
  const [confirmVersion, setConfirmVersion] = React.useState<number | null>(null);
  const [localRefresh, setLocalRefresh] = React.useState(0);
  // objectstack#32905 — the package the doors address, for a type they address by package only.
  const addressedPackage = packageId && isPackageAddressedHistoryMetaType(type) ? packageId : undefined;
  // ADR-0146 D1 — the timeline names people, not ids.
  const actorNames = useHistoryActorNames(
    React.useMemo(
      () => events.map((ev) => ev.actor).filter((a): a is string => typeof a === 'string' && a !== ''),
      [events],
    ),
  );

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const result = await client.history<any>(type, name, {
          limit: 100,
          ...(addressedPackage ? { packageId: addressedPackage } : {}),
        });
        if (cancelled) return;
        const list = Array.isArray(result)
          ? result
          : Array.isArray(result?.events)
            ? result.events
            : [];
        // Reverse chronological — most recent first.
        const sorted = [...list].sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
        setEvents(sorted);
        onCount?.(sorted.length);
        setLoading(false);
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message ?? String(err));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, type, name, addressedPackage, refreshKey, localRefresh]);

  function rollbackMessage(version: number): string {
    return rollbackConfirm
      ? rollbackConfirm(version)
      : `Restore version ${version}? This writes the historical body back as the current overlay.`;
  }

  async function doRollback(version: number) {
    setRollingBack(version);
    setError(null);
    try {
      await (addressedPackage
        ? (client as any).rollback(type, name, version, { packageId: addressedPackage })
        : (client as any).rollback(type, name, version));
      onRollback?.(version);
      // Refetch so the new revert event shows up at the top.
      setLocalRefresh((k) => k + 1);
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setRollingBack(null);
    }
  }

  return (
    <>
      {loading && (
        <div className="text-sm text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> {t('engine.edit.loadingHistory', locale)}
        </div>
      )}
      {error && (
        <div className="text-sm text-destructive border border-destructive/30 rounded p-3 bg-destructive/5">
          {error}
        </div>
      )}
      {!loading && !error && events.length === 0 && (
        <Empty>
          <EmptyTitle>{t('engine.edit.historyEmptyTitle', locale)}</EmptyTitle>
          <EmptyDescription>
            {t('engine.edit.historyEmptyDesc', locale)}
          </EmptyDescription>
        </Empty>
      )}
      {!loading && events.length > 0 && (
        <ol className="space-y-2 relative ps-6 border-s">
          {events.map((ev, i) => {
            const isOpen = expanded === i;
            const op = shownOp(ev, events[i + 1]);
            const note = shownNote(ev.message, op, locale);
            const ts = ev.ts ?? ev.at;
            const canRollback = !!onRollback
              && typeof ev.version === 'number'
              && op !== 'delete'
              && op !== 'tombstone';
            return (
              <li key={`${ev.seq ?? i}-${i}`} className="relative">
                <span className="absolute -start-[27px] top-2 w-3 h-3 rounded-full bg-primary ring-4 ring-background" />
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setExpanded(isOpen ? null : i)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      setExpanded(isOpen ? null : i);
                    }
                  }}
                  className="border rounded-lg p-3 hover:border-primary/50 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="text-[10px] font-mono">
                      seq {ev.seq ?? '–'}
                    </Badge>
                    {typeof ev.version === 'number' && (
                      <Badge variant="outline" className="text-[10px] font-mono">
                        v{ev.version}
                      </Badge>
                    )}
                    {op && (
                      <Badge
                        className={
                          'text-[10px] ' +
                          (op === 'delete' || op === 'tombstone'
                            ? 'bg-red-100 text-red-800 hover:bg-red-100'
                            : op === 'create'
                              ? 'bg-blue-100 text-blue-800 hover:bg-blue-100'
                              : op === 'publish'
                                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100'
                                : op === 'revert'
                                  ? 'bg-amber-100 text-amber-900 hover:bg-amber-100'
                                  : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100')
                        }
                      >
                        {translateConsoleValue('op', String(op), locale)}
                      </Badge>
                    )}
                    {typeof ev.actor === 'string' && ev.actor !== '' && (
                      <HistoryActor id={ev.actor} name={actorNames.get(ev.actor)} locale={locale} />
                    )}
                    {ts && (
                      <span className="text-xs text-muted-foreground ms-auto">
                        {formatWhen(ts, displayLocale)}
                      </span>
                    )}
                    {canRollback && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 w-6 p-0"
                        title={rollbackLabel ?? t('engine.edit.rollback', locale)}
                        disabled={rollingBack !== null}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmVersion(ev.version!);
                        }}
                      >
                        {rollingBack === ev.version ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    )}
                  </div>
                  {note !== null && (
                    // ADR-0146 D1 — why the item changed, as its author wrote it.
                    <p
                      className="mt-1.5 text-xs text-foreground/80 whitespace-pre-wrap break-words"
                      data-testid="history-event-note"
                    >
                      {note}
                    </p>
                  )}
                  {isOpen && (
                    <pre dir="ltr" className="mt-2 text-xs font-mono bg-muted/30 rounded p-2 overflow-auto max-h-[280px]">
                      {safeStringify(ev)}
                    </pre>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <AlertDialog
        open={confirmVersion !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmVersion(null);
        }}
      >
        <AlertDialogContent data-testid="history-rollback-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmVersion !== null &&
                tFormat('engine.edit.rollbackConfirmTitle', locale, {
                  item: `${type}/${name}`,
                  version: confirmVersion,
                })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmVersion !== null && rollbackMessage(confirmVersion)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="history-rollback-confirm-cancel">
              {t('engine.cancel', locale)}
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="history-rollback-confirm-action"
              onClick={() => {
                const version = confirmVersion;
                setConfirmVersion(null);
                if (version !== null) void doRollback(version);
              }}
            >
              {rollbackLabel ?? t('engine.edit.rollback', locale)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * The operation an event is shown as. A draft row is new for each edit of a
 * published item, so the log can hold a `create` for an edit
 * (objectstack#43648). Where the event before it (`earlier`, the next one down
 * the list) left the item in place, the item was already there, so the `create`
 * is shown as an `update`. After a deletion, and as the first event, it is a
 * creation. The expanded event keeps the operation as it was recorded.
 */
function shownOp(event: HistoryEvent, earlier: HistoryEvent | undefined): string | undefined {
  const op = event.op ?? event.kind;
  if (op !== 'create' || !earlier) return op;
  const before = earlier.op ?? earlier.kind;
  return before === 'delete' || before === 'tombstone' ? op : 'update';
}

/**
 * objectstack#44760 — the notes the server writes itself when the person gave
 * none, each by the exact text it stores (`metadata-protocol`'s publish,
 * package publish, rollback and publish-undo doors, and the rollback of
 * `metadata`'s database loader), and the words that stand for it here. Rows
 * already stored carry them, so they are read, never migrated. Each stands
 * with the one operation the server writes it on, and its pattern holds the
 * whole note: the same words on another operation, or inside a longer
 * sentence, are a person's, and are shown as written.
 */
const SERVER_NOTES: ReadonlyArray<readonly [op: string, stored: RegExp, key: string]> = [
  ['publish', /^publish app package '[^']+'$/, 'engine.edit.historyNote.withPackage'],
  ['revert', /^(?:revert to|Rolled back to) version (?<version>\d+)$/, 'engine.edit.historyNote.rolledBack'],
  ['revert', /^revert commit \S+$/, 'engine.studio.overview.history.undone'],
];

/** The server's note on a single publish; older rows quote the draft's content hash, served keyed or withheld. */
const PUBLISH_NOTE = /^publish draft(?: \(hash (?:\(withheld\)|(?:hmac-)?sha256:[0-9a-f]+)\))?$/;

/**
 * The note an event shows, or `null` for none: a person's own words as they
 * wrote them, and a note the server wrote ({@link SERVER_NOTES}) in the
 * reader's language. The note of a plain publish says only what the `publish`
 * badge beside it says, so it shows nothing. The expanded event keeps the note
 * as it was recorded.
 */
function shownNote(message: unknown, op: string | undefined, locale?: string): string | null {
  if (typeof message !== 'string' || message.trim() === '') return null;
  if (op === 'publish' && PUBLISH_NOTE.test(message)) return null;
  for (const [writtenOn, stored, key] of SERVER_NOTES) {
    const match = op === writtenOn ? stored.exec(message) : null;
    if (match) return tFormat(key, locale, match.groups ?? {});
  }
  return message;
}

/** ADR-0146 D1 — who wrote one event, as {@link ActorName} names them. */
function HistoryActor({
  id,
  name,
  locale,
}: {
  id: string;
  name: HistoryActorName | undefined;
  locale?: string;
}) {
  return (
    <span className="text-xs text-muted-foreground" data-testid="history-event-actor">
      {t('engine.edit.historyBy', locale)} <ActorName id={id} name={name} locale={locale} />
    </span>
  );
}

/**
 * A recorded user id as a person: the user's name once the directory answered
 * with it (the id stays on the element's title), the plain id while it is still
 * being asked, and the id marked unresolved when no name came back — a deleted
 * user, or a directory this viewer cannot read. Shared with the Audit log tab.
 */
export function ActorName({
  id,
  name,
  locale,
}: {
  id: string;
  name: HistoryActorName | undefined;
  locale?: string;
}) {
  if (name?.kind === 'resolved') {
    return (
      <span className="text-foreground" title={id}>
        {name.name}
      </span>
    );
  }
  return (
    <>
      <span className="font-mono">{id}</span>
      {name?.kind === 'unresolved' && (
        <span className="ms-1 italic [unicode-bidi:isolate]" title={t('engine.edit.historyActorUnresolvedHint', locale)}>
          ({t('engine.edit.historyActorUnresolved', locale)})
        </span>
      )}
    </>
  );
}

/**
 * An event's time on the face the Audit log tab beside it draws: the shared
 * timestamp in the workspace's zone (objectstack#43098). A value that is not a
 * time is shown as it came.
 */
function formatWhen(at: string | number, locale: string): string {
  return Number.isNaN(new Date(at).getTime()) ? String(at) : formatDateTimeStamp(at, { locale });
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}
