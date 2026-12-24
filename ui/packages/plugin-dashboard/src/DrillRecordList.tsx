/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The records behind a drilled number, drawn by the standard list
 * (objectstack-ai/objectstack#36256 item 5): the `list-view` block the object
 * list page draws its table with, mounted through the registry, so the drill
 * has the list's row height, sorting, filter chips, added columns, record
 * count and column calculations, and no table of its own.
 *
 * What the reader does here is this mount's state alone (item 8): the sort,
 * the edited chips, the added columns and the column calculations live in the
 * list and in this component, are written nowhere (no view, no preference),
 * and are gone when the drill closes. The list is read-only: no inline edit,
 * no create, no bulk action, no view switch, no saved view.
 *
 * The record's name opens its full page through the host
 * (`DrillNavigationContext.openRecord`, item 6), with the drill's whole
 * result as the page's ↑ ↓ set and the count it matched (`drillRecordOrigin`,
 * objectstack-ai/objectstack#36554: the rows past the page drawn are read by
 * the list's own query); no record panel is stacked over the drill. A host with no record page (a page block's metric or pivot
 * mounts no navigation) opens the record in a dialog showing the fields the
 * list lists: the list reads only those (`$select`), so a field it did not
 * read is not drawn as empty.
 *
 * Inside a page the list draws in full as well: the page region's posture
 * (compact or capped) is cleared for the drill (`PageRegionPostureReset`).
 */

import React from 'react';
import { PageRegionPostureReset } from '@object-ui/components';
import { ComponentRegistry, columnIdentity, resolveFilterPlaceholders, resolveNameField } from '@object-ui/core';
import { SchemaRenderer, SchemaRendererContext, useDrillNavigation, useFilterScope } from '@object-ui/react';
import type { DrillRecordOrigin } from '@object-ui/react';
import { FILTER_DATE_LIKE_TYPES } from '@object-ui/types';
import { Loader2 } from 'lucide-react';
import { RecordDetailDrawer } from './RecordDetailDrawer';
import { drillColumnFields, drillListConditions } from './drillConditions';
import { defaultListColumns, uniformColumns, withDrilledFields, type DrillColumn } from './drillListColumns';
import { drillRecordOrigin } from './drillRecordSteps';

/** The registry key of the standard list (`@object-ui/plugin-list`). */
export const DRILL_LIST_COMPONENT = 'list-view';

/** Whether the standard list is registered in this renderer, loaded or lazily (the Console registers it lazily). */
export function drillListAvailable(): boolean {
  return ComponentRegistry.has(DRILL_LIST_COMPONENT) || ComponentRegistry.hasLazy(DRILL_LIST_COMPONENT);
}

export interface DrillRecordListProps {
  objectName: string;
  /** The drill's filter, as composed (placeholders still authored). */
  filter?: Record<string, unknown>;
  /** An authored column whitelist (`drillDown.columns`): shown as written. */
  columns?: string[];
  /**
   * The fields the drill stands for (grouped and measured). They join the
   * columns of the object's default list view; with no such view they follow
   * the record's name.
   */
  defaultColumns?: string[];
  /** Rows per page (`drillDown.maxRows`). */
  maxRows?: number;
  dataSource?: any;
  /** Called after the host opened a record's page. */
  onNavigate?: () => void;
  /**
   * Whether the drill's dialog is open (default: open). A record whose step
   * set is still being read when it closes is not opened.
   */
  open?: boolean;
}

type Summary = string | Record<string, unknown>;
/** What the drill reads of the object's definition. */
type DrillObjectDefinition = { fields?: Record<string, { type?: string; hidden?: boolean }> } | null | undefined;

/** The types the list's filter draws as dates (its own set). */
const DATE_TYPES: ReadonlySet<string> = new Set<string>(FILTER_DATE_LIKE_TYPES);

const rowId = (row: Record<string, unknown>): string | undefined => {
  const id = row?.id ?? row?._id;
  return id == null || id === '' ? undefined : String(id);
};

export const DrillRecordList: React.FC<DrillRecordListProps> = ({
  objectName,
  filter,
  columns,
  defaultColumns,
  maxRows,
  dataSource: ownDataSource,
  onNavigate,
  open: dialogOpen = true,
}) => {
  const context = React.useContext(SchemaRendererContext);
  const dataSource = ownDataSource ?? context?.dataSource;
  const { openRecord } = useDrillNavigation();
  const scope = useFilterScope();
  // One resolution per mount: a chip shows the value the query compares.
  const resolved = React.useMemo(
    () => resolveFilterPlaceholders(filter, scope) as unknown,
    // The drill's filter is fixed for the life of this mount (the dialog keys it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // The object's definition: its name field leads the columns when no default
  // view gives any, as on the list page, and its date fields word their bounds
  // as the list does.
  const [definition, setDefinition] = React.useState<unknown>(
    typeof dataSource?.getObjectSchema !== 'function' ? null : undefined,
  );
  React.useEffect(() => {
    if (definition !== undefined) return;
    let live = true;
    Promise.resolve(dataSource.getObjectSchema(objectName))
      .then((def: unknown) => { if (live) setDefinition(def ?? null); })
      .catch(() => { if (live) setDefinition(null); });
    return () => { live = false; };
  }, [dataSource, objectName, definition]);
  // The object's default list view gives the columns nobody named
  // (objectstack#44995). No answer, or none to ask: the name and the drilled
  // fields, as without a view.
  const named = !!columns?.length;
  const [viewColumns, setViewColumns] = React.useState<DrillColumn[] | undefined>(
    named || typeof dataSource?.listViews !== 'function' ? [] : undefined,
  );
  React.useEffect(() => {
    if (viewColumns !== undefined) return;
    let current = true;
    Promise.resolve(dataSource.listViews(objectName))
      .then((views: unknown) => { if (current) setViewColumns(defaultListColumns(views)); })
      .catch(() => { if (current) setViewColumns([]); });
    return () => { current = false; };
  }, [dataSource, objectName, viewColumns]);
  const nameField = definition === undefined ? undefined : columns?.length ? null : resolveNameField(definition) ?? null;
  // Fixed for the life of this mount, as the filter is.
  const [countedFields] = React.useState<ReadonlySet<string>>(() => new Set(defaultColumns));
  const conditions = React.useMemo(() => {
    const fields = (definition as DrillObjectDefinition)?.fields ?? {};
    const dateFields = new Set(Object.keys(fields).filter((f) => DATE_TYPES.has(fields[f]?.type ?? '')));
    return drillListConditions(resolved, { dateFields, countedFields });
  }, [definition, resolved, countedFields]);

  const [added, setAdded] = React.useState<string[]>([]);
  const [summaries, setSummaries] = React.useState<Record<string, Summary>>({});
  const shown = React.useRef<{
    ids: string[];
    total?: number;
    findParams?: Readonly<Record<string, unknown>> | null;
  }>({ ids: [] });
  // The record a click asks for while its step set is read: the last click
  // wins, and none opens once the drill is closed or gone (objectstack#36554).
  const lastOpen = React.useRef(0);
  const live = React.useRef(dialogOpen);
  React.useLayoutEffect(() => {
    live.current = dialogOpen;
    return () => { live.current = false; };
  }, [dialogOpen]);
  const [opened, setOpened] = React.useState<Record<string, unknown> | null>(null);

  const baseColumns = React.useMemo((): DrillColumn[] => {
    if (columns?.length) return columns;
    const drilled = drillColumnFields(defaultColumns ?? [], definition as DrillObjectDefinition);
    if (viewColumns?.length) return withDrilledFields(viewColumns, drilled);
    const lead = nameField ? [nameField] : [];
    return Array.from(new Set([...lead, ...drilled]));
  }, [columns, defaultColumns, nameField, definition, viewColumns]);

  if (nameField === undefined || viewColumns === undefined) {
    return (
      <div className="flex items-center justify-center py-8 text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      </div>
    );
  }

  const baseFields = baseColumns.map(columnIdentity);
  const listed = [...baseColumns, ...added.filter((f) => !baseFields.includes(f))];
  const listColumns = uniformColumns(listed.map((column) => {
    const summary = summaries[columnIdentity(column) ?? ''];
    return summary ? { ...(typeof column === 'string' ? { field: column } : column), summary } : column;
  }));
  // The object's own fields among them: a related record's (`account.city`) is no value of this record.
  const listedFields = listed.map(columnIdentity).filter((field): field is string => !!field && !field.includes('.'));
  const schema = {
    type: DRILL_LIST_COMPONENT,
    // The page node's binding (`PageComponentSchema.dataSource`): the block
    // lands its `object` on the list's `objectName`. The default kind is the grid.
    dataSource: { object: objectName },
    ...(conditions.rest ? { filter: conditions.rest } : {}),
    // An empty list lets the list pick its own columns (no name field known).
    ...(listColumns.length > 0 ? { columns: listColumns } : {}),
    ...(maxRows ? { pagination: { pageSize: maxRows } } : {}),
    userActions: { editInline: false, addRecordForm: false, rowColor: false, group: false },
  };

  return (
    // The drill is not a part of the page region that holds the block it was
    // opened from: its list draws in full there too (chips, pager, no
    // 「View all」 link to an unfiltered list), not in the region's posture.
    <PageRegionPostureReset>
    <SchemaRenderer
      schema={schema as any}
      dataSource={dataSource}
      initialFilters={conditions.chips}
      hostDrawnConditionFields={conditions.quietFields}
      showViewSwitcher={false}
      addedFields={added}
      onAddedFieldsChange={setAdded}
      onColumnSummaryPick={(field: string, summary: Summary | null) => {
        setSummaries((prev) => {
          const next = { ...prev };
          if (summary) next[field] = summary;
          else delete next[field];
          return next;
        });
      }}
      onRowsChange={(rows: ReadonlyArray<Record<string, unknown>>) => {
        shown.current = { ...shown.current, ids: rows.map(rowId).filter((id): id is string => !!id) };
      }}
      onTotalChange={(total: number) => { shown.current = { ...shown.current, total }; }}
      onTotalDeclined={() => { shown.current = { ...shown.current, total: undefined }; }}
      onFindParamsChange={(findParams: Readonly<Record<string, unknown>> | null) => {
        shown.current = { ...shown.current, findParams };
      }}
      rowOpensRecord
      onRowClick={(record: Record<string, unknown>) => {
        if (!openRecord) return setOpened(record);
        const id = rowId(record);
        if (!id) return;
        const click = ++lastOpen.current;
        const open = (origin: DrillRecordOrigin) => {
          if (click !== lastOpen.current || !live.current) return;
          openRecord(objectName, id, origin);
          onNavigate?.();
        };
        const { ids, total, findParams } = shown.current;
        const origin = drillRecordOrigin({ dataSource, objectName, recordId: id, drawn: ids, total, findParams });
        if (origin instanceof Promise) void origin.then(open);
        else open(origin);
      }}
    />
    {!openRecord && (
      <RecordDetailDrawer
        record={opened}
        objectName={objectName}
        objectSchema={definition ?? undefined}
        // The fields the list read; with none listed, the list picks its own
        // and reads the whole record.
        fields={listedFields.length > 0 ? listedFields : undefined}
        // Values stay masked while the field types are unknown (objectui#10657).
        objectTypesPending={typeof dataSource?.getObjectSchema === 'function' && !(definition as { fields?: unknown } | null | undefined)?.fields}
        target="dialog"
        onClose={() => setOpened(null)}
      />
    )}
    </PageRegionPostureReset>
  );
};
