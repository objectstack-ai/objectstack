/**
 * objectstack#40888 — a record pointer's derived list (a text field declaring
 * `referenceVia`) is left out of the one-request record page payload: the
 * route judges relationships that reference this object and refuses the whole
 * request for any other entry, so the list reads itself through its block.
 */
import { describe, expect, it } from 'vitest';
import { recordPageRelatedLists } from '../recordPagePayload';

const LOOKUP = { childObject: 'crm_contact', referenceField: 'account' };
const POINTER = {
  childObject: 'sys_task',
  referenceField: 'record_id',
  pointerVia: 'object_name',
  filter: { object_name: 'crm_account' },
};

describe('recordPageRelatedLists — record pointer lists (#40888)', () => {
  it('leaves a derived pointer list out and keeps the lookup list', () => {
    const lists = recordPageRelatedLists(undefined, [LOOKUP, POINTER]);
    expect(lists.map((l) => [l.object, l.field])).toEqual([['crm_contact', 'account']]);
  });

  it('leaves out the page node drawing the same pointer list', () => {
    const page = {
      type: 'page:tabs',
      items: [
        { value: 'related:sys_task.record_id', children: [{ type: 'record:related_list', properties: { objectName: 'sys_task', relationshipField: 'record_id', filter: { object_name: 'crm_account' } } }] },
        { value: 'related:crm_contact.account', children: [{ type: 'record:related_list', properties: { objectName: 'crm_contact', relationshipField: 'account' } }] },
      ],
    };
    const lists = recordPageRelatedLists(page, [LOOKUP, POINTER]);
    expect(lists.map((l) => l.object)).toEqual(['crm_contact']);
  });

  it('keeps a same-named child list the derivation did not mark as a pointer', () => {
    const lists = recordPageRelatedLists(undefined, [{ childObject: 'sys_task', referenceField: 'record_id' }]);
    expect(lists.map((l) => l.object)).toEqual(['sys_task']);
  });
});
