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
// never the schema's, which is why both are pinned here: a child with no
// `helpText` shows the schema's `.describe()` developer prose as help, and a
// `required` the members disagree on draws a wrong marker.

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
};

function navigationRow(): { type?: string; fields?: Child[] } | undefined {
  for (const section of appForm.sections ?? []) {
    for (const f of section.fields ?? []) {
      if (typeof f === 'object' && f && (f as { field?: string }).field === 'navigation') return f as never;
    }
  }
  return undefined;
}

type Node = Record<string, any>;

/** The navigation item union's members, as the served JSON Schema states them. */
function navigationMembers(): Node[] {
  const json = z.toJSONSchema(AppSchema, { unrepresentable: 'any', io: 'input' }) as Node;
  const defs: Node = json.$defs ?? {};
  const deref = (n: Node): Node => (n && typeof n.$ref === 'string' ? defs[n.$ref.split('/').pop()!] : n);
  const items = deref(json.properties.navigation.items);
  return (items.anyOf ?? items.oneOf ?? []).map(deref);
}

const members = navigationMembers();
const children = navigationRow()?.fields ?? [];
const byField = new Map(children.map((c) => [c.field, c]));

/** Every key any member declares, with the members that declare it. */
const keyMembers = new Map<string, Node[]>();
for (const m of members) {
  for (const k of Object.keys(m.properties ?? {})) keyMembers.set(k, [...(keyMembers.get(k) ?? []), m]);
}

describe('#41504 — app form · navigation row children', () => {
  it('controls: the union has its ten members and the row is a repeater', () => {
    expect(members.map((m) => m.properties?.type?.const).sort()).toEqual(
      ['action', 'component', 'dashboard', 'doc', 'group', 'object', 'page', 'report', 'separator', 'url'],
    );
    expect(navigationRow()?.type).toBe('repeater');
    expect(keyMembers.size).toBeGreaterThan(25);
  });

  it('declares one child for every property of every member, and none for a key no member has', () => {
    const declared = children.map((c) => c.field);
    expect(new Set(declared).size, 'a child is declared twice').toBe(declared.length);
    expect([...declared].sort()).toEqual([...keyMembers.keys()].sort());
  });

  it("labels each child with its members' schema title, and gives each curated help", () => {
    for (const [key, ms] of keyMembers) {
      const child = byField.get(key)!;
      const titles = new Set(ms.map((m) => m.properties[key]?.title));
      expect(titles.size, `${key}: members disagree on the title`).toBe(1);
      expect(child.label, key).toBe([...titles][0]);
      expect(typeof child.helpText === 'string' && child.helpText.length > 0, `${key} has no helpText`).toBe(true);
      // No `type`: each input keeps its schema-derived widget.
      expect(child.type, `${key} declares a type`).toBeUndefined();
    }
  });

  it('marks a child required only where every member that has it requires it', () => {
    // `id`: required on nine members, optional on a separator — marked.
    // `children`: required on a group, optional on an object entry — unmarked.
    const APPROXIMATED = new Map([['id', true], ['children', false]]);
    for (const [key, ms] of keyMembers) {
      const requiredBy = ms.filter((m) => (m.required ?? []).includes(key)).length;
      const expected = APPROXIMATED.has(key) ? APPROXIMATED.get(key) : requiredBy === ms.length;
      expect(Boolean(byField.get(key)?.required), key).toBe(expected);
    }
    // The approximations are still approximations: each members split really exists.
    for (const key of APPROXIMATED.keys()) {
      const ms = keyMembers.get(key)!;
      const requiredBy = ms.filter((m) => (m.required ?? []).includes(key)).length;
      expect(requiredBy > 0 && requiredBy < ms.length, `${key} is no longer split across members`).toBe(true);
    }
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
