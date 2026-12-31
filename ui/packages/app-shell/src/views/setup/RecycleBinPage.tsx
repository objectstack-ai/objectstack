// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Configuration → Recycle bin (ADR-0148 D2, objectstack#30239): every
 * deleted record whose object's recycle bin you manage, newest first; pick an
 * object to list only its records, restore one, or empty its bin.
 *
 * - The object list is the `object` catalog narrowed to the business objects
 *   whose `manageRecycleBin` the caller holds (the spec's fold over
 *   `/auth/me/permissions`). A caller who manages none sees that said, and no
 *   bin read is sent.
 * - With no object picked the page shows the overview (objectstack#39474,
 *   `recycleBin.overview`): one page of every managed object's entries, newest
 *   first, with an Object column; each object's count sits beside it in the
 *   list. The server builds that set from the caller's own grants and masks
 *   each row by its object, so the page shows what it is served. There is no
 *   empty across objects: emptying stays on a picked object.
 * - Picking an object reads one page of its bin (`limit` 50, the door's own
 *   default); "Load more" reads the next page while the door says there is one.
 * - Restore is the delete toast's own Undo (`recordDelete.undo`): a restore
 *   under the original ids, never a create, and a refusal says why in the
 *   user's language, naming objects and fields by label.
 * - Where the panel is too narrow for the table (a phone, a tablet beside the
 *   object list) both lists are cards instead, Restore under each
 *   record (objectstack#47384).
 * - Empty asks first, says it is permanent, and reports how many it removed.
 * - Restore and Empty are each offered only where the server serves the caller
 *   that operation on the object (`apiOperations`).
 */

import * as React from 'react';
import { toast } from 'sonner';
import { Trash2, Loader2, AlertCircle, RotateCcw } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Skeleton,
  buttonVariants,
} from '@object-ui/components';
import { formatDate, formatDateTime, getRecordDisplayName, recordDelete, recycleBinRestoreRefusalText, refusalToast } from '@object-ui/core';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { useSettingsPagesNamespace } from '@object-ui/i18n/namespaces/settings-pages';
import { usePermissions } from '@object-ui/permissions';
import { useAdapter, useMetadata } from '@object-ui/react';
import { useSearchParams } from 'react-router-dom';
import { I18nNamespaceGate } from '../../components/I18nNamespaceGate.js';
import { recycleBinRefusalLabelsOf, recycleBinRestoreOf } from '../../utils/recycleBinRestore.js';
import { CatalogAssignmentPage } from './CatalogAssignmentPage.js';
import type { CatalogEntry } from './peopleAssignments.js';
import {
  RECYCLE_BIN_OBJECT_PARAM,
  RECYCLE_BIN_PAGE_SIZE,
  countsByObject,
  entryRecord,
  managedRecycleBinObjects,
  mayEmptyRecycleBin,
  recycleBinDoorsOf,
  type RecycleBinListEntry,
  type RecycleBinOverviewPage,
} from './recycleBin.js';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Its strings (`recycleBin.page.*`) are the lazy `settings-pages` i18n namespace's, so the page body
 * renders under `I18nNamespaceGate`, waiting on `useSettingsPagesNamespace()`.
 */
export function RecycleBinPage() {
  const settingsPagesNamespace = useSettingsPagesNamespace();
  return (
    <I18nNamespaceGate name="settings-pages" namespace={settingsPagesNamespace}>
      <RecycleBinPageBody />
    </I18nNamespaceGate>
  );
}

function RecycleBinPageBody() {
  const { t } = useObjectTranslation();
  const { isLoaded, effectiveObjects } = usePermissions();
  const adapter = useAdapter();
  const doors = React.useMemo(() => recycleBinDoorsOf(adapter), [adapter]);
  const [search] = useSearchParams();
  const picked = search.get(RECYCLE_BIN_OBJECT_PARAM) ?? '';
  const select = React.useCallback(
    (entries: CatalogEntry[]) => managedRecycleBinObjects(entries, effectiveObjects),
    [effectiveObjects],
  );
  // objectstack#39474 — each managed object's entry count, beside it in the
  // list. The overview's own read carries them; with an object picked, one
  // smallest overview page reads them, and again after a restore or an empty.
  const [counts, setCounts] = React.useState<Record<string, number> | undefined>(undefined);
  const [countsNonce, setCountsNonce] = React.useState(0);
  const refreshCounts = React.useCallback(() => setCountsNonce((n) => n + 1), []);
  const takeCounts = React.useCallback((page: RecycleBinOverviewPage) => setCounts(countsByObject(page.counts)), []);
  React.useEffect(() => {
    if (!isLoaded || !picked || typeof doors?.overview !== 'function') return;
    let live = true;
    doors.overview({ limit: 1 }).then(
      (page) => {
        if (live) setCounts(countsByObject(page.counts));
      },
      () => {
        /* no count is shown; the list itself is unaffected */
      },
    );
    return () => {
      live = false;
    };
  }, [doors, isLoaded, picked, countsNonce]);
  const entryBadge = React.useCallback(
    (entry: CatalogEntry) => {
      const count = counts?.[entry.name];
      if (!count) return null;
      return (
        <span
          className="shrink-0 rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground"
          aria-label={t('recycleBin.page.entryCount', { count })}
          data-testid="recycle-bin-object-count"
        >
          {count}
        </span>
      );
    },
    [counts, t],
  );
  if (!isLoaded) {
    return (
      <div className="space-y-2 p-6" data-testid="setup-recycle-bin-loading">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }
  return (
    <CatalogAssignmentPage
      type="object"
      param={RECYCLE_BIN_OBJECT_PARAM}
      testId="setup-recycle-bin"
      icon={<Trash2 className="h-4 w-4" />}
      select={select}
      entryBadge={entryBadge}
      renderUnpicked={
        typeof doors?.overview === 'function'
          ? (entries) => <RecycleBinOverview objects={entries} onCounts={takeCounts} />
          : undefined
      }
      copy={{
        title: t('recycleBin.page.title'),
        subtitle: t('recycleBin.page.subtitle'),
        listLabel: t('recycleBin.page.objectsList'),
        filterPlaceholder: t('recycleBin.page.objectsFilter'),
        emptyTitle: t('recycleBin.page.noObjectsTitle'),
        emptyBody: t('recycleBin.page.noObjectsBody'),
        pick: t('recycleBin.page.pick'),
        loadFailed: t('recycleBin.page.objectsLoadFailed'),
        noMatch: t('setupAssignments.noMatch'),
        notFound: (name) => t('setupAssignments.notFound', { name }),
        retry: t('setupAssignments.retry'),
        refresh: t('setupAssignments.refresh'),
      }}
      renderSection={(name, entry) => (
        <RecycleBinSection objectName={name} objectLabel={entry.label} onChanged={refreshCounts} />
      )}
    />
  );
}

type BinRead =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; entries: RecycleBinListEntry[]; hasMore: boolean };

/** The sentence for a failed bin read or empty: a known door code's, else the server message. */
function failureText(t: Translate, err: unknown, labels: ReturnType<typeof recycleBinRefusalLabelsOf>): string {
  return recycleBinRestoreRefusalText(t, err, labels) ?? (err instanceof Error ? err.message : '');
}

const personLabel = (u: Record<string, unknown>): string => {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return text(u.full_name) || text(u.name) || text(u.display_name) || text(u.email);
};

/**
 * Name the people a page cites: one batched `sys_user` read per page; a
 * refused read leaves the ids as the text.
 */
function usePeopleLookUp(
  adapter: unknown,
  setPeople: React.Dispatch<React.SetStateAction<Record<string, string>>>,
  people: Record<string, string>,
) {
  const lookUpPeople = React.useCallback(
    async (entries: RecycleBinListEntry[], known: Record<string, string>) => {
      const wanted = [...new Set(entries.map((e) => e.deletedBy).filter((id): id is string => !!id && !(id in known)))];
      const find = (adapter as { find?: (o: string, q: unknown) => Promise<unknown> } | null)?.find;
      if (wanted.length === 0 || typeof find !== 'function') return;
      try {
        const res = await find.call(adapter, 'sys_user', { $filter: { id: { $in: wanted } }, $top: wanted.length });
        const rows = (Array.isArray(res) ? res : ((res as { data?: unknown[] } | null)?.data ?? [])) as Record<string, unknown>[];
        const found: Record<string, string> = {};
        for (const row of rows) {
          const label = row?.id != null ? personLabel(row) : '';
          if (label) found[String(row.id)] = label;
        }
        if (Object.keys(found).length > 0) setPeople((prev) => ({ ...prev, ...found }));
      } catch {
        /* the id stays the text */
      }
    },
    [adapter, setPeople],
  );
  const peopleRef = React.useRef(people);
  peopleRef.current = people;
  return { lookUpPeople, peopleRef };
}

/**
 * One deleted record where the table's columns do not fit the panel and its
 * Restore button sat outside the screen: the record's name, its facts one per
 * line, and Restore under them. It takes the table's own values and Restore.
 */
function EntryCard({
  name,
  related,
  facts,
  restore,
}: {
  name: string;
  related: number;
  facts: ReadonlyArray<readonly [label: string, value: string]>;
  restore: { busy: boolean; disabled: boolean; run: () => void } | null;
}) {
  const { t } = useObjectTranslation();
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0" data-testid="recycle-bin-card">
      <div className="min-w-0">
        <div className="break-words text-sm font-medium">{name}</div>
        {related > 0 && (
          <div className="text-xs text-muted-foreground">{t('recycleBin.page.related', { count: related })}</div>
        )}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        {facts.map(([label, value]) => (
          <React.Fragment key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words">{value}</dd>
          </React.Fragment>
        ))}
      </dl>
      {restore && (
        <Button variant="outline" size="sm" className="gap-1" disabled={restore.disabled} onClick={restore.run}>
          {restore.busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
          {t('recycleBin.page.restore')}
        </Button>
      )}
    </li>
  );
}

/**
 * A time and a day as a list's `datetime` and `date` columns write them, in the
 * workspace's zone, which can put the day on the next or the previous one
 * (objectstack#43098). An unreadable one as given, none as a dash.
 */
function useDisplayTimes() {
  const displayLocale = useDisplayLocale();
  const when = (at: string | null) => {
    if (!at) return '—';
    return Number.isNaN(Date.parse(at)) ? at : formatDateTime(at, { style: 'compact', locale: displayLocale });
  };
  const day = (at: string | null) => {
    if (!at) return '—';
    // The year is always written: an entry deleted in December is purged in January.
    return Number.isNaN(Date.parse(at)) ? at : formatDate(at, undefined, { locale: displayLocale, alwaysShowYear: true });
  };
  return { when, day };
}

export function RecycleBinSection({
  objectName,
  objectLabel,
  onChanged,
}: {
  objectName: string;
  objectLabel: string;
  /** Told after a restore or an empty changed the bin (the page re-reads its counts). */
  onChanged?: () => void;
}) {
  const { t } = useObjectTranslation();
  const adapter = useAdapter();
  const metadata = useMetadata();
  const { effectiveObjects } = usePermissions();
  const objectDef = React.useMemo(
    () => (metadata.objects ?? []).find((o: { name?: unknown } | null) => o?.name === objectName),
    [metadata.objects, objectName],
  );
  const doors = React.useMemo(() => recycleBinDoorsOf(adapter), [adapter]);
  const restore = recycleBinRestoreOf(adapter as Parameters<typeof recycleBinRestoreOf>[0], objectName, effectiveObjects);
  // A refusal names objects by label: this one by the page's, a parent by its
  // definition's, either falling back to the machine name.
  const labels = React.useMemo(() => {
    const objects = (metadata.objects ?? []) as Array<{ name?: unknown; label?: unknown } | null>;
    const labelOf = (name: string) => {
      if (name === objectName) return objectLabel;
      const label = objects.find((o) => o?.name === name)?.label;
      return typeof label === 'string' && label !== '' ? label : name;
    };
    return recycleBinRefusalLabelsOf(objectName, objectDef, labelOf);
  }, [metadata.objects, objectName, objectDef, objectLabel]);

  const [read, setRead] = React.useState<BinRead>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [restoring, setRestoring] = React.useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = React.useState(false);
  const [emptying, setEmptying] = React.useState(false);
  const [people, setPeople] = React.useState<Record<string, string>>({});
  const [nonce, setNonce] = React.useState(0);
  const { lookUpPeople, peopleRef } = usePeopleLookUp(adapter, setPeople, people);

  React.useEffect(() => {
    let live = true;
    setRead({ kind: 'loading' });
    if (!doors) {
      setRead({ kind: 'failed', message: t('recycleBin.refusal.notAvailable') });
      return;
    }
    doors.list(objectName, { limit: RECYCLE_BIN_PAGE_SIZE, offset: 0 }).then(
      (page) => {
        if (!live) return;
        setRead({ kind: 'ready', entries: page.entries, hasMore: page.hasMore });
        void lookUpPeople(page.entries, peopleRef.current);
      },
      (err) => {
        if (live) setRead({ kind: 'failed', message: failureText(t, err, labels) });
      },
    );
    return () => {
      live = false;
    };
    // `t` and `labels` only word a failure; a language change does not re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doors, objectName, nonce, lookUpPeople]);

  const loadMore = async () => {
    if (!doors || read.kind !== 'ready') return;
    setLoadingMore(true);
    try {
      const page = await doors.list(objectName, { limit: RECYCLE_BIN_PAGE_SIZE, offset: read.entries.length });
      setRead((prev) =>
        prev.kind === 'ready' ? { kind: 'ready', entries: [...prev.entries, ...page.entries], hasMore: page.hasMore } : prev,
      );
      void lookUpPeople(page.entries, peopleRef.current);
    } catch (err) {
      toast.error(t('recycleBin.page.loadFailed', { object: objectLabel }), { description: failureText(t, err, labels) });
    } finally {
      setLoadingMore(false);
    }
  };

  const restoreEntry = async (entry: RecycleBinListEntry) => {
    if (!restore) return;
    setRestoring(entry.id);
    const restored = await recordDelete.undo(
      { t, label: objectLabel, objectDef, toast, refusalLabels: labels, restore },
      entryRecord(entry),
      entry.id,
    );
    setRestoring(null);
    // A restored entry leaves the bin; nothing else on the page changed.
    if (restored) {
      setRead((prev) =>
        prev.kind === 'ready' ? { ...prev, entries: prev.entries.filter((e) => e.id !== entry.id) } : prev,
      );
      onChanged?.();
    }
  };

  const emptyBin = async () => {
    if (!doors) return;
    setEmptying(true);
    // A refusal stays until it is closed or the bin is emptied again (objectstack#46108).
    const refusal = refusalToast(toast, { name: 'emptyRecycleBin', objectName });
    refusal.close();
    try {
      const { removed } = await doors.empty(objectName);
      toast.success(t('recycleBin.page.emptied', { count: removed }));
      setRead({ kind: 'ready', entries: [], hasMore: false });
      onChanged?.();
    } catch (err) {
      refusal.raise(t('recycleBin.page.emptyFailed', { object: objectLabel }), { description: failureText(t, err, labels) });
    } finally {
      setEmptying(false);
    }
  };

  const { when, day } = useDisplayTimes();

  let body: React.ReactNode;
  if (read.kind === 'loading') {
    body = (
      <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground" data-testid="recycle-bin-loading">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      </div>
    );
  } else if (read.kind === 'failed') {
    body = (
      <div role="alert" className="space-y-2 text-sm" data-testid="recycle-bin-load-failed">
        <div className="flex items-start gap-2 text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {t('recycleBin.page.loadFailed', { object: objectLabel })} {read.message}
          </span>
        </div>
        <Button variant="outline" size="sm" onClick={() => setNonce((n) => n + 1)}>
          {t('setupAssignments.retry')}
        </Button>
      </div>
    );
  } else if (read.entries.length === 0) {
    body = (
      <p className="py-2 text-sm text-muted-foreground" data-testid="recycle-bin-empty">
        {t('recycleBin.page.entriesEmpty', { object: objectLabel })}
      </p>
    );
  } else {
    body = (
      <>
        <table className="hidden w-full text-sm @xl:table" data-testid="recycle-bin-entries">
          <thead>
            <tr className="border-b text-left rtl:text-right text-xs text-muted-foreground">
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colRecord')}</th>
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colDeletedBy')}</th>
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colDeletedAt')}</th>
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colKeptUntil')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {read.entries.map((entry) => {
              const name = getRecordDisplayName(objectDef, entryRecord(entry));
              const related = entry.recordCount - 1;
              return (
                <tr key={entry.id} className="border-b last:border-0" data-testid="recycle-bin-entry">
                  <td className="py-2 pe-3">
                    <span className="block font-medium">{name}</span>
                    {related > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {t('recycleBin.page.related', { count: related })}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pe-3">{entry.deletedBy ? (people[entry.deletedBy] ?? entry.deletedBy) : '—'}</td>
                  <td className="py-2 pe-3 whitespace-nowrap">{when(entry.deletedAt)}</td>
                  <td className="py-2 pe-3 whitespace-nowrap">{day(entry.purgeAfter)}</td>
                  <td className="py-2 text-end">
                    {restore && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1 text-xs"
                        disabled={restoring !== null || emptying}
                        onClick={() => void restoreEntry(entry)}
                      >
                        {restoring === entry.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        {t('recycleBin.page.restore')}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <ul className="divide-y @xl:hidden" data-testid="recycle-bin-cards">
          {read.entries.map((entry) => (
            <EntryCard
              key={entry.id}
              name={getRecordDisplayName(objectDef, entryRecord(entry))}
              related={entry.recordCount - 1}
              facts={[
                [t('recycleBin.page.colDeletedBy'), entry.deletedBy ? (people[entry.deletedBy] ?? entry.deletedBy) : '—'],
                [t('recycleBin.page.colDeletedAt'), when(entry.deletedAt)],
                [t('recycleBin.page.colKeptUntil'), day(entry.purgeAfter)],
              ]}
              restore={restore ? { busy: restoring === entry.id, disabled: restoring !== null || emptying, run: () => void restoreEntry(entry) } : null}
            />
          ))}
        </ul>
        {read.hasMore && (
          <div className="pt-3">
            <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}
              {t('recycleBin.page.loadMore')}
            </Button>
          </div>
        )}
      </>
    );
  }

  const mayEmpty = mayEmptyRecycleBin(effectiveObjects, objectName);
  const canEmpty = read.kind === 'ready' && (read.entries.length > 0 || read.hasMore);

  return (
    <div className="mt-4 rounded-md border" data-testid="recycle-bin-section">
      {mayEmpty && (
        <div className="flex items-center justify-end border-b px-4 py-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1 text-xs text-destructive"
            disabled={!canEmpty || emptying || restoring !== null}
            onClick={() => setConfirmEmpty(true)}
            data-testid="recycle-bin-empty-action"
          >
            {emptying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            {t('recycleBin.page.emptyAction')}
          </Button>
        </div>
      )}
      <div className="@container overflow-x-auto px-4 py-3">{body}</div>

      <AlertDialog open={confirmEmpty} onOpenChange={setConfirmEmpty}>
        <AlertDialogContent data-testid="recycle-bin-empty-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('recycleBin.page.emptyTitle', { object: objectLabel })}</AlertDialogTitle>
            <AlertDialogDescription>{t('recycleBin.page.emptyBody', { object: objectLabel })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={() => {
                setConfirmEmpty(false);
                void emptyBin();
              }}
            >
              {t('recycleBin.page.emptyAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * objectstack#39474 — the overview: one page of the entries of every object
 * whose bin the caller manages (`recycleBin.overview`), newest first, with an
 * Object column. `objects` are the listed (managed) catalog entries, which
 * name each entry's object by label. Restore is per entry, under the entry's
 * own object, as the per-object page restores; there is no empty here.
 */
export function RecycleBinOverview({
  objects,
  onCounts,
}: {
  objects: CatalogEntry[];
  /** Told each page's per-object counts, for the list beside it. */
  onCounts?: (page: RecycleBinOverviewPage) => void;
}) {
  const { t } = useObjectTranslation();
  const adapter = useAdapter();
  const metadata = useMetadata();
  const { effectiveObjects } = usePermissions();
  const doors = React.useMemo(() => recycleBinDoorsOf(adapter), [adapter]);
  const { when, day } = useDisplayTimes();

  const definitions = (metadata.objects ?? []) as Array<{ name?: unknown; label?: unknown } | null>;
  const definitionOf = (name: string) => definitions.find((o) => o?.name === name);
  const labelOf = (name: string) => {
    const listed = objects.find((o) => o.name === name)?.label;
    if (listed) return listed;
    const label = definitionOf(name)?.label;
    return typeof label === 'string' && label !== '' ? label : name;
  };

  const [read, setRead] = React.useState<BinRead>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [restoring, setRestoring] = React.useState<string | null>(null);
  const [people, setPeople] = React.useState<Record<string, string>>({});
  const [nonce, setNonce] = React.useState(0);
  const { lookUpPeople, peopleRef } = usePeopleLookUp(adapter, setPeople, people);
  const onCountsRef = React.useRef(onCounts);
  onCountsRef.current = onCounts;
  const countsRef = React.useRef<RecycleBinOverviewPage['counts']>([]);

  /** The sentence for a failed read: a known door code's, else the server message. */
  const failure = (err: unknown) =>
    recycleBinRestoreRefusalText(t, err, recycleBinRefusalLabelsOf('', undefined, labelOf)) ??
    (err instanceof Error ? err.message : '');

  React.useEffect(() => {
    let live = true;
    setRead({ kind: 'loading' });
    if (typeof doors?.overview !== 'function') {
      setRead({ kind: 'failed', message: t('recycleBin.refusal.notAvailable') });
      return;
    }
    doors.overview({ limit: RECYCLE_BIN_PAGE_SIZE, offset: 0 }).then(
      (page) => {
        if (!live) return;
        setRead({ kind: 'ready', entries: page.entries, hasMore: page.hasMore });
        countsRef.current = page.counts;
        onCountsRef.current?.(page);
        void lookUpPeople(page.entries, peopleRef.current);
      },
      (err) => {
        if (live) setRead({ kind: 'failed', message: failure(err) });
      },
    );
    return () => {
      live = false;
    };
    // `t` and the labels only word a failure; a language change does not re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doors, nonce, lookUpPeople]);

  const loadMore = async () => {
    if (typeof doors?.overview !== 'function' || read.kind !== 'ready') return;
    setLoadingMore(true);
    try {
      const page = await doors.overview({ limit: RECYCLE_BIN_PAGE_SIZE, offset: read.entries.length });
      setRead((prev) =>
        prev.kind === 'ready' ? { kind: 'ready', entries: [...prev.entries, ...page.entries], hasMore: page.hasMore } : prev,
      );
      countsRef.current = page.counts;
      onCountsRef.current?.(page);
      void lookUpPeople(page.entries, peopleRef.current);
    } catch (err) {
      toast.error(t('recycleBin.page.overviewLoadFailed'), { description: failure(err) });
    } finally {
      setLoadingMore(false);
    }
  };

  const restoreEntry = async (entry: RecycleBinListEntry) => {
    const restore = recycleBinRestoreOf(adapter as Parameters<typeof recycleBinRestoreOf>[0], entry.object, effectiveObjects);
    if (!restore) return;
    const objectDef = definitionOf(entry.object);
    setRestoring(entry.id);
    const restored = await recordDelete.undo(
      {
        t,
        label: labelOf(entry.object),
        objectDef,
        toast,
        refusalLabels: recycleBinRefusalLabelsOf(entry.object, objectDef, labelOf),
        restore,
      },
      entryRecord(entry),
      entry.id,
    );
    setRestoring(null);
    if (restored) {
      setRead((prev) =>
        prev.kind === 'ready' ? { ...prev, entries: prev.entries.filter((e) => e.id !== entry.id) } : prev,
      );
      // The count beside the list moves with it.
      const counts = countsRef.current.map((c) => (c.object === entry.object ? { ...c, count: c.count - 1 } : c));
      countsRef.current = counts;
      onCountsRef.current?.({ counts, entries: [], hasMore: false });
    }
  };

  let body: React.ReactNode;
  if (read.kind === 'loading') {
    body = (
      <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground" data-testid="recycle-bin-overview-loading">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      </div>
    );
  } else if (read.kind === 'failed') {
    body = (
      <div role="alert" className="space-y-2 text-sm" data-testid="recycle-bin-overview-load-failed">
        <div className="flex items-start gap-2 text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {t('recycleBin.page.overviewLoadFailed')} {read.message}
          </span>
        </div>
        <Button variant="outline" size="sm" onClick={() => setNonce((n) => n + 1)}>
          {t('setupAssignments.retry')}
        </Button>
      </div>
    );
  } else if (read.entries.length === 0) {
    body = (
      <p className="py-2 text-sm text-muted-foreground" data-testid="recycle-bin-overview-empty">
        {t('recycleBin.page.overviewEmpty')}
      </p>
    );
  } else {
    body = (
      <>
        <table className="hidden w-full text-sm @xl:table" data-testid="recycle-bin-overview-entries">
          <thead>
            <tr className="border-b text-left rtl:text-right text-xs text-muted-foreground">
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colRecord')}</th>
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colObject')}</th>
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colDeletedBy')}</th>
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colDeletedAt')}</th>
              <th className="py-2 pe-3 font-medium">{t('recycleBin.page.colKeptUntil')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {read.entries.map((entry) => {
              const name = getRecordDisplayName(definitionOf(entry.object), entryRecord(entry));
              const related = entry.recordCount - 1;
              const canRestore = !!recycleBinRestoreOf(
                adapter as Parameters<typeof recycleBinRestoreOf>[0],
                entry.object,
                effectiveObjects,
              );
              return (
                <tr key={entry.id} className="border-b last:border-0" data-testid="recycle-bin-overview-entry">
                  <td className="py-2 pe-3">
                    <span className="block font-medium">{name}</span>
                    {related > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {t('recycleBin.page.related', { count: related })}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pe-3">{labelOf(entry.object)}</td>
                  <td className="py-2 pe-3">{entry.deletedBy ? (people[entry.deletedBy] ?? entry.deletedBy) : '—'}</td>
                  <td className="py-2 pe-3 whitespace-nowrap">{when(entry.deletedAt)}</td>
                  <td className="py-2 pe-3 whitespace-nowrap">{day(entry.purgeAfter)}</td>
                  <td className="py-2 text-end">
                    {canRestore && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1 text-xs"
                        disabled={restoring !== null}
                        onClick={() => void restoreEntry(entry)}
                      >
                        {restoring === entry.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        {t('recycleBin.page.restore')}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <ul className="divide-y @xl:hidden" data-testid="recycle-bin-overview-cards">
          {read.entries.map((entry) => {
            const canRestore = !!recycleBinRestoreOf(
              adapter as Parameters<typeof recycleBinRestoreOf>[0],
              entry.object,
              effectiveObjects,
            );
            return (
              <EntryCard
                key={entry.id}
                name={getRecordDisplayName(definitionOf(entry.object), entryRecord(entry))}
                related={entry.recordCount - 1}
                facts={[
                  [t('recycleBin.page.colObject'), labelOf(entry.object)],
                  [t('recycleBin.page.colDeletedBy'), entry.deletedBy ? (people[entry.deletedBy] ?? entry.deletedBy) : '—'],
                  [t('recycleBin.page.colDeletedAt'), when(entry.deletedAt)],
                  [t('recycleBin.page.colKeptUntil'), day(entry.purgeAfter)],
                ]}
                restore={canRestore ? { busy: restoring === entry.id, disabled: restoring !== null, run: () => void restoreEntry(entry) } : null}
              />
            );
          })}
        </ul>
        {read.hasMore && (
          <div className="pt-3">
            <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}
              {t('recycleBin.page.loadMore')}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <div data-testid="recycle-bin-overview">
      <h2 className="text-base font-semibold">{t('recycleBin.page.allTitle')}</h2>
      <div className="mt-4 rounded-md border">
        <div className="@container overflow-x-auto px-4 py-3">{body}</div>
      </div>
    </div>
  );
}
