// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47314] The ids an import gives its new rows before the write, which a retry
 * after a lost answer asks for (`import-runner.ts`, #3173).
 *
 * They are the ids a create would give: the driver knows what the key column
 * of an external table holds. A text of 16 to 35 characters holds no UUID, and
 * a UUID column holds nothing else. Where the driver names no form, as for a
 * table the platform made, the id is a UUID.
 */

import { randomUUID } from 'node:crypto';
import type { ImportProtocolLike } from './import-runner.js';

type MakeKeysRequest = Parameters<NonNullable<ImportProtocolLike['makeKeys']>>[0];

/**
 * `count` new ids. A question that fails is answered with UUIDs: the database
 * refuses one its key column cannot hold, and nothing is stored under another.
 */
export async function newRowIds(p: Pick<ImportProtocolLike, 'makeKeys'>, request: MakeKeysRequest): Promise<string[]> {
  let made: string[] | undefined;
  if (request.count > 0) {
    try {
      made = await p.makeKeys?.(request);
    } catch {
      made = undefined;
    }
  }
  return Array.from({ length: request.count }, (_, i) => made?.[i] ?? randomUUID());
}
