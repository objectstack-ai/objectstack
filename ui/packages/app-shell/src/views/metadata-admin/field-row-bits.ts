// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two bits of a stored field-permission row, read the way the runtime's
 * field merge reads them — the one reader every console surface that draws a
 * field row asks: Studio's Access matrix (`fieldRuleCell` in
 * `permission-slice.ts`), Setup's permission-set editor (`fieldRowsOf` in
 * `setup/permission-sets/permissionSetsModel.ts`) and the read-only
 * `PermissionPreview`.
 *
 * A permission set saved through the metadata door is stored as its author
 * wrote it and reaches the field merge unparsed, so a row may omit a bit. The
 * runtime (`fieldRowBits` behind `fieldPermissionVote` in `@objectstack/core`,
 * ruling of record 7838024012) reads such a row in two arms, and this mirrors
 * both exactly:
 *
 *  - a row the spec's `FieldPermissionSchema` ACCEPTS takes the schema's own
 *    default for a bit it omits (`readable: true`, `editable: false`) — the
 *    defaults are the schema's parse, never restated here;
 *  - a row the schema REFUSES (a key it does not declare such as `hidden`, a
 *    bit that is not a boolean, a value that is not an object) is read
 *    spelled-only: a bit counts only when it is spelled `true`.
 *
 * A row that spells both bits is read as spelled, without a parse, as the
 * runtime reads it. Bare `!== false` and bare `=== true` are each one arm
 * only: the first draws a refused row as readable, the second draws
 * `{ editable: false }` as hidden. The runtime half is pinned in core's
 * `effective-object-permissions.test.ts`; change the two together.
 *
 * The `@objectstack/spec/security` value entry is already in both graphs that
 * import this module (`PermissionAdvancedFacets` parses RLS policies with it,
 * `permissionSetsModel` asks it `anchorForbiddenBitOf`), so the schema is
 * imported rather than restated.
 */

import { FieldPermissionSchema } from '@objectstack/spec/security';

export interface FieldRowBits {
  readable: boolean;
  editable: boolean;
}

export function readFieldRow(row: unknown): FieldRowBits {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { readable: false, editable: false };
  const bits = row as { readable?: unknown; editable?: unknown };
  if (bits.readable === undefined || bits.editable === undefined) {
    const parsed = FieldPermissionSchema.safeParse(row);
    if (parsed.success) return { readable: parsed.data.readable === true, editable: parsed.data.editable === true };
  }
  return { readable: bits.readable === true, editable: bits.editable === true };
}
