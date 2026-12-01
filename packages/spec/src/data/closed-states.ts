// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

// [ADR-0162 D1] The authoring half of `ObjectSchema.closedStates`: the
// declaration is judged against the object's own field map, at parse, so every
// door — `defineStack`, a raw `.parse()`, the metadata save and publish door —
// refuses a declaration that cannot be evaluated. Declared in its own module,
// outside the `data` barrel, so the function does not join the package's
// published exports (the `stage-field-kinds.ts` precedent).

/** One closing field's declaration as the author wrote it: field name → its closing values. */
type ClosedStatesInput = Record<string, unknown>;

/** The example every refusal ends on: the shape ADR-0162 D1 gives. */
const CLOSED_STATES_EXAMPLE =
  "e.g. `closedStates: { status: ['paid', 'void'], approval_status: ['approved'] }`";

/**
 * [ADR-0162 D1] `closedStates` names, for each field of THIS object, the list
 * of that field's values that close a record. A record is closed when any
 * listed field holds one of its listed values; the engine reads it off the
 * stored row, so a declaration it cannot evaluate would parse and close
 * nothing (ADR-0049: declared = enforced). Refused, one located issue each,
 * judged against the AUTHORED field map:
 *
 *  - at `['closedStates', <field>]`: a key that names no field of the object —
 *    also the shape a field REMOVED under a standing declaration leaves;
 *  - at `['closedStates', <field>]`: a field that is not a single-value
 *    `select` — another type, a `multiple: true` select (its row value is a
 *    list, so "holds one of the values" has no single reading), or a select
 *    RETYPED under a standing declaration;
 *  - at `['closedStates', <field>]`: a select that declares no inline
 *    `options` (a `picklist`-backed select's values are not declared on this
 *    object, so the listed values cannot be checked here — this is the one
 *    door every save passes, so it is refused rather than let through
 *    unjudged, as `stageField` is);
 *  - at `['closedStates', <field>]`: an empty list — it closes nothing;
 *  - at `['closedStates', <field>, <i>]`: a value that is not one of the
 *    field's option values — also the shape an option REMOVED under a standing
 *    declaration leaves — and a value the list repeats.
 *
 * Not judged here, on purpose: the key's own shape (a map of string lists),
 * which the schema refuses before this runs; a `state_machine` rule on the
 * field, in either direction (D1: the rule says which moves are legal, the key
 * says when the record stops accepting a caller's writes); a line object,
 * which declares nothing to be closed with its master and may declare its own.
 */
export function refuseDishonestClosedStates(
  ownName: unknown,
  closedStates: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  if (closedStates === null || typeof closedStates !== 'object' || Array.isArray(closedStates)) return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  const fieldMap = fields !== null && typeof fields === 'object' ? (fields as Record<string, unknown>) : {};
  const prescription =
    '`closedStates` maps a stored, single-value `select` field of this object to a non-empty list of '
    + `that field's own option values, each listed once (${CLOSED_STATES_EXAMPLE}).`;

  for (const [fieldName, values] of Object.entries(closedStates as ClosedStatesInput)) {
    if (!Array.isArray(values)) continue;
    const at = ['closedStates', fieldName];
    const head = `Object \`${objectName}\` declares \`closedStates.${fieldName}\``;
    if (!Object.prototype.hasOwnProperty.call(fieldMap, fieldName)) {
      ctx.addIssue({
        code: 'custom',
        path: at,
        message:
          `${head}, but the object declares no field \`${fieldName}\`. A field a closed-state declaration names `
          + 'cannot be removed or renamed while the declaration names it: remove the entry from `closedStates` '
          + `first, or name a field the object declares. ${prescription}`,
      });
      continue;
    }
    const def = fieldMap[fieldName] as
      | { type?: unknown; multiple?: unknown; options?: unknown; picklist?: unknown }
      | null
      | undefined;
    const type = def !== null && typeof def === 'object' ? def.type : undefined;
    if (type !== 'select' || def?.multiple === true) {
      const what = type === 'select' ? 'a `multiple: true` `select`' : `a \`${String(type)}\` field`;
      ctx.addIssue({
        code: 'custom',
        path: at,
        message:
          `${head}, but \`${fieldName}\` is ${what}, not a single-value \`select\`: a record is closed when the `
          + 'field holds one of the listed values, so the field must hold exactly one stored value. A field a '
          + 'closed-state declaration names cannot be retyped while the declaration names it. '
          + prescription,
      });
      continue;
    }
    if (!Array.isArray(def?.options)) {
      const source = typeof def?.picklist === 'string' ? `takes its options from \`picklist: '${def.picklist}'\`` : 'declares no inline `options`';
      ctx.addIssue({
        code: 'custom',
        path: at,
        message:
          `${head}, but \`${fieldName}\` ${source}, so whether each listed value is one of its options cannot `
          + `be checked here. Declare the field's options inline on \`${fieldName}\`. ${prescription}`,
      });
      continue;
    }
    if (values.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: at,
        message:
          `${head} with an empty list, which closes no record. List at least one value of \`${fieldName}\`, `
          + `or remove the entry. ${prescription}`,
      });
      continue;
    }
    const declared = new Set(
      (def.options as Array<{ value?: unknown } | null>)
        .map((o) => (o !== null && typeof o === 'object' ? o.value : undefined))
        .filter((v): v is string => typeof v === 'string'),
    );
    const seen = new Set<string>();
    values.forEach((value: unknown, index: number) => {
      if (typeof value !== 'string') return;
      const path = [...at, index];
      if (seen.has(value)) {
        ctx.addIssue({
          code: 'custom',
          path,
          message: `${head} lists the value '${value}' twice. List each closing value once.`,
        });
        return;
      }
      seen.add(value);
      if (declared.has(value)) return;
      ctx.addIssue({
        code: 'custom',
        path,
        message:
          `${head} lists '${value}', which is not an option of \`${fieldName}\` (its options: `
          + `${[...declared].map((v) => `'${v}'`).join(', ') || 'none'}). An option a closed-state declaration `
          + `lists cannot be removed while the declaration lists it. ${prescription}`,
      });
    });
  }
}
