// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `isTemplateReadableName` answers what the hole itself does: each name below is
 * bound in a scope the way a flow binds it (a dotted name through its nested
 * value) and read back through `templateEngine`, so the predicate cannot drift
 * from the engine it is derived from.
 */

import { describe, expect, it } from 'vitest';
import { exampleTemplateReadableName, isTemplateReadableName, templateEngine, toTemplateReadableName } from './index';

const READABLE = ['amount', 'totalAmount', '_a', '1a', '1', 'a$b', 'a.b', 'a.1', 'record.x', 'class', 'in', 'true'];
const UNREADABLE = [
  '', ' ', '金额', 'a b', ' a', 'a ', 'a-b', 'a..b', '.a', 'a.', 'a[0]', 'ａｍｔ', 'é', 'a|b', 'a}b', 'x.金额', 'a\tb', 'a\n',
];

/** What `{{ name }}` renders with the value bound under `name`. */
function holeReads(name: string): boolean {
  const extra: Record<string, unknown> = { [name]: 'VALUE' };
  if (name.includes('.')) {
    const keys = name.split('.');
    const last = keys.pop()!;
    let at = extra;
    for (const key of keys) at = (at[key] ??= {}) as Record<string, unknown>;
    at[last] = 'VALUE';
  }
  const out = templateEngine.evaluate({ dialect: 'template', source: `{{${name}}}` }, { extra });
  return out.ok && out.value === 'VALUE';
}

describe('isTemplateReadableName', () => {
  it.each(READABLE)('%j is readable, and the hole reads it', (name) => {
    expect(isTemplateReadableName(name)).toBe(true);
    expect(holeReads(name)).toBe(true);
  });

  it.each(UNREADABLE)('%j is not readable', (name) => {
    expect(isTemplateReadableName(name)).toBe(false);
  });

  // The hole trims its path, so ` a` reads `a`: another variable, not this one.
  it.each(UNREADABLE.filter((n) => n.trim() === n && n !== ''))('the hole does not read %j either', (name) => {
    // `a..b`, `.a`, `a.` and `a[0]` are read as another key; with only the
    // written key bound, that reading finds nothing.
    const out = templateEngine.evaluate({ dialect: 'template', source: `{{${name}}}` }, { extra: { [name]: 'VALUE' } });
    expect(out.ok && out.value === 'VALUE').toBe(false);
  });
});

describe('toTemplateReadableName', () => {
  it.each([
    ['a b', 'a_b'],
    ['订单 total', '_total'],
    ['金额', ''],
    ['TotalAmount', 'TotalAmount'],
    ['2nd item', 'nd_item'],
    ['a-b', 'ab'],
    ['a\u3000b\tc', 'a_b_c'],
    ['ａｍｔ1', ''],
    ['', ''],
  ])('%j makes %j', (raw, name) => {
    expect(toTemplateReadableName(raw)).toBe(name);
  });

  it('answers nothing, or a name the hole reads, for every text', () => {
    for (const raw of [...READABLE, ...UNREADABLE, '1 2 3', '$x', '__', '9_9']) {
      const name = toTemplateReadableName(raw);
      if (name !== '') expect(isTemplateReadableName(name), `${JSON.stringify(raw)} → ${name}`).toBe(true);
      expect(toTemplateReadableName(name)).toBe(name);
      const dotted = toTemplateReadableName(raw, { dotted: true });
      if (dotted !== '') expect(isTemplateReadableName(dotted), `${JSON.stringify(raw)} → ${dotted}`).toBe(true);
      expect(toTemplateReadableName(dotted, { dotted: true })).toBe(dotted);
    }
  });

  it.each([
    ['cfg.mode', 'cfg.mode'],
    ['items.0.name', 'items.0.name'],
    ['cfg.a b', 'cfg.a_b'],
    ['cfg.金额', 'cfg'],
    ['.a..b.', 'a.b'],
    ['1.a', 'a'],
    ['a[0]', 'a0'],
    ['...', ''],
  ])('with dots, %j makes %j', (raw, name) => {
    expect(toTemplateReadableName(raw, { dotted: true })).toBe(name);
  });
});

describe('exampleTemplateReadableName', () => {
  it.each([
    ['a b', undefined, 'a_b'],
    ['金额', undefined, 'total_amount'],
    ['金 额', undefined, 'total_amount'],
    ['金 额.金 额', { dotted: true }, 'total_amount'],
    ['cfg.a b', { dotted: true }, 'cfg.a_b'],
  ])('%j with %j gives %j', (raw, options, name) => {
    expect(exampleTemplateReadableName(raw, options)).toBe(name);
  });
});
