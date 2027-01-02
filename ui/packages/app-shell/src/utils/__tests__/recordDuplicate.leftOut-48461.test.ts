/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#48461: Duplicate does not carry a field that declares `clone: false`. */

import { describe, it, expect } from 'vitest';
import { buildRecordDuplicate, duplicateParents, type DuplicableObject } from '../recordDuplicate';
// The source's own dynamic imports, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const object = (clone: boolean | undefined): DuplicableObject => {
  const own = clone === undefined ? {} : { clone };
  return {
    name: 'ticket',
    fields: {
      name: { type: 'text' },
      asked_at: { type: 'datetime', ...own },
      source: { type: 'select', options: [{ value: 'mail' }, { value: 'phone' }], defaultValue: 'mail', ...own },
      stage: { type: 'select', options: [{ value: 'new' }, { value: 'closed' }], ...own },
      contract: { type: 'master_detail', reference: 'contract', ...own },
    },
    validations: [{ type: 'state_machine', field: 'stage', transitions: { new: ['closed'] }, initialStates: ['new'] }],
  };
};
const SOURCE = { id: 't1', name: 'Printer', asked_at: '2026-11-01T00:00:00Z', source: 'phone', stage: 'closed', contract: 'c1' };
const copyOf = (clone: boolean | undefined) => buildRecordDuplicate({ object: object(clone), source: SOURCE, perms: null });

describe('Duplicate and a field that declares `clone: false`', () => {
  it('leaves it to the create form, which opens it as on a new record', () => {
    const draft = copyOf(false);
    expect(draft.values).toEqual({ name: 'Printer' });
    expect(draft.notice.restarted).toEqual([]);
  });

  it('names no parent through it', () => {
    expect(duplicateParents(object(false), SOURCE)).toEqual([]);
  });

  it.each([undefined, true])('CONTROL: `clone: %s` copies as before', (clone) => {
    expect(copyOf(clone).values).toEqual({ name: 'Printer', asked_at: SOURCE.asked_at, source: 'phone', stage: 'new', contract: 'c1' });
    expect(duplicateParents(object(clone), SOURCE)).toEqual([{ o: 'contract', i: 'c1' }]);
  });
});
