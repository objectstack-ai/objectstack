/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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

/** objectstack#46040 — an option the line no longer offers goes when what its list is chosen by changes. */
describe('dependentsEmptied: options', () => {
  const fits = (value: string, product: string) => ({ value, label: value, visibleWhen: `record.product == '${product}'` });
  const OPTIONS = [fits('p1-s', 'p1'), fits('p1-l', 'p1'), fits('p2-s', 'p2'), { value: 'any', label: 'any' }];
  const pack = (type: 'select' | 'multiselect', dependsOn?: string[]): GridColumn =>
    ({ name: 'pack', type, options: OPTIONS, dependsOn }) as GridColumn;

  it.each([['with its parent declared', ['product']], ['by its condition alone', undefined]])('a select %s', (_name, dependsOn) => {
    const cols = [pack('select', dependsOn)];
    expect(dependentsEmptied(cols, { product: 'p1', pack: 'p1-s' }, { product: 'p2' }, none)).toEqual({ pack: null });
    expect(dependentsEmptied(cols, { product: 'p1', pack: 'any' }, { product: 'p2' }, none)).toEqual({});
    expect(dependentsEmptied(cols, { product: 'p1', pack: 'p1-s' }, { product: 'p2', pack: 'p2-s' }, none)).toEqual({});
    // Another cell changed: a value that never fitted is left to the person.
    expect(dependentsEmptied(cols, { product: 'p1', pack: 'p2-s' }, { note: 'x' }, none)).toEqual({});
    expect(dependentsEmptied(cols, { product: 'p1', pack: 'p1-s' }, { product: 'p2' }, () => true)).toEqual({});
  });

  it('stays while its declared parent is empty, and is judged once one is chosen', () => {
    const cols = [pack('select', ['product'])];
    expect(dependentsEmptied(cols, { product: 'p1', pack: 'p1-s' }, { product: null }, none)).toEqual({});
    expect(dependentsEmptied(cols, { product: null, pack: 'p1-s' }, { product: 'p2' }, none)).toEqual({ pack: null });
  });

  it('a list keeps the options that still fit', () => {
    const cols = [pack('multiselect', ['product'])];
    expect(dependentsEmptied(cols, { product: 'p1', pack: ['p1-s', 'any'] }, { product: 'p2' }, none)).toEqual({ pack: ['any'] });
    expect(dependentsEmptied(cols, { product: 'p1', pack: ['p1-s'] }, { product: 'p2' }, none)).toEqual({ pack: null });
  });

  it('reads a referenced record as its id, and the person from the scope', () => {
    const product = (id: string) => ({ id, name: id });
    expect(dependentsEmptied([pack('select')], { product: product('p1'), pack: 'p1-s' }, { product: product('p2') }, none)).toEqual({ pack: null });
    const options = [{ value: 'vip', label: 'vip', visibleWhen: "record.product == 'p1' || 'admin' in current_user.positions" }];
    const cols = [{ name: 'pack', type: 'select', options } as unknown as GridColumn];
    const edit = (positions: string[]) =>
      dependentsEmptied(cols, { product: 'p1', pack: 'vip' }, { product: 'p2' }, none, { scope: { current_user: { positions } } });
    expect(edit(['sales'])).toEqual({ pack: null });
    expect(edit(['admin'])).toEqual({});
  });

  it('goes on to what hangs on the option', () => {
    const cols = [lookup('bin', ['pack']), pack('select', ['product'])];
    expect(dependentsEmptied(cols, { product: 'p1', pack: 'p1-s', bin: 'b1' }, { product: 'p2' }, none)).toEqual({ pack: null, bin: null });
  });

  it('a removed option is not gone for a change of the parent', () => {
    const removed = { value: 'old', label: 'old', visibleWhen: "false && (record.product == 'p1')" };
    const cols = [{ ...pack('select', ['product']), options: [...OPTIONS, removed] } as GridColumn];
    expect(dependentsEmptied(cols, { product: 'p1', pack: 'old' }, { product: 'p2' }, none)).toEqual({});
  });
});

describe('dependsOnLabelsOf', () => {
  it("names a parent by its column, else by its field's label", () => {
    const c = { ...lookup('contact', ['account', 'region']), dependsOnLabels: { account: 'Account', region: 'Region' } } as GridColumn;
    expect(dependsOnLabelsOf(c, [{ name: 'account', label: 'Customer' }])).toEqual({ account: 'Customer', region: 'Region' });
    expect(dependsOnLabelsOf(lookup('account'), [])).toBeUndefined();
  });
});
