// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `{{ unit | unit }}` prints a unit code as the unit's name. It is a formatter
 * of a declared refusal's sentence only: the caller that renders one hands in
 * the names, and every other template refuses the formatter.
 */

import { describe, expect, it } from 'vitest';
import {
  formatValue,
  judgeHoleFormatter,
  MAIL_TEMPLATE_FORMATTERS,
  TEMPLATE_FORMATTERS,
  templateEngine,
  type UnitNameReader,
} from './template-engine';
import { validateExpression } from './validate';

const NAMES: Record<string, string> = { H87: 'piece', KGM: 'kilogram', BOX_12: 'Box of 12' };
const unitNames: UnitNameReader = (code) => NAMES[code];

const render = (source: string, extra: Record<string, unknown>) =>
  templateEngine.evaluate({ dialect: 'template', source }, { extra, unitNames });

describe('the `unit` formatter of a declared refusal', () => {
  it.each([
    ['a code', 'H87', 'piece'],
    ['a list of codes, in its order', ['KGM', 'H87', 'BOX_12'], 'kilogram, piece, Box of 12'],
    ['a code with no name', 'NO_SUCH', 'NO_SUCH'],
    ['a list with a code that has no name', ['H87', 'NO_SUCH'], 'piece, NO_SUCH'],
    ['a text that is no code', 'H87, KGM', 'H87, KGM'],
    ['nothing', undefined, ''],
    ['an empty list', [], ''],
  ])('prints %s', (_label, value, printed) => {
    expect(render('[{{u | unit}}]', { u: value })).toEqual({ ok: true, value: `[${printed}]` });
  });

  it('leaves every other hole of the sentence as it is', () => {
    expect(render('{{u}} {{u | lower}} {{u | unit}}', { u: 'H87' })).toEqual({ ok: true, value: 'H87 h87 piece' });
  });

  it('is refused, by name, in a template that is not a refusal', () => {
    const rendered = templateEngine.evaluate({ dialect: 'template', source: '{{u | unit}}' }, { extra: { u: 'H87' } });
    expect(rendered).toMatchObject({ ok: false, error: { kind: 'parse' } });
    expect(templateEngine.compile('{{u | unit}}').ok).toBe(false);
    expect(validateExpression('template', '{{u | unit}}').errors).toMatchObject([{ code: 'invalid-template' }]);
    expect(judgeHoleFormatter('{{u | unit}}', 'unit', 'unit', undefined)?.rule).toBe('known-formatter');
    expect(judgeHoleFormatter('{{u | unit}}', 'unit', 'unit', undefined, 'mail')?.rule).toBe('known-formatter');
  });

  it('is on neither public list, and `formatValue` does not know it', () => {
    expect(TEMPLATE_FORMATTERS).not.toContain('unit');
    expect(MAIL_TEMPLATE_FORMATTERS).not.toContain('unit');
    expect(formatValue('unit', 'H87', undefined)).toBeUndefined();
  });

  it('compiles in a refusal, where an unknown formatter, an argument and a second formatter are refused', () => {
    expect(templateEngine.compile('{{u | unit}} {{u | upper}}', 'refusal').ok).toBe(true);
    const compiled = (hole: string) => templateEngine.compile(hole, 'refusal');
    expect(compiled('{{u | shout}}').ok).toBe(false);
    expect(compiled('{{u | unit | upper}}').ok).toBe(false);
    expect(compiled('{{u | unit:short}}').ok).toBe(false);
    expect(judgeHoleFormatter('{{u | unit:short}}', 'unit:short', 'unit', 'short', 'refusal')?.rule).toBe('unit-no-argument');
    // The mail formatters stay out of a refusal.
    expect(judgeHoleFormatter('{{u | option:a.b}}', 'option:a.b', 'option', 'a.b', 'refusal')?.rule).toBe('known-formatter');
    expect(judgeHoleFormatter('{{u | currency:@c}}', 'currency:@c', 'currency', '@c', 'refusal')?.rule).toBe('currency-code-path-mail-only');
  });
});
