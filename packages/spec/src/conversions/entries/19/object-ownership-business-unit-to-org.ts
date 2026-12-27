// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapCollection } from '../../walk.js';
import { isPrivateObjectWithoutReadableOwner } from '../../../data/private-object-owner.js';

/**
 * An object's `ownership: 'business_unit'` becomes `'org'` (ADR-0117 D1). The
 * value said that a unit owns the records. The platform never read which unit,
 * and since it adds no unit column either, the value does what `'org'` does: no
 * `owner_id`, no owner.
 *
 * ## One object at a time, by the rule's own predicate
 *
 * The two values differ in one answer: a private object with
 * `'business_unit'` is refused at save and publish and named at start
 * (`security-private-no-readable-owner`), and one that declares an `owner_id`
 * field of its own is not once it says `'org'`. So each object is asked
 * {@link isPrivateObjectWithoutReadableOwner}:
 *
 *  - "no" (its `sharingModel` is `public_read`, `public_read_write` or
 *    `controlled_by_parent`): rewritten. Who reads and writes its records does
 *    not change.
 *  - "yes" (private, by declaration or because the model is left out or is not
 *    one of the four): left as stored, with a TODO. ⛔ Never rewritten to
 *    `'org'`: that is its author's choice. The value stays readable at
 *    rest for these objects alone (`retiredValueLoadedAtRest`,
 *    `shared/retired-value-at-rest.ts`).
 *
 * **Retired from the load path from day one**: an author meets the enum's
 * prescription at parse, and this entry serves stored-row rehydration, built
 * artifacts and `os migrate meta --from 19.0`. Idempotent by construction: a
 * rewritten object no longer carries the value. An object extension cannot
 * carry `ownership`, so `objects` is the whole reach.
 *
 * Its D3 entry is `object-ownership-business-unit-retired`.
 */
const objectOwnershipBusinessUnitToOrg: MetadataConversion = {
  id: 'object-ownership-business-unit-to-org',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface: "object.ownership ('business_unit')",
  summary:
    "object `ownership: 'business_unit'` removed (the platform never read which unit owns a record, so the value "
    + "did what `'org'` does). It becomes `'org'` on an object whose `sharingModel` is `public_read`, "
    + '`public_read_write` or `controlled_by_parent`; a private object is left as stored for its author to decide',
  apply(stack, emit, context) {
    return mapCollection(stack, 'objects', (object, path) => {
      if (object.ownership !== 'business_unit') return object;
      if (isPrivateObjectWithoutReadableOwner(object)) {
        context?.reportTodo?.({
          path: `${path}.ownership`,
          from: 'business_unit',
          reason:
            "The value `ownership: 'business_unit'` is retired (ADR-0117 D1), and this object is "
            + 'private, by its `sharingModel` or because it declares none of the four. A private object needs an owner '
            + 'the platform can read, and its records have none, so who should read them is yours to say. Left as '
            + "stored; write `ownership: 'user'` to give each record a person as its owner, or `ownership: 'org'` "
            + 'with `sharingModel` `public_read`, `public_read_write` or `controlled_by_parent`.',
        });
        return object;
      }
      emit({ from: 'business_unit', to: 'org', path: `${path}.ownership` });
      return { ...object, ownership: 'org' };
    });
  },
  fixture: {
    before: {
      objects: [
        { name: 'oub_stock', label: 'Stock', ownership: 'business_unit', sharingModel: 'public_read', fields: {} },
        { name: 'oub_bin', label: 'Bin', ownership: 'business_unit', sharingModel: 'controlled_by_parent', fields: {} },
        // Private, declared and by leaving the model out: left for a person.
        { name: 'oub_ledger', label: 'Ledger', ownership: 'business_unit', sharingModel: 'private', fields: {} },
        { name: 'oub_budget', label: 'Budget', ownership: 'business_unit', fields: {} },
        // The live values ride through by reference.
        { name: 'oub_catalog', label: 'Catalog', ownership: 'org', sharingModel: 'public_read', fields: {} },
      ],
    },
    after: {
      objects: [
        { name: 'oub_stock', label: 'Stock', ownership: 'org', sharingModel: 'public_read', fields: {} },
        { name: 'oub_bin', label: 'Bin', ownership: 'org', sharingModel: 'controlled_by_parent', fields: {} },
        { name: 'oub_ledger', label: 'Ledger', ownership: 'business_unit', sharingModel: 'private', fields: {} },
        { name: 'oub_budget', label: 'Budget', ownership: 'business_unit', fields: {} },
        { name: 'oub_catalog', label: 'Catalog', ownership: 'org', sharingModel: 'public_read', fields: {} },
      ],
    },
    expectedNotices: 2,
  },
};

export { objectOwnershipBusinessUnitToOrg };
