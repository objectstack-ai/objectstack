/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * DrillDownDrawer — lists the underlying records behind a clicked pivot
 * cell / chart segment / metric tile, in a centred dialog (or a side drawer).
 *
 * The dialog (objectstack-ai/objectstack#36256) floats over the page about
 * 70% wide and 65% tall with the shared dialog card, and dims and blurs
 * nothing behind it: it is non-modal, so the page stays readable, and a
 * click outside it closes it. A phone keeps the side drawer. A button in the
 * header makes either fill the window and brings it back, except on a phone,
 * where it does already (objectstack-ai/objectstack#45624). Either way the
 * body is the standard list (`DrillRecordList`) when the renderer has one
 * registered; a renderer without `@object-ui/plugin-list` lists the records
 * in `ObjectDataTable`. A record's name opens its page through the host
 * (`DrillNavigationContext.openRecord`); a host that offers no page (a
 * page block's metric or pivot) opens the record in a dialog, as before.
 */

import React from 'react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  RecordTopBarButton,
  cn,
  useIsMobile,
} from '@object-ui/components';
import { SchemaRenderer, useDrillNavigation } from '@object-ui/react';
import { useSafeTranslate } from '@object-ui/i18n';
import { AlertTriangle, Loader2, Maximize2, Minimize2 } from 'lucide-react';
import { ObjectDataTable } from './ObjectDataTable';
import { DrillRecordList, drillListAvailable } from './DrillRecordList';
import { withoutRecordIdLeg } from './drillConditions';

export interface DrillDownDrawerProps {
  open: boolean;
  onClose: () => void;
  /** Drawer/dialog header. */
  title: string;
  /**
   * Where the drill lands: `'drawer'` (right-side Sheet), `'dialog'` (centered
   * Dialog), or `'navigate'` (skip the in-place view and open the object's full
   * list page via the host's drill navigation). `'navigate'` falls back to
   * `'drawer'` when no host navigation handler is available.
   */
  target?: 'drawer' | 'dialog' | 'navigate';
  /** Object name to query. */
  objectName: string;
  /** Filter applied to the drilled list. */
  filter?: Record<string, unknown>;
  /** Optional inline data source override (otherwise inherited via context). */
  dataSource?: any;
  /** Optional column whitelist. */
  columns?: string[];
  /**
   * The fields the drilled number stands for — its grouped and measured
   * fields. With no `columns` whitelist the list opens with the record's name
   * and the object's `highlightFields` (else its first business fields),
   * these fields always among them (objectstack-ai/objectstack#44995). The reader adds the rest.
   * The record id and a hidden field draw no column. A 「is not null」 on one of
   * these fields still filters the list, but is no chip: it is what counting
   * the field means (objectstack-ai/objectstack#44995).
   */
  defaultColumns?: string[];
  /** Optional max rows. */
  maxRows?: number;
  /** Optional className on the inner container. */
  className?: string;
  /**
   * M3: drill into an analytical report instead of the raw record list.
   * When the value is a dataset-bound report (ADR-0021: a `dataset`, or a
   * `joined` report whose blocks bind one; see {@link isDatasetBoundReport})
   * the drawer body renders a `report` node wrapping it
   * (`{ type: 'report', report }`) via `SchemaRenderer` (objectui#11440; the
   * retired `spec-report` alias carried the same wrapper). The widget's
   * `filter` is joined to the report's own `runtimeFilter` with `$and` and
   * written as the report's `runtimeFilter`, the one filter key the dataset
   * renderer applies (objectui#5137, objectui#11506), so the metric's scope
   * flows into the report. The report itself can drill further (into a list /
   * record) via its own row-click protocol. Any other value lists the records,
   * the two retired forms the authoring faces refuse by name among them: a
   * `{ name }` reference (objectui#11517) and the pre-9.0 `objectName` form
   * (objectui#11506).
   */
  report?: Record<string, unknown>;
  /**
   * Shown in place of the record list when there is no list to read yet, or
   * none can be read (a dataset drill across a relationship,
   * `resolveDatasetDrillFilter` in `@object-ui/core`):
   *
   * - `'resolving'` — the relationship path is still being checked (one
   *   schema read per hop; no related id is read);
   * - `'too-many'` — kept for compatibility: a relationship drill no longer
   *   produces it, because it reads no related ids to count;
   * - `'unavailable'` — the relationship cannot be resolved from here;
   * - `'failed'` — a read on the way failed.
   *
   * Each is a localized sentence for the viewer, never a server diagnostic.
   * A list read the server refuses shows the `'failed'` sentence too.
   */
  notice?: DrillDownNotice;
}

/** What {@link DrillDownDrawer} shows in place of its record list — see `notice`. */
export type DrillDownNotice = 'resolving' | 'too-many' | 'unavailable' | 'failed';

/** The viewer's sentence for each notice, under `dashboard.drill*`. */
const DRILL_NOTICE_COPY: Record<Exclude<DrillDownNotice, 'resolving'>, { key: string; fallback: string }> = {
  'too-many': {
    key: 'dashboard.drillTooMany',
    fallback: 'Too many records are related to this value to list them here. Narrow the dashboard filters and try again.',
  },
  unavailable: {
    key: 'dashboard.drillUnavailable',
    fallback: 'The records behind this value can’t be listed from here.',
  },
  failed: {
    key: 'dashboard.drillFailed',
    fallback: 'The records behind this value couldn’t be loaded. Try again later.',
  },
};

/**
 * Is this drill `report` a dataset-bound report (ADR-0021) — the shape
 * `DrillDownConfig.report` declares (`@objectstack/spec`'s `ReportSchema`) and
 * the `report` node draws through its dataset renderer?
 *
 * The same reading as `isDatasetReport` in `@object-ui/plugin-report`, which
 * this package does not depend on: a non-empty `dataset`, or a `joined` report
 * with at least one block that binds one. So the drawer sends a report to the
 * `report` node exactly when that node renders it through the renderer that
 * reads `runtimeFilter`.
 *
 * objectui#11506 replaced the predicate this used to be, "a `columns` array or
 * an `objectName` key". Both limbs were markers of the pre-9.0 object-bound
 * report (`objectName` plus column objects), whose drill shape had no producer
 * and is retired: through the real drawer it drew an empty presentation and
 * issued no query, so it applied no filter under either key. A dataset-bound
 * matrix passed only because its `columns` (dimension names across) is also an
 * array, while a tabular, summary or joined dataset report, which carries no
 * `columns`, listed the records instead of drawing the report.
 */
function isDatasetBoundReport(report: unknown): report is Record<string, unknown> {
  if (!report || typeof report !== 'object') return false;
  const r = report as { dataset?: unknown; type?: unknown; blocks?: unknown };
  if (typeof r.dataset === 'string' && r.dataset.length > 0) return true;
  return r.type === 'joined'
    && Array.isArray(r.blocks)
    && r.blocks.some((b) => typeof (b as { dataset?: unknown } | null)?.dataset === 'string');
}

/**
 * The window around the drilled records: the dialog, or the side drawer. Its
 * size is this component's own state, so a press on the maximize button does
 * not render `children` again: the list keeps the sort, conditions and columns
 * the reader gave it, and reads nothing.
 */
const DrillFrame: React.FC<React.PropsWithChildren<{
  open: boolean;
  onClose: () => void;
  title: string;
  phone: boolean;
  dialog: boolean;
}>> = ({ open, onClose, title, phone, dialog, children }) => {
  const tt = useSafeTranslate();
  // For as long as it is open: every drill opens in its normal size, as
  // nothing else the reader does here is kept (objectstack#36256 item 8).
  const [maximized, setMaximized] = React.useState(false);
  if (!open && maximized) setMaximized(false);
  // The form dialog's own maximize switch (`ModalForm`): its button, icons and labels.
  const maximizeButton = phone ? null : (
    <RecordTopBarButton
      label={maximized ? tt('detail.restoreSize', 'Restore size') : tt('detail.maximize', 'Maximize')}
      onClick={() => setMaximized(!maximized)}
      data-testid="drill-maximize"
    >
      {maximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
    </RecordTopBarButton>
  );

  if (dialog) {
    // Non-modal: Radix draws no overlay for it, so nothing behind is dimmed
    // or blurred, and an outside click dismisses it like a popover.
    return (
      <Dialog open={open} modal={false} onOpenChange={(v) => !v && onClose()}>
        <DialogContent
          className={cn(
            'flex flex-col gap-0 overflow-hidden p-0',
            maximized ? 'h-[95dvh] w-[95vw] max-w-[95vw]' : 'h-[65vh] w-[70vw] max-w-[70vw]',
          )}
          data-testid="drill-down-dialog"
        >
          <DialogHeader className="flex-row items-center justify-between gap-4 space-y-0 border-b px-4 py-3 pe-12">
            <DialogTitle className="truncate text-base">{title}</DialogTitle>
            {maximizeButton}
          </DialogHeader>
          <div className="flex min-h-0 flex-1 flex-col [&>[data-testid=drill-down-body]]:flex-1">{children}</div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent
        side="right"
        className={cn('w-full flex flex-col', maximized ? 'sm:max-w-full' : 'sm:max-w-2xl md:max-w-3xl lg:max-w-4xl')}
      >
        <SheetHeader className="flex-row items-center justify-between gap-4 pe-8">
          <SheetTitle>{title}</SheetTitle>
          {maximizeButton}
        </SheetHeader>
        <div className="flex-1 overflow-hidden mt-2">{children}</div>
      </SheetContent>
    </Sheet>
  );
};

export const DrillDownDrawer: React.FC<DrillDownDrawerProps> = ({
  open,
  onClose,
  title,
  target = 'drawer',
  objectName,
  filter: givenFilter,
  dataSource,
  columns,
  defaultColumns,
  maxRows,
  className,
  report,
  notice: givenNotice,
}) => {
  // Dropped here, once for the list and for `target: 'navigate'` (objectstack#44995).
  const filter = React.useMemo(() => withoutRecordIdLeg(givenFilter), [givenFilter]);
  // A filter that is neither an object nor an array (a string, a number)
  // names no condition any read can carry: every list below would read it as
  // no filter and list every record (objectstack-ai/objectstack#36256). So no
  // list is drawn, and no read is sent.
  const notice: DrillDownNotice | undefined =
    givenNotice ?? (filter != null && typeof filter !== 'object' ? 'unavailable' : undefined);
  const phone = useIsMobile();
  const { openRecordList, canOpenRecordList, openRecord } = useDrillNavigation();
  const tt = useSafeTranslate();
  const isReportDrill = isDatasetBoundReport(report);

  // `target: 'navigate'` skips the in-place view and opens the object's full
  // list page directly — but only when a host navigation handler exists, this
  // is a raw-record drill (a report drill has no single list page), and the
  // host's list route can say `filter` exactly (`canOpenRecordList`; a wider
  // list than the clicked number is no destination). Otherwise it degrades
  // gracefully to the drawer below.
  const navigateOnly =
    target === 'navigate' &&
    !notice &&
    !!openRecordList &&
    !isReportDrill &&
    !!objectName &&
    (!canOpenRecordList || canOpenRecordList(objectName, filter));
  React.useEffect(() => {
    if (open && navigateOnly) {
      openRecordList!(objectName, filter);
      onClose();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, navigateOnly]);
  if (navigateOnly) return null;

  const body = (
    <div className={cn('overflow-auto', className)} data-testid="drill-down-body">
      {notice === 'resolving'
        ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground" role="status" data-testid="drill-down-resolving">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {tt('dashboard.loading', 'Loading…')}
          </div>
        )
        : notice
        ? (
          <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-xs text-muted-foreground" role="alert" data-testid="drill-down-notice" data-notice={notice}>
            <AlertTriangle className="h-6 w-6 opacity-60" aria-hidden="true" />
            <p>{tt(DRILL_NOTICE_COPY[notice].key, DRILL_NOTICE_COPY[notice].fallback)}</p>
          </div>
        )
        : isReportDrill
        ? (() => {
            // objectui#11506 — the drill's filter goes into `runtimeFilter`, the
            // key `ReportSchema` declares and the dataset renderer applies. It
            // used to be written as `filter`, which the spec refuses and the
            // renderer does not apply (objectui#5137), so the drilled report
            // rendered the whole dataset. Joined once with the report's own
            // `runtimeFilter`, as the `filter` write was joined: one rule. A
            // `filter` an unvalidated stored report still carries is neither
            // read nor removed: it reaches the renderer, which says in dev that
            // it was not applied.
            const ownFilter = report.runtimeFilter as Record<string, unknown> | undefined;
            const runtimeFilter = ownFilter
              ? (filter ? { $and: [ownFilter, filter] } : ownFilter)
              : filter;
            // The `report` node's declared wrapper (objectui#11440): the report,
            // with the drill's filter joined in, under `report`. `ReportRenderer`
            // unwraps it first and reads nothing else off the node, so the flat
            // copy of the report's keys and the top-level filter the retired
            // `spec-report` spelling also carried are not written.
            const reportSchema = {
              type: 'report',
              report: runtimeFilter ? { ...report, runtimeFilter } : report,
            };
            return <SchemaRenderer schema={reportSchema as any} />;
          })()
        : drillListAvailable()
        ? (
          <DrillRecordList
            // One mount per drill: what the reader changed goes with it (item 8).
            key={JSON.stringify([objectName, filter ?? null])}
            objectName={objectName}
            filter={filter}
            columns={columns}
            defaultColumns={defaultColumns}
            maxRows={maxRows}
            dataSource={dataSource}
            onNavigate={onClose}
            open={open}
          />
        )
        : (
          <ObjectDataTable
            schema={{
              type: 'object-data-table',
              objectName,
              filter,
              columns: columns?.map((c) => ({ accessorKey: c, header: c })),
              pagination: true,
              searchable: false,
              pageSize: maxRows,
              // A host with no record page: the row opens its record in a dialog.
              ...(openRecord ? {} : { drillDown: { enabled: true, mode: 'record', target: 'dialog' } }),
            }}
            dataSource={dataSource}
            failureMessage={tt(DRILL_NOTICE_COPY.failed.key, DRILL_NOTICE_COPY.failed.fallback)}
          />
        )}
    </div>
  );

  return (
    <DrillFrame open={open} onClose={onClose} title={title} phone={phone} dialog={target === 'dialog' && !phone}>
      {body}
    </DrillFrame>
  );
};
