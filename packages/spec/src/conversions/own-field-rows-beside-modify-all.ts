// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The permission-set field rows the protocol-19 field-axis split narrows
 * although `viewAllFields: true` is written beside the bit — one predicate,
 * read by `os migrate meta --from 18` over a source and by
 * `os migrate meta --stored` over a stored set.
 *
 * ## The shape
 *
 * Up to protocol 18 Modify All (`modifyAllRecords`) voted `readable: true` and
 * `editable: true` on every field of its object, OVER the set's own field rows:
 * a set holding Modify All on `contact` and its own `'contact.salary':
 * { readable: false }` row still read and edited `salary`. From 19 the bit
 * casts no field vote; the conversion `permission-view-all-fields-beside-record-bypass`
 * writes `viewAllFields: true` beside it, which votes read only, and an own row
 * of the same set beats it (specific beats general, ruling of record
 * 6912661484). So beside Modify All an own row is the set's whole say on its
 * field, and its holders get, through this set:
 *
 * - `readable: false`: no read and no edit (`hidden`);
 * - `readable` true, no `editable: true` (an omitted `editable` is `false`):
 *   the read only (`read-only`);
 * - `editable: true` beside a `when`: the edit on the rows the condition
 *   matches only (`edit-only-where-when-matches`);
 * - `editable: true` and no `when`: what protocol 18 gave — not listed.
 *
 * View All (`viewAllRecords`) alone is not this shape: up to 18 the set's own
 * row already beat its own View All (ADR-0066 D2 ⑧, note of 2026-11-15), and
 * View All never voted an edit, so its own rows give the same answer on both
 * sides of the split.
 *
 * ## Which entries
 *
 * Exactly the entries the conversion rewrites (it is run here, its emitted
 * paths kept, its returned stack discarded), narrowed to those holding Modify
 * All: an `objects` entry, the `'*'` entry included, with
 * `modifyAllRecords: true` and no `viewAllFields` key. An entry whose author
 * already wrote `viewAllFields` either way is left alone by the conversion and
 * by this list. A field row `OBJECT.FIELD` belongs to the set's own entry for
 * `OBJECT` when it has one and to its `'*'` entry otherwise: the lookup the
 * field merge takes (`holdsSuperuserBypass`, `viewAllFieldsReadVote`).
 *
 * The answer is per SET: another set the same holder carries can still grant
 * the field (union across sets is unchanged).
 *
 * It lives beside the conversion layer, on the package root, and not on the
 * `@objectstack/spec/migrations` entry: the stored-row reader in
 * `@objectstack/metadata-protocol` is runtime code, and that entry pins the
 * whole `os migrate meta` guidance registry into whatever imports it.
 */

import { permissionViewAllFieldsBesideRecordBypass } from './entries/19/permission-view-all-fields-beside-record-bypass.js';

/** What a holder of the set read and edited on the field through this set on protocol 18. */
export type OwnFieldRowProtocol18Outcome = 'read-and-edit';

/** What a holder of the set reads and edits on the field through this set on protocol 19. */
export type OwnFieldRowProtocol19Outcome = 'hidden' | 'read-only' | 'edit-only-where-when-matches';

/** One own field row beside Modify All whose answer protocol 19 narrows. */
export interface OwnFieldRowBesideModifyAll {
  /** The `objects` key whose Modify All covered the row: the object name, or `'*'`. */
  object: string;
  /** The row's key in the set's `fields`, as written: `OBJECT.FIELD`. */
  field: string;
  protocol18: OwnFieldRowProtocol18Outcome;
  protocol19: OwnFieldRowProtocol19Outcome;
  /** The one-line choice: change the row to keep the protocol-18 answer, or accept the narrowing. */
  choice: string;
}

const CHOICE: Record<OwnFieldRowProtocol19Outcome, string> = {
  hidden:
    'to keep the protocol-18 read and edit, change the row to `readable: true, editable: true` (deleting it '
    + 'restores the read through `viewAllFields`, and the edit only where no set names the field); '
    + 'otherwise accept the narrowing.',
  'read-only':
    'to keep the protocol-18 edit, add `editable: true` to the row; otherwise accept the narrowing.',
  'edit-only-where-when-matches':
    'to keep the protocol-18 edit on every row, remove the row\'s `when`; otherwise accept the narrowing.',
};

function isDict(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The narrowed outcome of one own row beside Modify All, or `undefined` when 19 answers as 18 did. */
function narrowedOutcome(row: Record<string, unknown>): OwnFieldRowProtocol19Outcome | undefined {
  if (row.readable === false) return 'hidden';
  if (row.editable !== true) return 'read-only';
  if (typeof row.when === 'string' && row.when.trim() !== '') return 'edit-only-where-when-matches';
  return undefined;
}

/**
 * The own field rows of ONE permission-set body that protocol 19 narrows beside
 * the set's Modify All — see the module header for the shape. In `fields`
 * order; empty when the body is not a set or nothing is narrowed.
 *
 * ⛔ Throws when the conversion names a path of a shape this reader does not
 * know: a list that silently came back empty would tell an upgrader that no
 * row of the set narrows.
 */
export function ownFieldRowsBesideModifyAll(set: unknown): OwnFieldRowBesideModifyAll[] {
  if (!isDict(set) || !isDict(set.objects) || !isDict(set.fields)) return [];
  const objects = set.objects;
  const pathToObject = new Map<string, string>(
    Object.keys(objects).map((name): [string, string] => [`permissions[0].objects.${name}.viewAllFields`, name]),
  );
  const rewritten = new Set<string>();
  permissionViewAllFieldsBesideRecordBypass.apply({ permissions: [set] }, (detail) => {
    const object = pathToObject.get(detail.path);
    if (object === undefined) {
      throw new Error(
        `the conversion '${permissionViewAllFieldsBesideRecordBypass.id}' reported a path of an unknown shape `
          + `('${detail.path}'), so the own field rows beside Modify All cannot be named.`,
      );
    }
    rewritten.add(object);
  });

  const out: OwnFieldRowBesideModifyAll[] = [];
  for (const [field, row] of Object.entries(set.fields)) {
    const dot = field.indexOf('.');
    if (dot <= 0 || !isDict(row)) continue;
    const objectName = field.slice(0, dot);
    const covering = objects[objectName] ? objectName : '*';
    const entry = objects[covering];
    if (!rewritten.has(covering) || !isDict(entry) || entry.modifyAllRecords !== true) continue;
    const protocol19 = narrowedOutcome(row);
    if (!protocol19) continue;
    out.push({ object: covering, field, protocol18: 'read-and-edit', protocol19, choice: CHOICE[protocol19] });
  }
  return out;
}
