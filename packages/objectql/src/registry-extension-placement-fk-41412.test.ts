// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41412] A package that only ADDS the lookup places that list: package A
 * owns the parent, package B owns the child, and package D extends B's child
 * with a lookup to A's parent and places `child.field` on the parent. The
 * registry fold places it (the served object and the packaged base both), and
 * a package that does not add the lookup is still skipped, named.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { SchemaRegistry } from './registry.js';
import { fieldAdderOf } from './registry-extension-placement.js';

const A = 'com.example.a';
const B = 'com.example.b';
const D = 'com.example.d';
const PARENT = 'parent_a';
const CHILD = 'child_b';
const LIST = 'child_b.parent_a';

function registry(): SchemaRegistry {
  const reg = new SchemaRegistry({ multiTenant: false, searchCompanion: false } as never);
  reg.logLevel = 'silent';
  return reg;
}

/** A's parent (declaring `relatedLists`, `['*']` by default) and B's child, which has no lookup to it. */
function threePackages(relatedLists: unknown[] = ['*']): SchemaRegistry {
  const reg = registry();
  reg.registerObject({
    name: PARENT,
    label: 'Milestone',
    fields: { name: { name: 'name', type: 'text', label: 'Name' } },
    relatedLists,
  } as never, A, undefined, 'own');
  reg.registerObject({
    name: CHILD,
    label: 'Expense',
    fields: { name: { name: 'name', type: 'text', label: 'Name' }, amount: { name: 'amount', type: 'currency', label: 'Amount' } },
  } as never, B, undefined, 'own');
  return reg;
}

/** D: adds the lookup to B's child (or, given `def`, some other field named parent_a). */
function addLookup(reg: SchemaRegistry, pkg = D, def: Record<string, unknown> = { type: 'lookup', reference: PARENT }): void {
  reg.registerObject({
    name: CHILD,
    fields: { parent_a: { name: 'parent_a', label: 'Milestone', ...def } },
  } as never, pkg, undefined, 'extend');
}

/** A package's extension of the parent that places the list. */
function placeList(reg: SchemaRegistry, pkg: string): void {
  reg.registerObject({
    name: PARENT,
    fields: {},
    place: [{ list: LIST, label: 'Expenses', columns: ['name', 'amount'] }],
  } as never, pkg, undefined, 'extend');
}

const PLACED = { list: LIST, label: 'Expenses', columns: ['name', 'amount'] };

afterEach(() => vi.restoreAllMocks());

describe('#41412 — a package that adds the lookup places child.field', () => {
  it('D adds child_b.parent_a and places it: served first among the remaining lists, with its label and columns', () => {
    const reg = threePackages();
    addLookup(reg);
    placeList(reg, D);
    expect((reg.getObject(PARENT) as any).relatedLists).toEqual([PLACED, '*']);
  });

  it('the packaged base carries the placed entry too', () => {
    const reg = threePackages();
    addLookup(reg);
    placeList(reg, D);
    expect((reg.getPackagedObjectBase(PARENT) as any)?.relatedLists).toEqual([PLACED, '*']);
  });

  it('a package that does not add the lookup is skipped, named as the child owner\'s (control)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = threePackages();
    addLookup(reg);
    placeList(reg, 'com.example.other');
    expect((reg.getObject(PARENT) as any).relatedLists).toEqual(['*']);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
      `places list '${LIST}' (place[0]), whose object '${CHILD}' is package "${B}"'s, not a child object this package defines`,
    );
  });

  it.each([
    ['a text field', { type: 'text' }],
    ['a lookup to another object', { type: 'lookup', reference: 'elsewhere' }],
  ])('[N1] D adds parent_a as %s: not D\'s list, skipped and named as the child owner\'s, as defineStack refuses it', (_label, def) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = threePackages();
    addLookup(reg, D, def);
    placeList(reg, D);
    expect((reg.getObject(PARENT) as any).relatedLists).toEqual(['*']);
    expect((reg.getPackagedObjectBase(PARENT) as any)?.relatedLists).toEqual(['*']);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
      `places list '${LIST}' (place[0]), whose object '${CHILD}' is package "${B}"'s, not a child object this package defines`,
    );
  });

  it('A names the bare child (every child_b list), D places child_b.parent_a: A\'s entry keeps its display, named', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = threePackages([CHILD, '*']);
    addLookup(reg);
    placeList(reg, D);
    expect((reg.getObject(PARENT) as any).relatedLists).toEqual([CHILD, '*']);
    expect(warn.mock.calls.map((c) => String(c[0]))).toContain(
      `[Registry] An extension of object "${PARENT}" from package "${D}" places list '${LIST}' (place[0]), which keeps ` +
      `the position "${PARENT}" gives it: its \`relatedLists\` names it as '${CHILD}', so this entry's \`label\` / ` +
      '`columns` are not applied.',
    );
  });

  it('A names child_b.parent_a by the same name: D\'s label and columns fill A\'s entry (control)', () => {
    const reg = threePackages([LIST, '*']);
    addLookup(reg);
    placeList(reg, D);
    expect((reg.getObject(PARENT) as any).relatedLists).toEqual([{ list: LIST, label: 'Expenses', columns: ['name', 'amount'] }, '*']);
  });

  it('the bare child is still the child owner\'s: D placing child_b is skipped', () => {
    const reg = threePackages();
    addLookup(reg);
    reg.registerObject({ name: PARENT, fields: {}, place: [{ list: CHILD }] } as never, D, undefined, 'extend');
    expect((reg.getObject(PARENT) as any).relatedLists).toEqual(['*']);
  });
});

describe('#41412 — fieldAdderOf reads who adds a field', () => {
  const contributor = (ownership: 'own' | 'extend', packageId: string | undefined, fields: Record<string, unknown>) =>
    ({ packageId, namespace: '', ownership, priority: 200, definition: { name: CHILD, fields } }) as never;

  it('the first extension declaring it; undefined when the owner declares it or nobody does', () => {
    const lookup = { parent_a: { type: 'lookup', reference: PARENT } };
    expect(fieldAdderOf([contributor('own', B, {}), contributor('extend', D, lookup), contributor('extend', 'x', lookup)], 'parent_a')).toBe(D);
    expect(fieldAdderOf([contributor('own', B, lookup), contributor('extend', D, lookup)], 'parent_a')).toBeUndefined();
    expect(fieldAdderOf([contributor('own', B, {})], 'parent_a')).toBeUndefined();
    expect(fieldAdderOf([contributor('own', B, {}), contributor('extend', undefined, lookup)], 'parent_a')).toBeNull();
    expect(fieldAdderOf(undefined, 'parent_a')).toBeUndefined();
  });

  it('[N1] with a reference: only a lookup / master_detail to it answers', () => {
    const own = contributor('own', B, {});
    expect(fieldAdderOf([own, contributor('extend', D, { parent_a: { type: 'lookup', reference: PARENT } })], 'parent_a', PARENT)).toBe(D);
    expect(fieldAdderOf([own, contributor('extend', D, { parent_a: { type: 'master_detail', reference: PARENT } })], 'parent_a', PARENT)).toBe(D);
    expect(fieldAdderOf([own, contributor('extend', D, { parent_a: { type: 'lookup', reference: 'other' } })], 'parent_a', PARENT)).toBeUndefined();
    expect(fieldAdderOf([own, contributor('extend', D, { parent_a: { type: 'text' } })], 'parent_a', PARENT)).toBeUndefined();
  });
});

describe('#41664 — the lookup owner is read from the contributors the child\'s fold serves', () => {
  const E = 'com.example.e';

  /** E adds the same lookup to B's child first (registered before D, same priority), then D adds it and places it. */
  function twoAdders(): SchemaRegistry {
    const reg = threePackages();
    addLookup(reg, E);
    addLookup(reg, D);
    placeList(reg, D);
    return reg;
  }

  it('E is disabled: its extension is withheld from the child, so D\'s served field is D\'s and D\'s placement applies', () => {
    const reg = twoAdders();
    reg.installPackage({ id: E, name: E, version: '1.0.0', type: 'app', namespace: 'e' } as never, 'code');
    expect(reg.disablePackage(E)).toBeDefined();
    expect(reg.isPackageDisabled(E)).toBe(true);
    expect((reg.getObject(PARENT) as any).relatedLists).toEqual([PLACED, '*']);
    expect((reg.getPackagedObjectBase(PARENT) as any)?.relatedLists).toEqual([PLACED, '*']);
  });

  it('E is enabled: the field is E\'s (first in fold order), so D\'s placement is skipped and named (control)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = twoAdders();
    expect((reg.getObject(PARENT) as any).relatedLists).toEqual(['*']);
    expect((reg.getPackagedObjectBase(PARENT) as any)?.relatedLists).toEqual(['*']);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
      `places list '${LIST}' (place[0]), whose object '${CHILD}' is package "${B}"'s, not a child object this package defines`,
    );
  });

  it('fieldAdderOf skips a withheld extension and answers the first kept one', () => {
    const contributor = (ownership: 'own' | 'extend', packageId: string, fields: Record<string, unknown>) =>
      ({ packageId, namespace: '', ownership, priority: 200, definition: { name: CHILD, fields } }) as never;
    const lookup = { parent_a: { type: 'lookup', reference: PARENT } };
    const list = [contributor('own', B, {}), contributor('extend', E, lookup), contributor('extend', D, lookup)];
    expect(fieldAdderOf(list, 'parent_a', PARENT, (c) => (c as { packageId: string }).packageId === E)).toBe(D);
    expect(fieldAdderOf(list, 'parent_a', PARENT)).toBe(E);
    expect(fieldAdderOf(list, 'parent_a', PARENT, () => true)).toBeUndefined();
  });
});
