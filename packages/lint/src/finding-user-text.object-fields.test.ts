// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences an object save is refused with: a formula, rule or
 * condition that reads a field the object does not have
 * (`validate-expressions.user-text.ts`), and a field saved without the setting
 * it works by (`validate-functional-completeness.user-text.ts`). Each is
 * rendered from the publish door's REAL findings in every platform locale.
 */

import { describe, it, expect } from 'vitest';
import {
  FIELD_CHOICE_WITHOUT_OPTIONS,
  FIELD_FORMULA_WITHOUT_EXPRESSION,
  FIELD_RELATIONSHIP_WITHOUT_REFERENCE,
  FIELD_SUMMARY_WITHOUT_OPERATIONS,
} from '@objectstack/spec/kernel';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { EXPRESSION_INVALID } from './validate-expressions.js';
import { validateFunctionalCompleteness } from './validate-functional-completeness.js';

type AnyRec = Record<string, unknown>;

const FIELD_RULES = [
  FIELD_FORMULA_WITHOUT_EXPRESSION,
  FIELD_SUMMARY_WITHOUT_OPERATIONS,
  FIELD_RELATIONSHIP_WITHOUT_REFERENCE,
  FIELD_CHOICE_WITHOUT_OPTIONS,
] as const;

const contract = (fields: AnyRec, over: AnyRec = {}): AnyRec => ({
  name: 'x_contract',
  label: '合同',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: '名称' }, ...fields },
  ...over,
});

const refusals = (item: AnyRec) =>
  runRuntimeAuthoringRules({ type: 'object', item, context: { objects: [] } }).errors.filter((f) => f.rule === EXPRESSION_INVALID);

describe('object-save refusals · catalogs', () => {
  it('every rule has a sentence in every platform locale, in the merged catalog', () => {
    for (const rule of [EXPRESSION_INVALID, ...FIELD_RULES]) {
      expect(Object.keys(FINDING_USER_TEXT_CATALOG[rule] ?? {}).sort(), rule).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    }
  });
});

describe('object-save refusals · an expression that reads a missing field', () => {
  const READS = [
    {
      label: 'a formula',
      item: contract({ total: { type: 'formula', label: '押金含税', expression: 'record.deposit * 1.06' } }),
      path: 'objects.x_contract.fields.total.expression',
    },
    {
      label: 'a field condition',
      item: contract({ note: { type: 'text', label: '备注', visibleWhen: "record.deposit == '1'" } }),
      path: 'objects.x_contract.fields.note.visibleWhen',
    },
    {
      label: 'a validation rule',
      item: contract({}, {
        validations: [{ name: 'r', type: 'script', condition: 'record.deposit != null', message: 'm', events: ['update'] }],
      }),
      path: 'objects.x_contract.validations[0].condition',
    },
  ];

  for (const { label, item, path } of READS) {
    it(`${label}: the refusal names the field and the object's label in every locale, on its key path`, () => {
      const [finding, ...rest] = refusals(item);
      expect(rest).toEqual([]);
      expect(finding).toMatchObject({ path, userTextParams: { field: 'deposit', object: '合同' } });
      for (const tag of PLATFORM_LOCALE_TAGS) {
        const text = findingUserMessage(finding!, [tag]);
        expect(text, tag).toContain('deposit');
        expect(text, tag).toContain('合同');
        expect(text, tag).not.toContain('undefined');
      }
      expect(findingUserMessage(finding!, ['zh-CN'])).toBe(
        '表达式用到了字段“deposit”，但对象“合同”没有这个字段。请改用该对象已有的字段，或从表达式中去掉它。',
      );
    });
  }

  it('an object without a label is named by its API name', () => {
    const { label: _label, ...unlabelled } = contract({ total: { type: 'formula', label: 'T', expression: 'record.deposit' } });
    expect(refusals(unlabelled)[0]!.userTextParams).toEqual({ field: 'deposit', object: 'x_contract' });
  });

  it('CONTROL — every other refusal of the pass carries no params, and so no sentence', () => {
    const [finding] = refusals(contract({ total: { type: 'formula', label: 'T', expression: 'sqrt(1)' } }));
    expect(finding!.userTextParams).toBeUndefined();
    expect(findingUserMessage(finding!, ['zh-CN'])).toBeUndefined();
  });
});

describe('object-save refusals · a field without the setting it works by', () => {
  const FIELDS: Record<(typeof FIELD_RULES)[number], AnyRec> = {
    [FIELD_FORMULA_WITHOUT_EXPRESSION]: { type: 'formula', label: '合计' },
    [FIELD_SUMMARY_WITHOUT_OPERATIONS]: { type: 'summary', label: '合计' },
    [FIELD_RELATIONSHIP_WITHOUT_REFERENCE]: { type: 'lookup', label: '合计' },
    [FIELD_CHOICE_WITHOUT_OPTIONS]: { type: 'select', label: '合计' },
  };

  for (const rule of FIELD_RULES) {
    it(`${rule}: names the field and the object by label, and quotes no source`, () => {
      const finding = validateFunctionalCompleteness({ objects: [contract({ x_total: FIELDS[rule] })] }).find((f) => f.rule === rule);
      expect(finding?.userTextParams).toEqual({ object: '合同', field: '合计' });
      for (const tag of PLATFORM_LOCALE_TAGS) {
        const text = findingUserMessage(finding!, [tag])!;
        expect(text, tag).toContain('合同');
        expect(text, tag).toContain('合计');
        expect(text, tag).not.toMatch(/undefined|\.ts\b|packages\//);
      }
    });
  }
});
