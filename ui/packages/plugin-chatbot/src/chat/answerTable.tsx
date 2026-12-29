/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40182 — a live result table in an assistant answer.
 *
 * The answer carries the QUERY (`ChatTable`: object, filter, sort, columns,
 * the total and time it was asked), never its rows. This draws it with the
 * platform's own grid (`ObjectGrid`), which reads the rows a page at a time
 * through the host's data source — the person viewing the chat, through the
 * normal data API — every time the table is drawn. So:
 *
 *   - access is checked when the table is READ, not when the answer was
 *     written: a viewer who may not read the object gets the platform's
 *     refusal in the table and no rows;
 *   - a reloaded conversation reads afresh, since nothing but the query is
 *     stored with it;
 *   - the header says WHEN the rows were read, because the answer's prose is
 *     from ask time and the table is not, and carries the filtered list link
 *     the chat already opens (`ListLinkContext`, `/list/OBJECT?uf__filter=…`);
 *   - that link counts the records only when the list it opens shows them all:
 *     the table names the view to open (`ChatTable.view`), and the count is the
 *     one this viewer's own read answered, never the one from ask time
 *     (objectstack#43426).
 */
import * as React from 'react';
import { ClockIcon, ExternalLinkIcon } from 'lucide-react';
import { ObjectGrid } from '@object-ui/plugin-grid';
import { noDataSourceMessage, useResolvedDataSource } from '@object-ui/react';
import { useObjectTranslation } from '@object-ui/i18n';
import type { DataSource, ObjectGridSchema, QueryParams } from '@object-ui/types';
import { ListLinkContext } from '../recordLink';
import type { ChatTable } from './types';

/** The rows a live table shows per page. */
export const CHAT_TABLE_PAGE_SIZE = 10;

/**
 * objectstack#41200 — below this width of the table's OWN box the answer draws
 * the grid's card rows, the layout the grid gives a window under the app's
 * 768 px phone breakpoint. The chat docks as a narrow panel beside a wide
 * window, so the window's width says nothing about the room the table has.
 */
export const CHAT_TABLE_CARD_BELOW_PX = 768;

/**
 * Whether a box of this width draws the card rows. A width of 0 is a box not
 * laid out (or not measured), which keeps the grid's own window rule.
 */
export function tableDrawsCards(width: number): boolean {
  return width > 0 && width < CHAT_TABLE_CARD_BELOW_PX;
}

/**
 * The width of the element `ref` holds, read before the first paint and on
 * every resize of that element (not of the window).
 */
function useBoxWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * What the last read of a table's own object answered. `query` says which rows
 * were asked for: equal for a re-read of one page, different for another page.
 */
export type ChatTableRead =
  | { ok: true; at: Date; query: string; total?: number }
  | { ok: false; at: Date; message: string };

/** Which rows a read asks for: its filter, order and page, not the fields it asks of each. */
function rowsAsked(params: QueryParams | undefined): string {
  return JSON.stringify([params?.$filter, params?.$orderby, params?.$search, params?.$top, params?.$skip]);
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * The viewer's data source, with every read of `object` reported. Every call
 * goes to the viewer's own adapter unchanged: this observes the reads the grid
 * makes, it never answers one itself.
 *
 * The grid reads the object's definition before its rows and stops at one it
 * cannot have, which is what the server gives a viewer without access. So that
 * failure is reported as a refused read. A definition that loads is no read of
 * the records and reports nothing.
 *
 * As the grid, which draws only its latest load, a read passed by a later one
 * is not reported.
 */
export function reportingDataSource(
  source: DataSource,
  object: string,
  report: (read: ChatTableRead) => void,
): DataSource {
  let latest = 0;
  return new Proxy(source, {
    get(target, prop) {
      if (prop === 'find') {
        return async (resource: string, params?: QueryParams) => {
          const turn = resource === object ? ++latest : 0;
          try {
            const result = await target.find(resource, params);
            if (resource === object && turn === latest) {
              report({ ok: true, at: new Date(), query: rowsAsked(params), ...(typeof result?.total === 'number' ? { total: result.total } : {}) });
            }
            return result;
          } catch (err) {
            if (resource === object && turn === latest) {
              report({ ok: false, at: new Date(), message: messageOf(err) });
            }
            throw err;
          }
        };
      }
      if (prop === 'getObjectSchema' && typeof target.getObjectSchema === 'function') {
        return async (...args: Parameters<DataSource['getObjectSchema']>) => {
          try {
            return await target.getObjectSchema(...args);
          } catch (err) {
            if (args[0] === object) {
              latest += 1;
              report({ ok: false, at: new Date(), message: messageOf(err) });
            }
            throw err;
          }
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * The table's filter as the grid's view filter list: an AND envelope is its
 * conditions, an OR envelope one any-of group of them.
 */
export function tableGridFilter(filter: ChatTable['filter']): ObjectGridSchema['filter'] {
  if (!filter) return undefined;
  const rules = filter.conditions as NonNullable<ObjectGridSchema['filter']>;
  return (filter.logic === 'or' ? [{ or: rules }] : rules) as ObjectGridSchema['filter'];
}

/** The grid node a live table draws, read-only. */
export function tableGridSchema(table: ChatTable): ObjectGridSchema {
  const filter = tableGridFilter(table.filter);
  return {
    type: 'object-grid',
    objectName: table.object,
    columns: [...table.columns],
    ...(filter ? { filter } : {}),
    ...(table.sort ? { sort: table.sort.map((s) => ({ ...s })) } : {}),
    pagination: { pageSize: CHAT_TABLE_PAGE_SIZE },
    showSearch: false,
    editable: false,
  };
}

/**
 * One cache of the reporting adapter per viewer adapter, held in a ref so the
 * grid's data source changes only when the viewer's does (ui/AGENTS.md #10:
 * never a `useMemo` identity).
 */
function useReportingDataSource(
  source: DataSource | undefined,
  object: string,
  report: (read: ChatTableRead) => void,
): DataSource | undefined {
  const reportRef = React.useRef(report);
  reportRef.current = report;
  const cache = React.useRef<{ source: DataSource; object: string; wrapped: DataSource } | null>(null);
  if (!source) return undefined;
  if (!cache.current || cache.current.source !== source || cache.current.object !== object) {
    cache.current = {
      source,
      object,
      wrapped: reportingDataSource(source, object, (read) => reportRef.current(read)),
    };
  }
  return cache.current.wrapped;
}

/**
 * The grid node, rebuilt only when the table's CONTENT changes: a rebuilt
 * message hands an equal table in a new object, and the grid must not read
 * that as a new query.
 */
function useTableGridSchema(table: ChatTable): ObjectGridSchema {
  const key = JSON.stringify(table);
  const cache = React.useRef<{ key: string; schema: ObjectGridSchema } | null>(null);
  if (!cache.current || cache.current.key !== key) {
    cache.current = { key, schema: tableGridSchema(table) };
  }
  return cache.current.schema;
}

/** One live table: the read-time header and the grid. */
export function AnswerTable({ table }: { table: ChatTable }) {
  const { t, language } = useObjectTranslation();
  const viewerSource = useResolvedDataSource<DataSource>();
  const openList = React.useContext(ListLinkContext);
  const [read, setRead] = React.useState<ChatTableRead | null>(null);
  const rowsRef = React.useRef<HTMLDivElement>(null);
  const drawnQuery = React.useRef<string | null>(null);
  const onRead = (next: ChatTableRead) => {
    setRead(next);
    if (!next.ok) return;
    // Another page starts at its first row. A re-read of the same rows leaves
    // the reader where they are.
    if (drawnQuery.current !== null && drawnQuery.current !== next.query && rowsRef.current) {
      rowsRef.current.scrollTop = 0;
    }
    drawnQuery.current = next.query;
  };
  const dataSource = useReportingDataSource(viewerSource, table.object, onRead);
  const schema = useTableGridSchema(table);

  const boxRef = React.useRef<HTMLDivElement>(null);
  const cards = tableDrawsCards(useBoxWidth(boxRef));

  // Counted only for a list that shows them all: one opened on the view the
  // table names, and as many as this viewer's own read found. `table.total` is
  // from ask time and may be another person's.
  const count = table.view && read?.ok ? read.total : undefined;
  const state = !dataSource ? 'no-source' : !read ? 'loading' : read.ok ? 'read' : 'refused';

  return (
    <div
      ref={boxRef}
      className="w-full overflow-hidden rounded-lg border bg-background"
      data-answer-table=""
      data-testid="chat-table"
      data-object={table.object}
      data-state={state}
      data-layout={cards ? 'cards' : 'table'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
        {read ? (
          <span className="inline-flex items-center gap-1" data-testid="chat-table-read-time">
            <ClockIcon aria-hidden className="size-3.5" />
            <time
              dateTime={read.at.toISOString()}
              title={read.at.toLocaleString(language)}
              aria-label={t('chatbot.tableReadAt', { time: read.at.toLocaleString(language) })}
            >
              {read.at.toLocaleTimeString(language)}
            </time>
          </span>
        ) : (
          <span data-testid="chat-table-loading">{t('list.loading')}</span>
        )}
        {/* A refused read has no count to offer and no list the viewer may open. */}
        {openList && state !== 'refused' ? (
          <button
            type="button"
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            data-testid="chat-table-open-list"
            onClick={() =>
              openList({
                objectName: table.object,
                ...(table.view ? { view: table.view } : {}),
                ...(table.filter ? { filter: table.filter } : {}),
              })
            }
          >
            {count === undefined ? t('list.viewAll') : t('list.viewAllCount', { count })}
            <ExternalLinkIcon aria-hidden className="size-3.5" />
          </button>
        ) : null}
      </div>
      {dataSource ? (
        <div ref={rowsRef} className="max-h-[480px] overflow-auto" data-testid="chat-table-rows">
          {/* objectstack#41200 — the layout follows the table's own box, and a
              card keeps every column the answer asked for: the columns are
              the card's fields, none cut. */}
          <ObjectGrid
            schema={schema}
            dataSource={dataSource}
            {...(cards ? { cardFace: true } : {})}
            cardFields={table.columns}
            cardShowsEveryField
          />
        </div>
      ) : (
        <p role="alert" className="px-3 py-2 text-sm text-destructive" data-testid="chat-table-no-source">
          {noDataSourceMessage('data-table', table.object)}
        </p>
      )}
    </div>
  );
}

/** The live tables an assistant answer carries, after its text. */
export function AnswerTables({ tables }: { tables: readonly ChatTable[] }) {
  return (
    <div className="mt-2 flex flex-col gap-3" data-testid="chat-tables">
      {tables.map((table, i) => (
        <AnswerTable key={i} table={table} />
      ))}
    </div>
  );
}
