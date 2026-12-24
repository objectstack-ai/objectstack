// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44556] A dotted name at a list-view position whose renderer reads a FLAT
 * key of the row.
 *
 * Only a grid draws a field of a related record (`account.industry`): it reads
 * the name through `related-column.ts` in `@object-ui/core`. Every other layout
 * indexes the row by the name as written (`item[field]`), so such a name shows
 * nothing, and nothing on the screen says why. Read in the renderers:
 *
 *  | position | read at | with a dotted name |
 *  |---|---|---|
 *  | `kanban.columns` | `ObjectKanban.tsx`, `item[f]` | the line is left off the card |
 *  | `kanban.titleField` | `ObjectKanban.tsx`, `item[explicitTitleField]` | the record's own name |
 *  | `gallery.visibleFields` | `ObjectGallery.tsx`, `item[field]` | the line is left off the card |
 *  | `gallery.titleField` | `getRecordDisplayName` | the record's own name |
 *  | `gallery.coverField` | `resolveCoverUrl`, `item[coverField]` | no cover |
 *  | `tree.fields` | `ObjectTree.tsx`, `node.record[f]` | an empty cell |
 *  | `tree.labelField` | `ObjectTree.tsx`, `node.record[labelField]` | a dash |
 *  | `calendar.titleField` | `getRecordDisplayName` | the record's own name |
 *  | `timeline.titleField` | `recordDisplayValueAt` | no title |
 *  | `map.titleField` | `getRecordDisplayName` | the record's own name |
 *  | `map.descriptionField` | `recordDisplayValueAt` | no description |
 *
 * A gantt is absent: its `titleField`, `tooltipFields` and `quickFilters` walk
 * a path (`resolvePath`). The date, colour, grouping and summing keys are absent
 * too: they place or colour a record rather than show a field of it.
 *
 * The view's own `columns` are judged only when no layout a reader can open is
 * a grid: neither its `type` (absent is a grid) nor any member of
 * `appearance.allowedVisualizations`. A board with no card list of its own and
 * a tree with no `fields` draw those columns; the other layouts draw none.
 *
 * Advisory: the view opens and draws everything else.
 */

type AnyRec = Record<string, unknown>;

/** One dotted name a layout reads flat, in the caller's finding vocabulary. */
export interface FlatNameAdvisory {
  /** The config block (`''` = the list view's own top level). */
  block: string;
  /** Path under the list view, e.g. `kanban.columns[2]`. */
  at: string;
  /** The dotted name as written. */
  written: string;
  message: string;
  hint: string;
}

interface FlatPosition {
  block: string;
  key: string;
  /** What a reader sees instead, after "only a grid draws a related record's field, ". */
  effect: string;
  /** The head itself can stand at this position: a whole lookup is drawn by its name. */
  takesHead: boolean;
}

const FLAT_POSITIONS: readonly FlatPosition[] = [
  { block: 'kanban', key: 'columns', effect: 'and the card shows nothing for it', takesHead: true },
  { block: 'kanban', key: 'titleField', effect: "and the card is titled by the record's own name instead", takesHead: false },
  { block: 'gallery', key: 'visibleFields', effect: 'and the card shows nothing for it', takesHead: true },
  { block: 'gallery', key: 'titleField', effect: "and the card is titled by the record's own name instead", takesHead: false },
  { block: 'gallery', key: 'coverField', effect: 'and the card shows no cover', takesHead: false },
  { block: 'tree', key: 'fields', effect: 'and the tree leaves its cells empty', takesHead: true },
  { block: 'tree', key: 'labelField', effect: 'and every row of the tree has an empty label', takesHead: true },
  { block: 'calendar', key: 'titleField', effect: "and the event is titled by the record's own name instead", takesHead: false },
  { block: 'timeline', key: 'titleField', effect: 'and the item shows no title', takesHead: false },
  { block: 'map', key: 'titleField', effect: "and the marker is titled by the record's own name instead", takesHead: false },
  { block: 'map', key: 'descriptionField', effect: 'and the marker shows no description', takesHead: false },
];

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Can a reader open this list view as a grid? An absent `type` is one. */
function offersGrid(listView: AnyRec): boolean {
  const { type, appearance } = listView;
  if (typeof type !== 'string' || type === 'grid') return true;
  const allowed = isRec(appearance) ? appearance.allowedVisualizations : undefined;
  return Array.isArray(allowed) && allowed.includes('grid');
}

/** Does the view's one layout draw the view's own `columns`? */
function drawsViewColumns(listView: AnyRec): boolean {
  const { type, kanban, tree } = listView;
  if (type === 'kanban') return !(isRec(kanban) && Array.isArray(kanban.columns) && kanban.columns.length > 0);
  if (type === 'tree') return !(isRec(tree) && Array.isArray(tree.fields));
  return false;
}

/**
 * Every dotted name on `listView` that its layout reads as a flat key.
 *
 * `readsFlat` is the caller's: `true` where the head resolves on the bound
 * object and the object declares no field under the whole dotted name. A name
 * already told at a card position is not told again at `columns`.
 */
export function flatNameAdvisories(
  listView: AnyRec,
  object: string,
  readsFlat: (written: string) => boolean,
): FlatNameAdvisory[] {
  const out: FlatNameAdvisory[] = [];
  const denormalise = `denormalise the value onto "${object}" and name that`;
  const judge = (raw: unknown, block: string, at: string, effect: string, wayOut: (head: string) => string): void => {
    if (typeof raw !== 'string' || !raw.includes('.') || !readsFlat(raw)) return;
    const subject = block === '' ? at : at.slice(block.length + 1);
    out.push({
      block,
      at,
      written: raw,
      message: `${subject} "${raw}" is a dotted path: only a grid draws a related record's field, ${effect}`,
      hint: wayOut(raw.split('.')[0]!),
    });
  };

  for (const { block, key, effect, takesHead } of FLAT_POSITIONS) {
    const host = listView[block];
    if (!isRec(host)) continue;
    const wayOut = (head: string): string =>
      takesHead
        ? `Name "${head}" itself, show the field in a grid view, or ${denormalise}`
        : `Name a field of "${object}" itself, or ${denormalise}`;
    const value = host[key];
    if (Array.isArray(value)) value.forEach((entry, i) => judge(entry, block, `${block}.${key}[${i}]`, effect, wayOut));
    else judge(value, block, `${block}.${key}`, effect, wayOut);
  }

  if (offersGrid(listView) || !Array.isArray(listView.columns)) return out;
  const told = new Set(out.map(({ written }) => written));
  const type = listView.type as string;
  const effect = `and this ${type} view shows nothing for it`;
  const offerGrid = 'offer a grid too in `appearance.allowedVisualizations`';
  const wayOut = drawsViewColumns(listView)
    ? (head: string): string => `Name "${head}" itself, ${offerGrid}, or ${denormalise}`
    : (): string => `Remove the column, which this view does not draw, or ${offerGrid}`;
  listView.columns.forEach((entry, i) => {
    const record = isRec(entry);
    const raw = record ? entry.field : entry;
    if (typeof raw === 'string' && told.has(raw)) return;
    judge(raw, '', `columns[${i}]${record ? '.field' : ''}`, effect, wayOut);
  });
  return out;
}
