// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47366 — a refused object save reads in the author's language:
 * the rule's own sentence where it sent one, the place alone where it did not,
 * and the raw refusal (paths, engine source) only under Developer details. A
 * formula field with no formula is held before anything is sent.
 */

import { describe, expect, it } from 'vitest';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { objectHeldEdit, objectSaveRefusal, publishRefusal } from './metadataError';

await loadStudioCatalogue('zh');

const OBJECT = {
  name: 'x_contract',
  label: '合同',
  fields: {
    name: { type: 'text', label: '名称' },
    total: { type: 'formula', label: '押金含税', expression: 'record.deposit * 1.06' },
  },
  validations: [{ name: 'deposit_set', label: '押金必填', type: 'script', condition: 'record.deposit == null', message: 'm' }],
};
const RAW = "references unknown field `deposit` on 'x_contract' (`engine.ts` — `if (def?.type === 'formula')`)";
const SAID = '表达式用到了字段“deposit”，但对象“合同”没有这个字段。请改用该对象已有的字段，或从表达式中去掉它。';
const issue = (path: string, more: object = {}) => ({ path, message: RAW, rule: 'expression-invalid', ...more });
const publish = (issues: ReturnType<typeof issue>[], locale = 'zh-CN') =>
  publishRefusal({ type: 'object', name: 'x_contract', error: RAW, issues }, 'object', OBJECT, locale);

describe('a refused object publish (objectstack#47366)', () => {
  it('says the rule’s own sentence on the field it is about, with the raw text under details', () => {
    const refusal = publish([issue('objects.x_contract.fields.total.expression', { userMessage: SAID })]);
    expect(refusal).toEqual({
      message: `未发布。请检查字段「押金含税」 —— ${SAID}`,
      target: { kind: 'field', id: 'total' },
      input: '公式 (CEL)',
      detail: `• objects.x_contract.fields.total.expression — ${RAW}`,
    });
  });

  it('places a validation rule’s refusal on that rule', () => {
    const refusal = publish([issue('objects.x_contract.validations[0].condition', { userMessage: SAID })]);
    expect(refusal.message).toBe(`未发布。请检查规则「押金必填」 —— ${SAID}`);
    expect(refusal.target).toEqual({ kind: 'rule', id: 'deposit_set' });
  });

  it('an issue nothing places still says its sentence, and how many more there are', () => {
    const refusal = publish([issue('objects.x_contract.somewhere', { userMessage: SAID }), issue('objects.x_contract.else')]);
    expect(refusal.message).toBe(`未发布：${SAID} （另有 1 处，见详情）`);
    expect(refusal.target).toBeUndefined();
  });

  it('a rule with no sentence of its own names the place, never its source quote, in any language', () => {
    for (const locale of ['zh-CN', 'en']) {
      const published = publish([issue('objects.x_contract.fields.total.expression')], locale);
      const saved = objectSaveRefusal(
        Object.assign(new Error(RAW), { status: 422, issues: [issue('fields.total.expression')] }), OBJECT, locale);
      for (const refusal of [published, saved]) {
        expect(refusal.message).toContain('押金含税');
        expect(refusal.message).not.toContain('engine.ts');
        expect(refusal.detail).toContain(RAW);
      }
    }
  });
});

describe('a formula field with no formula is held (objectstack#47366)', () => {
  const held = (def: object) => objectHeldEdit({ ...OBJECT, fields: { ...OBJECT.fields, sum: { type: 'formula', label: '合计', ...def } } }, 'zh-CN');

  it.each([['no expression', {}], ['a blank one', { expression: '  ' }], ['a blank envelope', { expression: { dialect: 'cel', source: '' } }]])(
    '%s: names the field and the input, and opens it',
    (_case, def) => {
      expect(held(def)).toEqual({
        clause: '字段「合计」的「公式 (CEL)」需要填写',
        target: { kind: 'field', id: 'sum' },
        input: '公式 (CEL)',
      });
    },
  );

  it('CONTROL — a written formula is sent', () => {
    expect(held({ expression: 'record.name' })).toBeNull();
    expect(held({ expression: { dialect: 'cel', source: 'record.name' } })).toBeNull();
  });
});
