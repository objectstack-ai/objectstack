// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What reads a field, looked up before its delete is asked about: the real
 * judges over served lists, so a place counts because the platform reads the
 * field there and not because this suite says so.
 */

import { describe, expect, it, vi } from 'vitest';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { fieldRemovalImpact } from './fieldRemovalImpact';
// The source reaches a dynamic import of it: its first load is paid at collection (`check:test-source-alias`).
import '@objectstack/lint';

await loadStudioCatalogue('zh');

type Rec = Record<string, unknown>;

const contract = (over: Rec = {}): Rec => ({
  name: 'x_contract',
  label: '合同',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: '名称' },
    deposit: { type: 'number', label: '押金' },
    deposit_note: { type: 'text', label: '押金备注' },
  },
  ...over,
});
const withFields = (fields: Rec, over: Rec = {}) => contract({ fields: { ...(contract().fields as Rec), ...fields }, ...over });

const impactOf = (draft: Rec, served: Record<string, unknown[]> = {}, field = 'deposit') =>
  fieldRemovalImpact(draft, field, async (type) => served[type] ?? [], 'zh-CN');
const texts = (readers: ReadonlyArray<{ text: string }>) => readers.map((r) => r.text);

describe('fieldRemovalImpact · what the server would refuse the object for', () => {
  it('a formula, a field condition, a validation rule and an action that read it are each named by label', async () => {
    const draft = withFields(
      {
        total: { type: 'formula', label: '押金含税', expression: 'record.deposit * 1.06' },
        remark: { type: 'text', label: '备注', visibleWhen: 'record.deposit > 0' },
      },
      {
        validations: [{ name: 'deposit_set', label: '押金必填', type: 'script', condition: 'record.deposit == null', message: '请填写押金' }],
        actions: [{ name: 'refund', label: '退押金', type: 'url', target: 'https://example.com', visible: 'record.deposit > 0', locations: ['record_header'] }],
      },
    );
    const { blockers } = await impactOf(draft);
    expect(texts(blockers).sort()).toEqual(
      ['字段「押金含税」的「公式 (CEL)」', '字段「备注」的「可见条件」', '校验规则「押金必填」', '动作「退押金」'].sort(),
    );
  });

  it('a formula on another object that reads it through a lookup is named with that object', async () => {
    const payment = {
      name: 'x_payment', label: '付款', sharingModel: 'private',
      fields: {
        contract: { type: 'lookup', label: '合同', reference: 'x_contract', required: true },
        held: { type: 'formula', label: '合同押金', expression: 'record.contract.deposit' },
      },
    };
    const { blockers } = await impactOf(contract(), { object: [contract(), payment] });
    expect(texts(blockers)).toEqual(['对象「付款」的字段「合同押金」的「公式 (CEL)」']);
  });

  it('a field nothing reads has no blocker and no use, although another field’s name begins with its name', async () => {
    const draft = withFields({ copy: { type: 'formula', label: '抄写', expression: 'record.deposit_note' } });
    expect(await impactOf(draft)).toEqual({ blockers: [], uses: [] });
  });

  it('a fault the object already has is not blamed on the delete', async () => {
    const draft = withFields({ broken: { type: 'formula', label: '坏公式', expression: 'record.gone * 2' } });
    expect((await impactOf(draft)).blockers).toEqual([]);
  });

  it('fields authored as a list are judged as fields keyed by name are', async () => {
    const draft = contract({
      fields: [
        { name: 'deposit', type: 'number', label: '押金' },
        { name: 'name', type: 'text', label: '名称' },
        { name: 'total', type: 'formula', label: '押金含税', expression: 'record.deposit * 1.06' },
        { name: 'broken', type: 'formula', label: '坏公式', expression: 'record.gone * 2' },
      ],
    });
    expect(texts((await impactOf(draft)).blockers)).toEqual(['字段「押金含税」的「公式 (CEL)」']);
  });
});

describe('fieldRemovalImpact · what keeps working without it, minus the field', () => {
  it('a list view, a form, a flow step and a dashboard fed by a dataset are uses, not blockers', async () => {
    const { blockers, uses } = await impactOf(contract(), {
      object: [contract()],
      view: [{ item: { name: 'x_contract.all', label: '所有合同', objectName: 'x_contract', viewKind: 'list', config: { type: 'grid', columns: ['name', 'deposit'] } } }],
      form: [{ name: 'contract_form', label: '合同表单', object: 'x_contract', type: 'simple', sections: [{ fields: ['name', 'deposit'] }] }],
      flow: [{
        name: 'reset_deposit', label: '清空押金', type: 'autolaunched', status: 'active',
        nodes: [
          { id: 's', type: 'start', label: 'S' },
          { id: 'u', type: 'update_record', label: 'U', config: { objectName: 'x_contract', filter: { id: '1' }, fields: { deposit: 0 } } },
          { id: 'e', type: 'end', label: 'E' },
        ],
        edges: [{ id: 'a', source: 's', target: 'u' }, { id: 'b', source: 'u', target: 'e' }],
      }],
      dataset: [{ name: 'contract_metrics', label: '合同指标', object: 'x_contract', dimensions: [], measures: [{ name: 'deposits', label: '押金合计', aggregate: 'sum', field: 'deposit' }] }],
      dashboard: [{ name: 'money', label: '资金', widgets: [{ id: 'w', type: 'metric', title: 'T', dataset: 'contract_metrics', values: ['deposits'], layout: { x: 0, y: 0, w: 3, h: 2 } }] }],
    });
    expect(blockers).toEqual([]);
    expect(texts(uses).sort()).toEqual(
      ['列表视图「所有合同」', '表单「合同表单」', '流程「清空押金」', '数据集「合同指标」', '仪表盘「资金」'].sort(),
    );
    // The names a refused save's `stillShownBy` spells the same items by.
    expect(uses).toContainEqual({ type: 'view', name: 'x_contract.all', text: '列表视图「所有合同」' });
    expect(uses).toContainEqual({ type: 'form', name: 'contract_form', text: '表单「合同表单」' });
  });
});

describe('fieldRemovalImpact · code, whose parsers do not load in a browser', () => {
  const js = (source: string) => ({ language: 'js', source });
  const hook = (name: string, object: string, source: string): Rec =>
    ({ name, label: name, object, events: ['beforeInsert'], body: js(source) });

  it('a hook, an action and a React page whose code names the field are uses, and the judges are given no code', async () => {
    const lint = await import('@objectstack/lint');
    const given: string[] = [];
    for (const rule of lint.REFERENCE_INTEGRITY_RULES) {
      const run = rule.run;
      vi.spyOn(rule, 'run').mockImplementation((stack, options) => {
        given.push(JSON.stringify(stack));
        return run(stack, options);
      });
    }
    const draft = contract({
      actions: [{ name: 'refund', label: '退押金', type: 'script', body: js('ctx.record.deposit = 0; /*CODE*/') }],
    });
    const { blockers, uses } = await impactOf(draft, {
      object: [draft],
      hook: [
        hook('own', 'x_contract', 'ctx.input.deposit = 1; /*CODE*/'),
        hook('other_field', 'x_contract', 'ctx.input.deposit_note = 1; /*CODE*/'),
        hook('same_name_elsewhere', 'x_other', 'ctx.input.deposit = 1; /*CODE*/'),
        hook('writes_across', 'x_other', "ctx.api.object('x_contract').update({ deposit: 1 }); /*CODE*/"),
      ],
      page: [{ name: 'board', label: '看板', kind: 'react', source: "const o = 'x_contract', f = 'deposit'; /*CODE*/" }],
    });
    vi.restoreAllMocks();
    expect(blockers).toEqual([]);
    expect(texts(uses).sort()).toEqual(['动作「退押金」', '钩子「own」', '钩子「writes_across」', '页面「看板」'].sort());
    expect(given.length).toBeGreaterThan(0);
    expect(given.filter((stack) => stack.includes('CODE'))).toEqual([]);
  });
});

it('a list that cannot be read is an error, never "nothing uses it"', async () => {
  const list = vi.fn(async (type: string) => {
    if (type === 'flow') throw new Error('503');
    return [];
  });
  await expect(fieldRemovalImpact(contract(), 'deposit', list, 'zh-CN')).rejects.toThrow('503');
});
