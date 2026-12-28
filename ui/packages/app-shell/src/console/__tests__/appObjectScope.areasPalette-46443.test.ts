/**
 * objectstack#46443 — the open command palette reads the objects the app's menu
 * entries open. In an app with areas those entries are in `areas[].navigation`,
 * and only the app's own `navigation` was read, so the palette was handed none
 * of the menu's objects and its record search had none to search.
 */

import { describe, expect, it } from 'vitest';
// Reached through a dynamic import by the console sources under test: its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { readAppObjectScope } from '../appObjectScope';

const entry = (objectName: string, extra = {}) => ({ id: `n_${objectName}`, type: 'object', objectName, ...extra });
const AREAS_APP = {
  name: 'hotel',
  navigation: [entry('guest')],
  areas: [
    { id: 'stock', navigation: [entry('stock_count'), { id: 'g', type: 'group', children: [entry('stock_move')] }] },
    { id: 'money', navigation: [entry('bill', { requiresObject: 'bill' }), entry('lease', { requiresObject: 'lease' })] },
  ],
};
/** What this install registers: no `lease`. */
const REGISTERED = ['guest', 'stock_count', 'stock_move', 'bill'];

/** The names the app's root asks for by name at `search`. */
function askedByName(search: string) {
  const asked = new Set<string>();
  const readObjectScope = ((query: { names?: readonly string[]; batch?: true }) => {
    const names = query.names ?? [];
    if (!query.batch) names.forEach((name) => asked.add(name));
    const objects = names.filter((name) => REGISTERED.includes(name)).map((name) => ({ name, fields: {} }));
    return { objects, served: [], missing: names.filter((name) => !REGISTERED.includes(name)), settled: true };
  }) as never;
  readAppObjectScope(readObjectScope, AREAS_APP, '', search);
  return [...asked].sort();
}

describe('objectstack#46443 — the open palette in an app with areas', () => {
  it('asks for the objects its areas open, at every group depth, and not for one the install does not register', () => {
    expect(askedByName('?palette=1')).toEqual(['bill', 'guest', 'stock_count', 'stock_move']);
  });

  it('CONTROL: closed, it asks only for what the entries require', () => {
    expect(askedByName('')).toEqual(['bill']);
  });
});
