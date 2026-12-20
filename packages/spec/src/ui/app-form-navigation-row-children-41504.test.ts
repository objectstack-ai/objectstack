// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #41504 — the app form's `navigation` repeater declares its row children.
//
// Undeclared, Studio named each row input by the item schema's English
// `.meta({ title })` in every locale: `os i18n extract` emits a catalog key
// only for a DECLARED child (#17508), so no bundle could translate them. A
// navigation item is a union discriminated on `type`, and Studio draws on each
// row only the declared children its own member has, so the declaration is
// every property of every member.
//
// A declared child is drawn with the form's own `helpText` / `required`,
// never the schema's, which is why both are pinned here: a repeater row never
// shows a schema `.describe()` (curated `helpText` is the only help a row
// input has, so a child without one shows none), and a `required` the members
// disagree on is left undeclared, so each row is marked by its own member.
//
// #41739 — an area's `navigation` holds the same item union, so its rows
// declare the same children (one shared declaration in the form). Every case
// below runs on both lists.

import { describe, it, expect } from 'vitest';
import { z } from 'zod';

import { appForm } from './app.metadata-form';
import { AppSchema } from './app.zod';

type Child = {
  field: string;
  label?: string;
  helpText?: string;
  required?: boolean;
  type?: string;
  options?: Array<{ value: string; label: string }>;
  fields?: Child[];
};

function topLevelRow(field: string): { type?: string; fields?: Child[] } | undefined {
  for (const section of appForm.sections ?? []) {
    for (const f of section.fields ?? []) {
      if (typeof f === 'object' && f && (f as { field?: string }).field === field) return f as never;
    }
  }
  return undefined;
}

/** The two navigation item lists the form declares rows for: the app's own, and each area's. */
const ROWS: ReadonlyArray<readonly [string, { type?: string; fields?: Child[] } | undefined]> = [
  ['navigation', topLevelRow('navigation')],
  ['areas.navigation', topLevelRow('areas')?.fields?.find((c) => c.field === 'navigation')],
];

type Node = Record<string, any>;

/** The navigation item union's members at a list's path, as the served JSON Schema states them. */
function navigationMembers(path: string): Node[] {
  const json = z.toJSONSchema(AppSchema, { unrepresentable: 'any', io: 'input' }) as Node;
  const defs: Node = json.$defs ?? {};
  const deref = (n: Node): Node => (n && typeof n.$ref === 'string' ? defs[n.$ref.split('/').pop()!] : n);
  let list: Node = json;
  for (const [i, seg] of path.split('.').entries()) {
    list = deref(i === 0 ? list : deref(list.items)).properties[seg];
  }
  const items = deref(list.items);
  return (items.anyOf ?? items.oneOf ?? []).map(deref);
}

/** A property's branches, through `$ref`, `anyOf` and `oneOf`. */
function branches(node: Node | undefined, defs: Node, out: Node[] = []): Node[] {
  const n = node && typeof node.$ref === 'string' ? defs[node.$ref.split('/').pop()!] : node;
  if (!n) return out;
  out.push(n);
  for (const arm of [...(n.anyOf ?? []), ...(n.oneOf ?? [])]) branches(arm, defs, out);
  return out;
}

const DEFS: Node = (z.toJSONSchema(AppSchema, { unrepresentable: 'any', io: 'input' }) as Node).$defs ?? {};

/** The branches Studio draws as a nested form: an object with properties of its own. */
const objectBranches = (p: Node | undefined): Node[] =>
  branches(p, DEFS).filter((b) => b.type === 'object' && b.properties && Object.keys(b.properties).length > 0);
const admitsString = (p: Node | undefined): boolean => branches(p, DEFS).some((b) => b.type === 'string');

describe('#41739 — app form · an area\'s navigation rows', () => {
  it('declare the same children as the app\'s own navigation rows', () => {
    const [[, top], [, area]] = ROWS;
    expect(area?.type).toBe('repeater');
    expect(area?.fields?.length ?? 0).toBeGreaterThan(25);
    expect(area?.fields).toEqual(top?.fields);
  });
});

for (const [path, row] of ROWS) {
  const members = navigationMembers(path);
  const children = row?.fields ?? [];
  const byField = new Map(children.map((c) => [c.field, c]));

  /** Every key any member declares, with the members that declare it. */
  const keyMembers = new Map<string, Node[]>();
  for (const m of members) {
    for (const k of Object.keys(m.properties ?? {})) keyMembers.set(k, [...(keyMembers.get(k) ?? []), m]);
  }

  describe(`#41504 — app form · ${path} row children`, () => {
    it('controls: the union has its ten members and the row is a repeater', () => {
      expect(members.map((m) => m.properties?.type?.const).sort()).toEqual(
        ['action', 'component', 'dashboard', 'doc', 'group', 'object', 'page', 'report', 'separator', 'url'],
      );
      expect(row?.type).toBe('repeater');
      expect(keyMembers.size).toBeGreaterThan(25);
    });

    // Left undeclared on purpose: the console reads it, but it is a nested binding object, whose form
    // would draw its inputs under every row (the reconciliation ledger's `omit` row says why).
    const NOT_OFFERED = ['dataSource'];

    // An object-valued child is drawn as a nested form under the row. Left to the
    // schema, that form names its inputs by property name (and, as a repeater row
    // never shows a schema `.describe()`, explains none of them): curated
    // `helpText` is the only help there. So each such child declares its nested
    // inputs, as a composite.
    const NESTED_DECLARED = ['actionDef'];
    // `visible`: its expression envelope is an object, but the key admits a CEL
    // string, and Studio draws a predicate named `visible` with the condition
    // editor, which reads and writes the envelope itself: no nested form.
    const STRING_EDITED = ['visible'];

    it('declares one child for every property of every member, and none for a key no member has', () => {
      const declared = children.map((c) => c.field);
      expect(new Set(declared).size, 'a child is declared twice').toBe(declared.length);
      expect([...declared].sort()).toEqual([...keyMembers.keys()].filter((k) => !NOT_OFFERED.includes(k)).sort());
    });

    it('dataSource stays unoffered while it is a nested binding object, not a row scalar', () => {
      expect(keyMembers.get('dataSource')?.length ?? 0).toBeGreaterThan(0);
      for (const m of keyMembers.get('dataSource') ?? []) {
        const prop = m.properties.dataSource;
        expect(prop.type).toBe('object');
        expect(Object.keys(prop.properties ?? {})).toEqual(expect.arrayContaining(['provider', 'read', 'path']));
        // The planned marker left with the reader (#39904): the reason above is the only one left.
        expect(String(prop.description)).not.toContain('[PLANNED');
      }
    });

    it("labels each child with its members' schema title, and gives each curated help", () => {
      for (const [key, ms] of keyMembers) {
        if (NOT_OFFERED.includes(key)) continue;
        const child = byField.get(key)!;
        const titles = new Set(ms.map((m) => m.properties[key]?.title));
        expect(titles.size, `${key}: members disagree on the title`).toBe(1);
        expect(child.label, key).toBe([...titles][0]);
        expect(typeof child.helpText === 'string' && child.helpText.length > 0, `${key} has no helpText`).toBe(true);
        // No `type`: each input keeps its schema-derived widget, unless its
        // nested inputs are declared (pinned in the next case).
        if (child.type !== undefined) expect(NESTED_DECLARED, `${key} declares a type`).toContain(key);
      }
    });

    it('a child whose value is an object with its own properties declares those inputs', () => {
      const objectValued = [...keyMembers]
        .filter(([key, ms]) => !NOT_OFFERED.includes(key) && ms.some((m) => objectBranches(m.properties[key]).length > 0))
        .map(([key]) => key)
        .sort();
      // Control: the walk finds the object-valued keys, and each is classified.
      expect(objectValued).toEqual([...NESTED_DECLARED, ...STRING_EDITED].sort());

      for (const key of STRING_EDITED) {
        for (const m of keyMembers.get(key)!) expect(admitsString(m.properties[key]), `${key} no longer admits a string`).toBe(true);
        expect(byField.get(key)?.fields, `${key} declares nested inputs`).toBeUndefined();
      }

      for (const key of NESTED_DECLARED) {
        const child = byField.get(key)!;
        const objs = keyMembers.get(key)!.flatMap((m) => objectBranches(m.properties[key]));
        expect(child.type, key).toBe('composite');
        const nested = child.fields ?? [];
        const props = [...new Set(objs.flatMap((o) => Object.keys(o.properties)))].sort();
        expect(nested.map((c) => c.field).sort(), `${key}: nested inputs`).toEqual(props);
        for (const c of nested) {
          const id = `${key}.${c.field}`;
          expect(typeof c.label === 'string' && c.label.length > 0, `${id} has no label`).toBe(true);
          expect(typeof c.helpText === 'string' && c.helpText.length > 0, `${id} has no helpText`).toBe(true);
          const requiredBy = objs.filter((o) => (o.required ?? []).includes(c.field)).length;
          expect(Boolean(c.required), `${id} required`).toBe(requiredBy === objs.length);
        }
      }
    });

    it('marks a child required only where every member that has it requires it', () => {
      // A key the members split on declares no `required`, so Studio marks it on
      // each row by that row's own member (#41737): `id` (optional on a
      // separator only), `children` (required on a group, optional on an object entry).
      const split: string[] = [];
      for (const [key, ms] of keyMembers) {
        if (NOT_OFFERED.includes(key)) continue;
        const requiredBy = ms.filter((m) => (m.required ?? []).includes(key)).length;
        const child = byField.get(key);
        if (requiredBy === ms.length) expect(child?.required, key).toBe(true);
        else if (requiredBy === 0) expect(Boolean(child?.required), key).toBe(false);
        else {
          split.push(key);
          expect(child && 'required' in child, `${key}: members disagree, so the child declares no required`).toBe(false);
        }
      }
      // Control: the walk meets the two keys the members really split on.
      expect(split.sort()).toEqual(['children', 'id']);
    });

    it('a child that lists options lists exactly the values the schema accepts', () => {
      const accepted = (key: string): string[] =>
        [...new Set(keyMembers.get(key)!.flatMap((m) => {
          const p = m.properties[key];
          return p.const !== undefined ? [p.const] : (p.enum ?? []);
        }))].sort();
      const withOptions = children.filter((c) => Array.isArray(c.options));
      expect(withOptions.map((c) => c.field).sort()).toEqual(['badgeVariant', 'recordMode', 'type']);
      for (const c of withOptions) {
        expect(c.options!.map((o) => o.value).sort(), c.field).toEqual(accepted(c.field));
        for (const o of c.options!) expect(o.label.length, `${c.field}.${o.value}`).toBeGreaterThan(0);
      }
    });
  });
}
