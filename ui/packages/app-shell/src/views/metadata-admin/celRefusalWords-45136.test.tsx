// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45136 — a refused formula explains itself in the designer's
 * language.
 *
 * Each case drives the REAL engine and reads what the author sees: Chinese in a
 * zh console, and the engine's sentence, byte for byte, in an English one.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { validateExpression } from '@objectstack/formula';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import STUDIO_ZH from '../../../../i18n/src/namespaces/studio/zh';
// Loaded lazily by the source; paid here, outside any case's clocked window.
import '@object-ui/core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';

import { t, translateSchemaIssue } from './i18n';
import { CelPredicateField, type CelPredicateFieldProps } from './CelPredicateField';
import { lintCelPredicate, __setCelFormulaLoader } from './celAuthoring';
import { celRefusalRows, celRefusalText } from './celRefusalWords';
import { validateMetadataDraft } from './clientValidation';
import { validateExpressionClient } from './inspectors/expression-validate';
import { FlowNodeConfigField } from './inspectors/FlowNodeConfigField';
import { fieldsForNodeType } from './inspectors/flow-node-config';
import { DraftVerdictBodyContext, DraftVerdictContext } from './draftVerdict';

await loadStudioCatalogue('zh');

afterEach(() => {
  cleanup();
  __setCelFormulaLoader(undefined);
});

const FIELDS = ['name', 'status', 'amount', 'labels'];
const FIELD_DEFS = [
  { name: 'name', type: 'text' },
  { name: 'status', type: 'text' },
  { name: 'amount', type: 'number' },
  { name: 'labels', type: 'multiselect' },
];
const LOCALE = { en: 'en-US', zh: 'zh-CN' } as const;

function editor(lang: keyof typeof LOCALE, value: string, props: Partial<CelPredicateFieldProps> = {}) {
  return (
    <CelPredicateField
      value={value}
      onChange={() => {}}
      label="CEL"
      objectName="account"
      fieldNames={FIELDS}
      fieldDefs={FIELD_DEFS}
      scope="record"
      t={(k) => t(k, LOCALE[lang])}
      {...props}
    />
  );
}

/** What the author reads under the editor, once the lint has answered. */
async function findings(): Promise<string> {
  const list = await waitFor(() => {
    const items = document.querySelectorAll('ul[aria-live="polite"] li');
    expect(items.length).toBe(1);
    return items[0];
  }, { timeout: 5000 });
  return list.textContent ?? '';
}

/** [what is typed, the engine's code, what the Chinese line says, how the editor is mounted] */
const CASES: Array<[string, string, string, Partial<CelPredicateFieldProps>]> = [
  ['record.statu == "x"', 'unknown-field', '对象“account”没有字段“statu”。是否想用“status”？', {}],
  ['record.zzzzzzzz == "x"', 'unknown-field', '对象“account”没有字段“zzzzzzzz”。', {}],
  ['record.zzzzzzzz == "x"', 'unknown-field', '没有字段“zzzzzzzz”。', { objectName: undefined }],
  ['record.statu + "x"', 'unknown-field', '对象“account”没有字段“statu”。是否想用“status”？', { role: 'value' }],
  ['amount * 2', 'bare-reference', '不能直接写“amount”：这里要通过 record 读取记录的字段，请写成 record.amount。', { role: 'value' }],
  ['isBlnk(record.name)', 'cel-unknown-function', '这里没有可以这样调用的“isBlnk”函数。是否想用“isBlank”？', {}],
  [
    'frobnicate(record.name)',
    'cel-unknown-function',
    '这里没有可以这样调用的“frobnicate”函数。请换用平台提供的函数，或先把结果存到一个字段里，再引用该字段。',
    {},
  ],
  ['record.name.upper()', 'cel-method-call', '“upper”不能写在点号后面调用，请写成 upper(record.name)。', { role: 'value' }],
  [
    '(record.name + "x").upper()',
    'cel-method-call',
    '“upper”不能写在点号后面调用，请把点号前面的内容放进括号，写成 upper(…)。',
    { role: 'value' },
  ],
  ['statu == "x"', 'field-near-miss', '对象“account”没有字段“statu”。是否想用“status”？如果“statu”是流程变量，可以忽略这条提示。', { scope: 'flattened' }],
];

describe('a refusal reads in the designer language (objectstack#45136)', () => {
  it.each(CASES)('%s (%s): Chinese in a zh console', async (source, code, words, props) => {
    const verdict = validateExpression(props.role ?? 'predicate', source, {
      objectName: 'objectName' in props ? props.objectName : 'account',
      fields: FIELDS,
      scope: props.scope ?? 'record',
    });
    expect([...verdict.errors, ...verdict.warnings].map((e) => e.code)).toEqual([code]);
    render(editor('zh', source, props));
    expect(await findings()).toBe(words);
  });

  it.each(CASES)('%s (%s): the engine sentence, unchanged, in an English console', async (source, _code, _words, props) => {
    const verdict = validateExpression(props.role ?? 'predicate', source, {
      objectName: 'objectName' in props ? props.objectName : 'account',
      fields: FIELDS,
      scope: props.scope ?? 'record',
    });
    render(editor('en', source, props));
    expect(await findings()).toBe([...verdict.errors, ...verdict.warnings][0].message);
  });

  it('a list field compared with one value names the rewrite', async () => {
    const [issue] = await lintCelPredicate("record.labels == 'a'", { fields: FIELDS, multiValueFields: ['labels'], scope: 'record' });
    render(editor('zh', "record.labels == 'a'"));
    const text = await findings();
    expect(text).toMatch(/^“record\.labels”是多值字段，用 == 与单个值比较，结果永远是 false。请写成 .*"a" in record\.labels.*。$/);
    // The rewrite is the engine's own spelling, as the served sentence quotes it.
    expect(issue.message).toContain(/请写成 (.*)。$/.exec(text)![1]);
  });

  it('a value of the wrong type keeps the plain sentence and the engine excerpt', async () => {
    render(editor('zh', "1 + 'a' == 2"));
    const text = await findings();
    expect(text.startsWith(t('engine.celLint.invalidCel', 'zh-CN'))).toBe(true);
    expect(text).toContain('no such overload');
  });

  it.each([
    ['{record.name} == "x"', 'record.name', 'Expected COLON, got RBRACE'],
    // The brace sits in quoted text: the fault is the missing operand.
    [`record.name == '{draft}' &&`, 'draft', 'Unexpected token: EOF'],
  ])('%s: the brace is a guess, so the engine fault stays in the sentence', async (source, ref, fault) => {
    const [error] = validateExpression('predicate', source, { objectName: 'account', fields: FIELDS, scope: 'record' }).errors;
    expect(error.code).toBe('cel-template-brace');
    render(editor('zh', source));
    const text = await findings();
    expect(text).toContain(`如果花括号是用来引用字段的，请去掉花括号，直接写 ${ref}。具体原因：`);
    expect(text).toContain(fault);
    cleanup();
    render(editor('en', source));
    expect(await findings()).toBe(error.message);
  });

  it('a function that exists only after a dot is not said to be missing', async () => {
    render(editor('zh', "split(record.name, ',') == []"));
    expect(await findings()).toContain('这里没有可以这样调用的“split”函数。');
  });

  it('a refusal this console has no words for is shown as served', async () => {
    __setCelFormulaLoader(async () => ({
      validateExpression: () => ({
        ok: false,
        errors: [{ message: 'A new refusal.', code: 'brand-new-code', params: { field: 'x' } }],
        warnings: [],
      }),
    }));
    render(editor('zh', 'x'));
    expect(await findings()).toBe('A new refusal.');
  });

  it('the server naming the same fault does not add its English line under the Chinese one', async () => {
    const source = 'record.statu == "x"';
    const [error] = validateExpression('predicate', source, { objectName: 'account', fields: FIELDS, scope: 'record' }).errors;
    render(
      <DraftVerdictContext.Provider value={{ valid: false, errors: [{ path: 'rule', message: error.message }] }}>
        <DraftVerdictBodyContext.Provider value={{ rule: source }}>
          {editor('zh', source, { verdictPath: 'rule' })}
        </DraftVerdictBodyContext.Provider>
      </DraftVerdictContext.Provider>,
    );
    await screen.findByText('对象“account”没有字段“statu”。是否想用“status”？', {}, { timeout: 5000 });
    expect(screen.queryByTestId('cel-server-error')).toBeNull();
  });
});

describe('the draft check and the flow inspectors read the same rows (objectstack#45136)', () => {
  const draft = {
    name: 'account',
    label: 'Account',
    fields: {
      status: { type: 'text', label: 'Status', visibleWhen: 'record.statu == "x"' },
      doubled: { type: 'formula', label: 'Doubled', expression: 'record.stats + "x"' },
    },
    validations: [{ type: 'script', name: 'r', message: 'm', condition: 'record.statuz == "x"' }],
  };

  it('the live issue list says a missing field in Chinese, and as served in English', async () => {
    const { issues } = await validateMetadataDraft('object', draft);
    const at = (path: string) => issues.find((i) => i.path === path)!;
    for (const [path, field] of [
      ['fields.status.visibleWhen', 'statu'],
      ['fields.doubled.expression', 'stats'],
      ['validations.0.condition', 'statuz'],
    ]) {
      expect(translateSchemaIssue(at(path), 'zh-CN')).toBe(`对象“account”没有字段“${field}”。是否想用“status”？`);
      expect(translateSchemaIssue(at(path), 'en-US')).toBe(at(path).message);
      expect(at(path).message).toContain(`unknown field \`${field}\``);
    }
  });

  it('a flow condition says a missing function and a syntax fault in Chinese, and as served in English', () => {
    const served = (source: string) => validateExpression('predicate', source).errors[0].message;
    expect(validateExpressionClient('predicate', 'isBlnk(name)', 'zh-CN')?.message).toBe('这里没有可以这样调用的“isBlnk”函数。是否想用“isBlank”？');
    expect(validateExpressionClient('predicate', 'isBlnk(name)', 'en-US')?.message).toBe(served('isBlnk(name)'));
    const fault = validateExpressionClient('predicate', 'record.name ==', 'zh-CN')!;
    expect(fault.message).toMatch(/^这个表达式无法计算/);
    expect(fault.message).toContain('Unexpected token: EOF');
    expect(fault.served).toBe(served('record.name =='));
    expect(validateExpressionClient('predicate', 'record.name ==', 'en-US')?.message).toBe(served('record.name =='));
  });
});

describe('a refused start condition the server refuses too (objectstack#45136)', () => {
  it.each(['zh-CN', 'en-US'])('%s: one line, not the finding and the served sentence of the same fault', (locale) => {
    const source = 'isBlnk(record.name)';
    const served = `expression-invalid: ${validateExpression('predicate', source).errors[0].message}`;
    const node = { id: 'start', type: 'start', config: { condition: source } };
    const draft = { name: 'f', nodes: [node] };
    const field = fieldsForNodeType('start').find((f) => f.id === 'condition')!;
    render(
      <DraftVerdictContext.Provider
        value={{ valid: false, errors: [{ path: `nodes.0.${field.path.join('.')}`, message: served }] }}
      >
        <DraftVerdictBodyContext.Provider value={draft}>
          <FlowNodeConfigField field={field} value={source} onCommit={() => {}} locale={locale} context={{ draft, node }} />
        </DraftVerdictBodyContext.Provider>
      </DraftVerdictContext.Provider>,
    );
    expect(screen.getAllByRole('alert').map((e) => e.textContent)).toEqual([served]);
  });
});

describe('the rows (objectstack#45136)', () => {
  it('every row of the family is read by a refusal, and leaves no hole open', () => {
    const lookup = (key: string) => STUDIO_ZH[key];
    const read = new Set<string>();
    const p = {
      field: 'f', name: 'n', suggestion: 's', objectName: 'o', receiver: 'r', ref: 'b',
      reference: 'e', operator: '==', operand: 'x', answer: 'false', rewrite: 'w', detail: 'd',
      reads: [{ reference: 'e', nullTest: 't' }, { reference: 'e', plain: 'a', guarded: 'g', defaulted: 'd' }, { reference: 'e', unresolvedReference: 'u' }, { reference: 'e', filterComparison: 'c' }],
    };
    for (const code of [...new Set(CASES.map((c) => c[1])), 'cel-template-brace', 'list-equality', 'cel-optional-read', 'invalid-cel']) {
      for (const drop of [[], ['suggestion'], ['objectName'], ['receiver']]) {
        const params = Object.fromEntries(Object.entries(p).filter(([k]) => !drop.includes(k)));
        const rows = celRefusalRows({ code, params });
        if (!rows) continue;
        rows.forEach((r) => read.add(r.key));
        expect(celRefusalText(rows, lookup), code).not.toMatch(/\{\w+\}/);
      }
    }
    expect([...read].sort()).toEqual(Object.keys(STUDIO_ZH).filter((k) => k.startsWith('engine.celRefusal.')).sort());
  });
});
