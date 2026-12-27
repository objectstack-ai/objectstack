// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What to say when MySQL refuses an index because its KEY is too long
 * (`ER_TOO_LONG_KEY`), #43192.
 *
 * MySQL allows a fixed number of bytes for one key, over all of its columns
 * together: 3072 on InnoDB's default row format. So the refusal is about a SUM.
 * Every column of `(255, 259, 255)` characters declares its length, each one is
 * short enough alone, and the key is 3076 bytes. The message used to say that a
 * field declares no `maxLength`, which sent the reader to a declaration that was
 * already there. This one gives the sum, the limit and each column's share.
 */

/** One column of the refused key. */
export interface KeyColumnWidth {
  readonly name: string;
  /** The characters the column is declared with; `null` for a column that holds no text, or whose width was not read. */
  readonly chars: number | null;
  /** What the column is, for one with no `chars`: the server's type name, when it was read. */
  readonly type?: string;
}

/** The limit the server names in its own refusal ("max key length is 3072 bytes"), or `fallback`. */
export function mysqlKeyByteLimit(cause: unknown, fallback: number): number {
  const said = cause as { sqlMessage?: string; message?: string } | undefined;
  const named = /max key length is (\d+) bytes/i.exec(String(said?.sqlMessage ?? said?.message ?? ''))?.[1];
  return named === undefined ? fallback : Number(named);
}

/** The refusal in full: the sum against the limit, each column's share, and the two ways out. */
export function keyTooLongMessage(args: {
  readonly table: string;
  readonly index: string;
  readonly columns: readonly KeyColumnWidth[];
  readonly limitBytes: number;
  readonly bytesPerChar: number;
}): string {
  const { table, index, columns, limitBytes, bytesPerChar } = args;
  const textBytes = columns.reduce((sum, c) => sum + (c.chars ?? 0) * bytesPerChar, 0);
  const shares = columns
    .map((c) =>
      c.chars === null
        ? `"${c.name}" (${c.type ? `${c.type}, a few bytes more` : 'width not read'})`
        : `"${c.name}" ${c.chars} characters = ${c.chars * bytesPerChar} bytes`,
    )
    .join(', ');
  const sum = columns.every((c) => c.chars !== null)
    ? `its columns take ${textBytes} bytes`
    : `its text columns alone take ${textBytes} bytes`;
  return (
    `[sql-driver] cannot create index '${index}' on "${table}" — the key is too long: ${sum}, and MySQL allows ` +
    `${limitBytes} bytes for one key, over all of its columns together. Per column, at ${bytesPerChar} bytes a ` +
    `character: ${shares}. No length is missing here. Lower \`maxLength\` on the widest column(s), or key fewer ` +
    `columns. A column that already exists keeps its width until "os migrate apply --allow-destructive" narrows ` +
    `it ("os migrate plan" lists it). The table exists but this index does NOT, so any uniqueness it declared is ` +
    `currently unenforced.`
  );
}
