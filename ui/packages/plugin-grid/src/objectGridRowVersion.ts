/**
 * The optimistic-concurrency helpers of `ObjectGrid` (`./ObjectGrid.tsx`): the
 * row's version token, the version a row save sends, and the conflict outcome
 * type, moved out of that file verbatim (objectstack#25994, slice 1).
 */

/**
 * The row key that carries a record's optimistic-concurrency token
 * (objectui#12292): `updated_at`, the key the record surfaces send as
 * `If-Match`.
 */
export const OCC_TOKEN_FIELD = 'updated_at';

/**
 * The concurrency token a row carries, read exactly as the record surfaces read
 * it (`occVersionOf` in `plugin-form`, the save in `plugin-detail`'s
 * `InlineEditSaveBar`): a non-empty string `updated_at`. Anything else (a
 * backend without timestamps, a row read without the column) answers
 * `undefined`, and the write goes out unguarded, as it did before.
 */
export function rowVersionOf(row: unknown): string | undefined {
  const v = (row as Record<string, unknown> | null | undefined)?.[OCC_TOKEN_FIELD];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** What this grid remembers about its landed writes to one record. */
export interface WrittenRowVersion {
  /**
   * The tokens those writes superseded, one after another with no other write
   * between them: an edit begun on any of these rows missed nobody's change.
   */
  superseded: ReadonlySet<string>;
  /** The token of the record the server answered the last of them with. */
  version: string;
}

/**
 * The `ifMatch` a row save sends: the rule `plugin-form`'s `versionToSend`
 * applies to a form that stays open (objectui#10565), applied to a row.
 *
 * A saved row keeps the token it was READ with until the grid re-reads it, and
 * that token stopped being current the moment this grid's own write landed. So
 * while the row still carries a token those writes superseded, the version the
 * last of them answered with is sent. A row carrying any other token is a newer
 * read, and its token wins. A row with no token stays unguarded.
 */
export function rowVersionToSend(
  written: WrittenRowVersion | undefined,
  readVersion: string | undefined,
): string | undefined {
  if (!readVersion) return undefined;
  return written?.superseded.has(readVersion) ? written.version : readVersion;
}

/**
 * What to remember once a write sent with `sentVersion`, for a row read at
 * `readVersion`, was answered with `version`. The earlier writes stay part of
 * the run when this one went out on the version the last of them answered.
 */
export function writtenAfter(
  before: WrittenRowVersion | undefined,
  readVersion: string,
  sentVersion: string | undefined,
  version: string,
): WrittenRowVersion {
  const run = before && before.version === sentVersion ? before.superseded : [];
  return { superseded: new Set([...run, readVersion, ...(sentVersion ? [sentVersion] : [])]), version };
}

/** The three ways out of `ConcurrentUpdateDialog`, by its own button names. */
export type RowConflictChoice = 'reload' | 'overwrite' | 'cancel';

