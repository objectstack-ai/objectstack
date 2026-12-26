/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#45414 — the cells an edit of a line empties: picks made under another `dependsOn` parent. */
import { describe, it, expect } from 'vitest';
import type { GridColumn } from '../GridField.js';
import { dependentsEmptied, dependsOnLabelsOf } from './lineDependents.js';

const lookup = (name: string, dependsOn?: unknown): GridColumn => ({ name, type: 'lookup', reference: name, dependsOn }) as GridColumn;
const COLUMNS = [lookup('site', [{ field: 'contact', param: 'owner' }]), lookup('contact', ['account']), lookup('account'), lookup('other')];
const LINE = { account: 'a1', contact: 'k1', site: 's1', other: 'o1' };
const none = () => false;

describe('dependentsEmptied', () => {
  it('empties the dependents of a changed parent, and theirs, whatever the column order', () => {
    expect(dependentsEmptied(COLUMNS, LINE, { account: 'a2' }, none)).toEqual({ contact: null, site: null });
    expect(dependentsEmptied(COLUMNS, LINE, { account: null }, none)).toEqual({ contact: null, site: null });
  });

  it('empties nothing when the parent holds the same record, or when another cell changed', () => {
    expect(dependentsEmptied(COLUMNS, LINE, { account: 'a1' }, none)).toEqual({});
    expect(dependentsEmptied(COLUMNS, { ...LINE, account: { id: 'a1', name: 'Acme' } }, { account: 'a1' }, none)).toEqual({});
    expect(dependentsEmptied(COLUMNS, LINE, { other: 'o2' }, none)).toEqual({});
  });

  it('keeps what the same edit wrote', () => {
    expect(dependentsEmptied(COLUMNS, LINE, { contact: 'k2', account: 'a2' }, none)).toEqual({ site: null });
  });

  it('keeps an empty cell and one that is not the person\'s to change, and what hangs on it', () => {
    expect(dependentsEmptied(COLUMNS, { ...LINE, contact: null }, { account: 'a2' }, none)).toEqual({});
    expect(dependentsEmptied(COLUMNS, LINE, { account: 'a2' }, (c) => c.name === 'contact')).toEqual({});
  });

  it('two lookups that name each other: the pick just made stays', () => {
    const pair = [lookup('a', ['b']), lookup('b', ['a'])];
    expect(dependentsEmptied(pair, { a: '1', b: '1' }, { a: '2' }, none)).toEqual({ b: null });
  });
});

describe('dependsOnLabelsOf', () => {
  it("names a parent by its column, else by its field's label", () => {
    const c = { ...lookup('contact', ['account', 'region']), dependsOnLabels: { account: 'Account', region: 'Region' } } as GridColumn;
    expect(dependsOnLabelsOf(c, [{ name: 'account', label: 'Customer' }])).toEqual({ account: 'Customer', region: 'Region' });
    expect(dependsOnLabelsOf(lookup('account'), [])).toBeUndefined();
  });
});
