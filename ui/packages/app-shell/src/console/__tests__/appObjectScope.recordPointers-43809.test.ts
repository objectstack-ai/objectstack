/**
 * objectstack#43809 — New task and New note about a record are offered off the
 * definitions of `sys_task` and `sys_note`, whichever page draws the record. A
 * route with a declared record page reads only the objects that page binds, so
 * the pointer children the record's object names in `relatedLists` are asked
 * beside them, and nothing waits for them.
 */

import { describe, expect, it } from 'vitest';
// Reached through a dynamic import by the console sources under test: its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { readAppObjectScope } from '../appObjectScope';

const APP = { name: 'crm', navigation: [] };
const PAGE = {
  name: 'deal_page',
  type: 'record',
  object: 'deal',
  isDefault: true,
  regions: [{ name: 'main', components: [{ type: 'object-grid', objectName: 'line_item' }] }],
};

/** Every name the record route of `deal` asks for, and whether it is ready. */
function visit(relatedLists: unknown[] | undefined) {
  const asked = new Set<string>();
  const deal = { name: 'deal', fields: { name: { type: 'text' } }, relatedLists };
  const readObjectScope = ((query: Record<string, unknown>) => {
    for (const value of Object.values(query)) {
      if (Array.isArray(value)) for (const name of value) asked.add(String(name));
    }
    const names = Array.isArray(query.names) ? query.names : [];
    return { objects: names.includes('deal') ? [deal] : [], served: [], missing: [], settled: true };
  }) as never;
  const read = readAppObjectScope(readObjectScope, APP, 'deal/record/D1', '', [], undefined, () => ({ pages: [PAGE], settled: true }));
  return { asked, ready: read.ready };
}

describe('objectstack#43809 — a record route with a declared page asks for the pointer children its object lists', () => {
  it('asks for sys_task and sys_note beside the page\'s own objects', () => {
    const { asked, ready } = visit(['line_item', 'sys_task', { list: 'sys_note' }]);
    expect([...asked]).toEqual(expect.arrayContaining(['deal', 'line_item', 'sys_task', 'sys_note']));
    expect(ready).toBe(true);
  });

  it('CONTROL: an object that lists neither asks for neither', () => {
    for (const lists of [undefined, ['line_item', '*']]) {
      const { asked } = visit(lists);
      expect(asked.has('line_item')).toBe(true);
      expect(asked.has('sys_task') || asked.has('sys_note')).toBe(false);
    }
  });
});
