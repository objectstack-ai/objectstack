// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An operator on an optional read (`record.?a > 1`) is refused with the two
 * spellings that work, and both places that show a refusal say them in the
 * reader's language: the condition field and the flow panels. The verdict is
 * the real engine's. Each spelling shown is taken from the refusal's params,
 * so it is the one the English sentence quotes, letter for letter.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { validateExpression } from '@objectstack/formula';
import { CelPredicateField } from './CelPredicateField';
import { validateExpressionClient } from './inspectors/expression-validate';
import { celRefusalRows, celRefusalText } from './celRefusalWords';
import { t } from './i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
// Loaded here so that no case pays for them while its timeout runs: the field
// imports these three on first use.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@object-ui/core';

await loadStudioCatalogue('zh');

afterEach(cleanup);

type Role = 'predicate' | 'value';
const LOCALE = { en: 'en-US', zh: 'zh-CN' } as const;

/** What the author reads under the condition field, once the lint has answered. */
async function fieldSays(lang: keyof typeof LOCALE, source: string, role: Role = 'predicate'): Promise<string> {
  render(
    <CelPredicateField
      value={source}
      onChange={() => {}}
      label="CEL"
      objectName="account"
      fieldNames={['a', 'b', 't']}
      scope="record"
      role={role}
      t={(k) => t(k, LOCALE[lang])}
    />,
  );
  return waitFor(() => {
    const items = document.querySelectorAll('ul[aria-live="polite"] li');
    expect(items.length).toBe(1);
    return items[0].textContent ?? '';
  }, { timeout: 5000 });
}

/** [what is typed, the role, the spellings the advice names] */
const CASES: Array<[string, Role, string[]]> = [
  ['record.?a > 1', 'predicate', ['has(record.a) && record.a != null && (…)', 'coalesce(record.?a.orValue(null), <default>)']],
  ['record.?a * 2', 'value', ['has(record.a) && record.a != null ? (…) : <default>', 'coalesce(record.?a.orValue(null), <default>)']],
  ['record.?a == null', 'predicate', ['(!has(record.a) || record.a == null)']],
  ['record.?t[0] > 1', 'predicate', ['coalesce(record.?t[0].orValue(null), <default>)']],
  ["record.?a == '{x}'", 'predicate', ['has(record.a) && record.a != null && (…)', 'coalesce(record.?a.orValue(null), <default>)']],
  [
    'record.?a > record.?b',
    'predicate',
    ['has(record.a) && record.a != null && (…)', 'coalesce(record.?a.orValue(null), <default>)', 'has(record.b) && record.b != null && (…)', 'coalesce(record.?b.orValue(null), <default>)'],
  ],
];

describe('the advice for an operator on an optional read', () => {
  it.each(CASES)('%s (%s): the condition field says it in Chinese and in English', async (source, role, spellings) => {
    const { errors } = validateExpression(role, source, { scope: 'record', fields: ['a', 'b', 't'] });
    expect(errors.map((e) => e.code)).toEqual(['cel-optional-read']);

    const zh = await fieldSays('zh', source, role);
    for (const spelling of spellings) expect(zh).toContain(spelling);
    expect(zh).toMatch(/^“record\.\?[at](\[0\])?”是可选读取/);
    expect(zh).not.toContain('no such overload');
    expect(zh).not.toMatch(/\{(reference|operator|plain|guarded|defaulted|nullTest)\}/);
    cleanup();

    expect(await fieldSays('en', source, role)).toBe(errors[0].message);
    // The engine's excerpt keeps its lines, so its mark points at the fault.
    expect(document.querySelector('ul[aria-live="polite"] pre')?.textContent).toBe((errors[0].params as { detail: string }).detail);
    for (const spelling of spellings) expect(errors[0].message).toContain(spelling);
  });

  it.each(CASES.filter(([source, role]) => role === 'predicate' && !source.includes('{')))('%s (%s): a flow panel says it in Chinese and in English', (source, _role, spellings) => {
    const served = validateExpression('predicate', source).errors[0].message;
    const zh = validateExpressionClient('predicate', source, 'zh-CN')!;
    expect(zh.message).toMatch(/^“record/);
    for (const spelling of spellings) expect(zh.message).toContain(spelling);
    expect(zh.served).toBe(served);
    expect(validateExpressionClient('predicate', source, 'en-US')!.message).toBe(served);
  });

  it('any other engine fault keeps the plain sentence and the excerpt', async () => {
    for (const source of ['record.a >', "1 + 'a' == 2", 'record.?a > 1 && record.b >']) {
      const zh = await fieldSays('zh', source);
      expect(zh.startsWith(t('engine.celLint.invalidCel', 'zh-CN')), source).toBe(true);
      cleanup();
      expect((await fieldSays('en', source)).startsWith(t('engine.celLint.invalidCel', 'en-US')), source).toBe(true);
      cleanup();
    }
  });

  /** [the site, the source, what the sentence names, its first words] The two sites where no spelling works (objectstack#47898). */
  it.each([
    ['a reference the site does not resolve', { fieldTypes: { owner: 'lookup' } }, "record.?owner.name == 'x'", 'record.owner', '在这里换别的写法也读不到：record.owner 是引用字段'],
    ['a condition that compiles to a query filter', { filterCompiled: true }, '!record.?a', 'record.<field> == <value>', '这个条件要转换成查询筛选'],
  ] as const)('%s: the Chinese sentence says why, and what to compare', (_site, hint, source, named, why) => {
    const [refusal] = validateExpression('predicate', source, { scope: 'record', ...hint }).errors;
    expect(refusal.code).toBe('cel-optional-read');
    expect(refusal.message).toContain(`\`${named}\``);

    const rows = celRefusalRows(refusal);
    const zh = celRefusalText(rows, (key) => t(key, 'zh-CN'))!;
    expect(zh).toMatch(/^“record\.\?/);
    expect(zh).toContain(why);
    expect(zh).toContain(named);
    expect(zh).not.toMatch(/[{}]|engine\./);
    expect(rows).toHaveLength(2);
  });

  it('a read with neither a spelling nor a reason has no row, so the engine sentence is shown', () => {
    expect(celRefusalRows({ code: 'cel-optional-read', params: { operator: '!', reads: [{ reference: 'record.?a' }] } })).toBeUndefined();
  });
});
