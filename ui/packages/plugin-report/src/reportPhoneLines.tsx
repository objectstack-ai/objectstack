// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A report's table on a phone (objectstack#44687).
 *
 * A table row keeps every cell on one line, so on a phone the measures, which
 * always come last, stood outside the screen. Below `REPORT_PHONE_WIDTH` the
 * same cells are drawn in one of two ways:
 *
 * - the flat and the grouped table as LINES ({@link ReportPhoneLines}), in the
 *   look of a list's phone card: the first dimension is the line's title, the
 *   others stand under it, and the measure stands beside them, or, when there
 *   is more than one, each under its own name below them. Nothing is cut and
 *   nothing scrolls sideways.
 * - the cross-tab as a table whose names stay in place
 *   ({@link ReportPhoneMatrix}): the first column holds the row's names and the
 *   header row its columns, both stay while the cells scroll, and the end edge
 *   is shaded while more columns remain.
 *
 * Both draw the texts of the table's own export snapshot, so the lines, the
 * table and the file cannot disagree. The table itself stays in the page,
 * hidden on the screen, and is what a phone prints ({@link ReportPhoneFrame}).
 */

import * as React from 'react';
import { cn, HorizontalOverflowBox } from '@object-ui/components';
import type { ReportExportCell, ReportTableSnapshot } from './ReportExport';

/** The console's phone breakpoint, below which lists draw cards too (objectstack#27058). */
export const REPORT_PHONE_WIDTH = 768;

const TAP_CLASS =
  'cursor-pointer touch-manipulation transition-colors hover:bg-accent/40 active:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/** A cell of the snapshot, with a total that could not be added up in its two parts. */
export interface ReportPhoneCell extends ReportExportCell {
  /** The mark that stands for the number, and why there is none. `text` holds both on one line, for the file. */
  notAdded?: { text: string; reason: string };
}

/** The table's export snapshot, as this module reads it. */
export interface ReportPhoneSnapshot extends Omit<ReportTableSnapshot, 'rows'> {
  rows: ReportPhoneCell[][];
}

/** A measure's text; under a total that could not be added up, the reason, as a phone has no hover. */
function CellText({ cell }: { cell: ReportPhoneCell | undefined }) {
  if (!cell?.notAdded) return <>{cell?.text}</>;
  return (
    <>
      {cell.notAdded.text}
      <span className="block min-w-28 text-xs font-normal whitespace-normal text-muted-foreground" data-testid="report-phone-not-added">
        {cell.notAdded.reason}
      </span>
    </>
  );
}

/** The phone's drawing on the screen, the table itself on paper. */
export function ReportPhoneFrame({ table, children }: { table: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="print:hidden">{children}</div>
      <div className="hidden print:block" data-testid="report-print-table">{table}</div>
    </>
  );
}

/** What one body row of the snapshot is; the grand total, last, is not listed. */
export type ReportPhoneLineKind =
  | { kind: 'header' | 'subtotal'; level: number }
  | { kind: 'detail' };

export interface ReportPhoneLinesProps {
  snapshot: ReportPhoneSnapshot;
  /** How many leading cells of a row are dimensions; the rest are measures. */
  dimensions: number;
  /** One entry per body row of the snapshot, the grand total excluded. */
  lines: readonly ReportPhoneLineKind[];
  /**
   * What a tap opens: the line's records (no `measure`), or one measure's.
   * `undefined` where the table offers no drill.
   */
  drillOf: (line: number, measure?: number) => (() => void) | undefined;
}

/** The start padding of a nested line, one step per level above it. */
const INDENT = ['ps-3', 'ps-6', 'ps-9', 'ps-12'] as const;
const indentOf = (level: number) => INDENT[Math.min(level, INDENT.length - 1)];

/**
 * Names on one line that wraps between them, separated as a list's phone card
 * separates its parts. A separator belongs to the name after it and stands in
 * that name's start padding. The row reaches that far past its own start and
 * clips there, so the separator of a name that begins a new line is not drawn,
 * and no line ends with one.
 */
function JoinedNames({ names }: { names: readonly string[] }) {
  return (
    <span className="block min-w-0 overflow-hidden">
      <span className="-ms-2.5 flex flex-wrap">
        {names.map((name, at) => (
          <span key={at} className="relative min-w-0 ps-2.5 wrap-anywhere" data-report-name="">
            {at > 0 && <span className="absolute start-0 w-2.5 text-center">{' · '}</span>}
            {name}
          </span>
        ))}
      </span>
    </span>
  );
}

/** A row's names: the first as its title, the others under it. */
function Names({ names }: { names: readonly string[] }) {
  const [title, ...others] = names;
  return (
    <span className="block min-w-0 flex-1 wrap-anywhere">
      <span className="block text-sm leading-5">{title}</span>
      {others.length > 0 && (
        <span className="block text-xs leading-xs-prose font-normal text-muted-foreground">
          <JoinedNames names={others} />
        </span>
      )}
    </span>
  );
}

/**
 * Beyond this many lines the browser lays out only those near the screen
 * (objectstack#46776): 10,000 lines of eight measures kept a phone busy for
 * seconds. The others stay in the page, so its own search finds them.
 */
const MANY_LINES = 100;

/**
 * A line off the screen, with the height it is taken to have until it is drawn.
 * It has to be close: lines that grow as they come near push the last one away
 * from who jumps to the end. Both are the paddings and line heights below, with
 * the measures two beside each other, as on a phone; a wider screen puts more
 * in a row, and its lines shrink instead.
 */
const offScreenOf = (rem: number): React.CSSProperties => ({ contentVisibility: 'auto', containIntrinsicSize: `auto ${rem}rem` });
const GROUP_REM = 2.25;
const heightOf = (names: number, measures: number, beside: boolean): number =>
  Math.max(2.75, 1 + (names > 0 ? 1.25 : 0) + (names > 1 ? 1 : 0) + (beside ? 0 : Math.ceil(measures / 2) * 3.125));

export function ReportPhoneLines({ snapshot, dimensions, lines, drillOf }: ReportPhoneLinesProps) {
  const dimensionLabels = snapshot.header.slice(0, dimensions);
  const measureLabels = snapshot.header.slice(dimensions);
  // One measure stands beside the row's names under its own column header, as
  // in the table; more than one each carry their name.
  const beside = measureLabels.length === 1 && dimensions > 0;
  // Only a grouped table has lines above its rows: they name the outer
  // dimensions once, so a row under them is left with the innermost.
  const grouped = lines.some((line) => line.kind !== 'detail');
  // The group each level is in, which its subtotal names: on a phone the
  // group's own line is often off the screen by then.
  const groupAt: string[] = [];
  const many = snapshot.rows.length > MANY_LINES;

  return (
    <div className="overflow-hidden rounded-md border" data-testid="report-phone-lines">
      {dimensions > 0 && (
        <div className="flex items-end justify-between gap-3 bg-muted/40 px-3 py-2 text-xs font-medium" data-testid="report-phone-head">
          <JoinedNames names={dimensionLabels} />
          {beside && <span className="max-w-[45%] shrink-0 text-end wrap-anywhere">{measureLabels[0]}</span>}
        </div>
      )}
      <ul role="list">
        {snapshot.rows.map((cells, at) => {
          const line = at < lines.length ? lines[at] : undefined;
          const texts = cells.map((cell) => cell.text);
          if (line?.kind === 'header') {
            groupAt[line.level] = texts[line.level];
            return (
              <li
                key={at}
                className={cn('border-t bg-muted/10 py-2 pe-3 text-sm font-semibold leading-5 wrap-anywhere', indentOf(line.level))}
                style={many ? offScreenOf(GROUP_REM) : undefined}
                data-testid="report-phone-group"
              >
                {texts[line.level]}
              </li>
            );
          }
          const kind = line?.kind ?? 'total';
          const level = line?.kind === 'subtotal' ? line.level : kind === 'detail' && grouped ? dimensions - 1 : 0;
          const names =
            line?.kind === 'subtotal'
              ? [texts[line.level], groupAt[line.level]]
              : kind === 'total'
                ? texts.slice(0, 1)
                : grouped
                  ? texts.slice(dimensions - 1, dimensions)
                  : texts.slice(0, dimensions);
          const openLine = line ? drillOf(at) : undefined;
          const body = (
            <>
              {dimensions > 0 && <Names names={names} />}
              {beside ? (
                <Measure
                  label={measureLabels[0]}
                  labelInHead
                  cell={cells[dimensions]}
                  total={kind !== 'detail'}
                  onOpen={line ? drillOf(at, 0) : undefined}
                  className="max-w-[55%] shrink-0 text-end"
                />
              ) : (
                <span className="grid w-full grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] items-end gap-x-4 gap-y-1.5">
                  {measureLabels.map((label, m) => (
                    <Measure
                      key={m}
                      label={label}
                      cell={cells[dimensions + m]}
                      total={kind !== 'detail'}
                      onOpen={line ? drillOf(at, m) : undefined}
                    />
                  ))}
                </span>
              )}
            </>
          );
          const lineClass = cn(
            'flex min-h-11 w-full gap-x-3 gap-y-1.5 py-2 pe-3 text-start',
            beside ? 'items-center' : 'flex-col items-stretch justify-center',
            indentOf(level),
            kind !== 'detail' && 'font-semibold',
          );
          return (
            <li
              key={at}
              className={cn('border-t', kind === 'subtotal' && 'bg-muted/20', kind === 'total' && 'bg-muted/30')}
              style={many ? offScreenOf(heightOf(names.length, measureLabels.length, beside)) : undefined}
              data-testid={`report-phone-${kind}`}
            >
              {openLine ? (
                <button type="button" onClick={openLine} className={cn(lineClass, TAP_CLASS)}>
                  {body}
                </button>
              ) : (
                <div className={lineClass}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * One measure of a line, under its name. The one measure of a line has its
 * name in the head above the lines, so there the line's own is for a screen
 * reader alone.
 */
function Measure({
  label,
  labelInHead = false,
  cell,
  total,
  onOpen,
  className,
}: {
  label: string;
  labelInHead?: boolean;
  cell: ReportPhoneCell | undefined;
  /** A subtotal's or the grand total's, drawn in its line's own weight. */
  total: boolean;
  onOpen?: () => void;
  className?: string;
}) {
  const body = (
    <>
      {labelInHead ? (
        <span className="sr-only">{label} </span>
      ) : (
        <span className="block text-xs font-normal text-muted-foreground wrap-anywhere">{label}</span>
      )}
      <span className={cn('block text-sm tabular-nums wrap-anywhere', !total && 'font-medium')}><CellText cell={cell} /></span>
    </>
  );
  // A negative margin around the padding: the target grows, the text stays put.
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      className={cn('relative -mx-1 rounded px-1 py-1 text-start', labelInHead && 'min-h-11', className, TAP_CLASS)}
      data-testid="report-phone-measure"
    >
      {body}
    </button>
  ) : (
    <span className={cn('relative block', className)} data-testid="report-phone-measure">
      {body}
    </span>
  );
}

export interface ReportPhoneMatrixProps {
  snapshot: ReportPhoneSnapshot;
  /** How many leading cells of a row are its down dimensions. */
  dimensions: number;
  /** The last body row holds the column totals. */
  totalRow: boolean;
  /** How many trailing cells of a row are its own totals. */
  totalColumns: number;
  /** What a tap on a cell opens; `undefined` where the cross-tab offers no drill. */
  drillOf: (row: number, cell: number) => (() => void) | undefined;
}

export function ReportPhoneMatrix({ snapshot, dimensions, totalRow, totalColumns, drillOf }: ReportPhoneMatrixProps) {
  const cellLabels = snapshot.header.slice(dimensions);
  const firstTotal = cellLabels.length - totalColumns;
  // Opaque, unlike the table's own tints: the cells pass under them.
  const nameClass = 'sticky start-0 z-10 min-w-32 max-w-40 border-e border-t px-3 py-2 text-start align-middle';
  return (
    <HorizontalOverflowBox
      outerClassName="overflow-hidden rounded-md border"
      className="max-h-[70vh] scroll-ps-40 overflow-y-auto"
      data-testid="report-phone-matrix"
    >
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th scope="col" className={cn(nameClass, 'top-0 z-20 border-t-0 bg-muted align-bottom text-xs font-medium wrap-anywhere')}>
              <JoinedNames names={snapshot.header.slice(0, dimensions)} />
            </th>
            {cellLabels.map((label, c) => (
              <th
                key={c}
                scope="col"
                className="sticky top-0 min-w-20 max-w-36 bg-muted px-3 py-2 text-end align-bottom text-xs font-medium"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snapshot.rows.map((cells, r) => {
            const total = totalRow && r === snapshot.rows.length - 1;
            const texts = cells.map((cell) => cell.text);
            return (
              <tr key={r} data-testid={total ? 'report-phone-matrix-total' : 'report-phone-matrix-row'}>
                <th scope="row" className={cn(nameClass, total ? 'bg-muted font-semibold' : 'bg-background font-medium')}>
                  <Names names={texts.slice(0, total ? 1 : dimensions)} />
                </th>
                {cells.slice(dimensions).map((cell, c) => {
                  const open = total ? undefined : drillOf(r, c);
                  return (
                    <td
                      key={c}
                      className={cn(
                        'border-t p-0 text-end tabular-nums whitespace-nowrap',
                        total && 'bg-muted',
                        (total || c >= firstTotal) && 'font-semibold',
                      )}
                    >
                      {open ? (
                        <button type="button" onClick={open} className={cn('min-h-11 w-full px-3 text-end', TAP_CLASS)}>
                          <CellText cell={cell} />
                        </button>
                      ) : (
                        <span className="block px-3 py-2"><CellText cell={cell} /></span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </HorizontalOverflowBox>
  );
}
