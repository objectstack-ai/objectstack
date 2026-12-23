/**
 * objectstack#42428 — the row a list showed for the record it opens, handed to
 * the record page through the navigation's history state, so the page draws
 * the record's title and the fields that row carries at once, provisional
 * until the record's own read answers (`RecordContextValue.provisionalData`).
 *
 * The list holds the rows it shows (`ListView`'s `onRowsChange`); the record
 * page reads the row back only for the very record it shows, of the very
 * object, and only while that record's own read is out. The row is a plain
 * copy (`JSON` round trip): history state is structured-cloned, and a value
 * that cannot be cloned must never stop the navigation. A row that cannot be
 * copied, or a list that never showed the record, hands nothing over, and the
 * page waits for its read as before.
 */

/** The history-state key the opened row travels under. */
export const RECORD_LIST_ROW_STATE = 'recordListRow';

/** What travels under {@link RECORD_LIST_ROW_STATE}. */
export interface RecordListRowState {
  object: string;
  id: string;
  row: Record<string, unknown>;
}

const idOf = (row: Record<string, unknown>): string | null => {
  const id = row?.id ?? row?._id;
  return id == null || id === '' ? null : String(id);
};

/** The rows a list reported, by record id: what {@link recordListRowStateOf} reads. */
export function listRowsById(rows: ReadonlyArray<Record<string, unknown>>): Map<string, Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = idOf(row);
    if (id !== null) byId.set(id, row);
  }
  return byId;
}

/**
 * The state entry for opening `recordId` of `objectName` from a list whose
 * rows are `rows`, or `undefined` when the list does not hold that row or the
 * row cannot be copied, or the row carries nothing but the id.
 */
export function recordListRowStateOf(
  rows: ReadonlyMap<string, Record<string, unknown>>,
  objectName: string,
  recordId: string,
): RecordListRowState | undefined {
  const row = rows.get(recordId);
  // A row that holds nothing but the record's id draws nothing the page
  // would not: no entry.
  if (!row || !Object.keys(row).some((key) => key !== 'id' && key !== '_id')) return undefined;
  let copy: unknown;
  try {
    copy = JSON.parse(JSON.stringify(row));
  } catch {
    return undefined;
  }
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return undefined;
  return { object: objectName, id: recordId, row: copy as Record<string, unknown> };
}

/**
 * The row a page's history state carries for `recordId` of `objectName`, or
 * `undefined`: a state with none, or one carried for another record or object.
 */
export function recordListRowOf(
  state: unknown,
  objectName: string | undefined,
  recordId: string | undefined,
): Record<string, unknown> | undefined {
  if (!objectName || !recordId || !state || typeof state !== 'object') return undefined;
  const entry = (state as Record<string, unknown>)[RECORD_LIST_ROW_STATE] as Partial<RecordListRowState> | undefined;
  if (!entry || typeof entry !== 'object') return undefined;
  if (entry.object !== objectName || entry.id !== recordId) return undefined;
  const row = entry.row;
  return row && typeof row === 'object' && !Array.isArray(row) ? row : undefined;
}
