// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** Each finding of a `409 DESTRUCTIVE_CHANGE`, as the author reads it. */

import { describe, expect, it } from 'vitest';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { destructiveChangeText } from './destructiveChangeText';
import { agreedTo } from './objectSaveConfirm';

await loadStudioCatalogue('zh');

const stored = {
  name: 'x_contract',
  label: '合同',
  fields: { deposit: { type: 'currency', label: '押金' }, note: { type: 'text', label: '备注' } },
};
const sent = { ...stored, fields: { note: { type: 'number', label: '说明' } } };
const RAW = "Field 'deposit' removed — `os migrate` (ADR-0144 D2, `engine.ts`).";
const text = (code: string, field?: string, more: object = {}, locale = 'zh-CN') =>
  destructiveChangeText({ code, ...(field ? { field } : {}), message: RAW, ...more }, stored, sent, locale);

/** Every code `DestructiveChangeIssueSchema.code` declares. */
const CODES = [
  'field_removed', 'field_type_change', 'field_required_no_default', 'currency_mode_to_record',
  'currency_field_repointed', 'home_amount_rate_source_changed', 'unit_code_field_declared', 'unit_mode_to_record',
  'unique_over_duplicates',
];

describe('destructiveChangeText', () => {
  it('every declared code has a sentence of its own, naming the field by label and quoting no raw text', () => {
    for (const locale of ['zh-CN', 'en']) {
      const said = CODES.map((code) => text(code, 'note', {}, locale));
      expect(new Set(said).size, locale).toBe(CODES.length);
      for (const s of said) {
        expect(s).toContain('说明');
        expect(s).not.toMatch(/engine\.|ADR|os migrate|\{|undefined/);
      }
    }
  });

  it('a removed field is named by the label it had, a retype by both type names', () => {
    expect(text('field_removed', 'deposit')).toBe('删除字段「押金」：所有记录上不再显示这个字段的值，除非再加回 API 名称相同的字段。');
    expect(text('field_type_change', 'note')).toBe('字段「说明」从单行文本改成数字：已存的值可能不符合新类型。');
  });

  it('what still shows the field is named after the loss', () => {
    const stillShownBy = [
      { type: 'view', name: 'all', where: ['config.columns[1]'] },
      { type: 'object', name: 'x_contract', where: ['highlightFields[0]'] },
      { type: 'dashboard', name: 'money', where: ['widgets[0]'], via: 'metrics' },
    ];
    expect(text('field_removed', 'deposit', { stillShownBy })).toContain(
      '列表视图「all」、对象「合同」、仪表盘「money」还在使用它，保存不会修改这些内容。',
    );
  });

  it('a code this page does not know, and a finding about no field, read as the general sentence', () => {
    expect(text('future_code', 'note')).toBe('字段「说明」的改动会影响已有的数据。');
    expect(text('future_code')).toBe('这个对象的改动会影响已有的数据。');
    expect(text('unique_over_duplicates')).not.toBe(text('future_code'));
  });
});

describe('agreedTo', () => {
  const removed = { code: 'field_removed', field: 'deposit', message: RAW };
  const shown = { ...removed, stillShownBy: [{ type: 'view', name: 'all', where: ['columns[0]'] }] };
  const change = [{ kind: 'removed' as const, field: 'deposit', text: '' }];

  it('covers a removal the delete dialog confirmed, with every item it named', () => {
    expect(agreedTo([removed], change, new Map([['deposit', []]]))).toBe(true);
    expect(agreedTo([shown], change, new Map([['deposit', [{ type: 'view', name: 'all' }]]]))).toBe(true);
  });

  it('does not cover an item the author was not told of, another kind of loss, or an empty refusal', () => {
    expect(agreedTo([shown], change, new Map([['deposit', null]]))).toBe(false);
    expect(agreedTo([removed, { code: 'field_required_no_default', field: 'note', message: RAW }], change, new Map([['deposit', []]]))).toBe(false);
    expect(agreedTo([{ ...removed, field: 'note' }], change, new Map())).toBe(false);
    expect(agreedTo([], change, new Map())).toBe(false);
  });
});
