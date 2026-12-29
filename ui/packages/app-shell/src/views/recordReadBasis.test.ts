// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#46763 — what a record page hides from a reader only a waiting approval step lets in. */

import { describe, expect, it, vi } from 'vitest';
import type { RelatedRecordActionsValue, RelatedRecordHandlers } from '@object-ui/react';
import { readsByApprovalStepOnly, withRecordWritesWithheld } from './recordReadBasis';

const master = (sharingModel?: string) => ({
  name: 'line', ...(sharingModel ? { sharingModel } : {}), fields: { order: { type: 'master_detail', reference: 'order' } },
});
const NOTE = { name: 'note', sharingModel: 'private', fields: { order: { type: 'lookup', reference: 'order' } } };

const HANDLERS = Object.fromEntries(
  ['onView', 'onViewAll', 'onCreate', 'onImport', 'onEdit', 'onDelete', 'onRowAction', 'onToolbarAction'].map((name) => [name, vi.fn()]),
) as unknown as RelatedRecordHandlers;
const bridge = { resolve: () => HANDLERS, recordHref: () => '/x' } as unknown as RelatedRecordActionsValue;
const kept = (child: { name: string }, relationshipField: string | undefined = 'order') => {
  const handlers = withRecordWritesWithheld(bridge, [child], 'order', 'o1').resolve({ objectName: child.name, relationshipField } as never);
  return Object.keys(handlers).sort();
};

describe('readsByApprovalStepOnly', () => {
  it('says so only where the server did: a right of their own, a refusal and no answer change nothing', () => {
    expect(readsByApprovalStepOnly({ readBasis: 'approval_step' })).toBe(true);
    for (const page of [{ readBasis: 'own' as const }, { readBasis: { error: { code: 'NOT_IMPLEMENTED', status: 501 } } as never }, {}, null, undefined]) {
      expect(readsByApprovalStepOnly(page)).toBe(false);
    }
  });
});

describe('withRecordWritesWithheld', () => {
  const rows = ['onDelete', 'onEdit'];
  const always = ['onRowAction', 'onToolbarAction', 'onView', 'onViewAll'];

  it('a list under the record adds nothing to it, and its rows keep what their own rights give', () => {
    expect(kept(NOTE)).toEqual([...always, ...rows, 'parentWritesWithheld'].sort());
    expect(kept(master('private'))).toEqual([...always, ...rows, 'parentWritesWithheld'].sort());
  });

  it('the rows of a detail written by the right to its master are only opened', () => {
    expect(kept(master('controlled_by_parent'))).toEqual([...always, 'parentWritesWithheld', 'rowWritesWithheld'].sort());
  });

  it('a list that does not hang under the record is left as it was', () => {
    expect(withRecordWritesWithheld(bridge, [NOTE], 'order', 'o1').resolve({ objectName: 'note' } as never)).toBe(HANDLERS);
  });

  it.each([
    ['another object', { objectName: 'project', recordId: 'o1' }, true],
    ['another record of the same object', { objectName: 'order', recordId: 'o2' }, true],
    ['the record of the page', { objectName: 'order', recordId: 'o1' }, false],
    ['a record that cannot be named', null, false],
  ])('a list that hangs under %s', (_what, pressedRecord, untouched) => {
    const handlers = withRecordWritesWithheld(bridge, [NOTE], 'order', 'o1')
      .resolve({ objectName: 'note', relationshipField: 'order', pressedRecord } as never);
    expect(handlers === HANDLERS).toBe(untouched);
    expect('onCreate' in handlers).toBe(untouched);
  });
});
