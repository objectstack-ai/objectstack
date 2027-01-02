// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45521 — editing a field on its list, as data: what the form
 * starts from, and the difference it stages. Nothing unchanged is staged.
 */

import '@objectstack/spec/kernel'; // paid here, not inside the first case that reads a package
import { beforeEach, describe, expect, it, vi } from 'vitest';

const packages = vi.hoisted(() => ({ listed: new Map<string, object>() }));
vi.mock('./studio-design/packageSummaryRead', () => ({ fetchListedPackageSummaries: async () => packages.listed }));

import { countOptionUses, fieldBaseline, fieldEdit, openFieldForm, readFieldHome, type FieldHome } from './listFieldEdit';

const OPTIONS = [
  { value: 'low', label: 'Low', color: '#111111' },
  { value: 'mid', label: 'Mid' },
  { value: 'old', label: 'Old', visibleWhen: { dialect: 'cel', source: 'false' } },
];
const RISK: FieldHome = { own: true, def: { type: 'select', label: 'Risk', description: 'Weekly', options: OPTIONS, defaultValue: 'low' } };
const AS_STORED = { field: (text: string) => text, option: (_value: string, text: string) => text };
const base = (home: FieldHome = RISK, shown = AS_STORED, language: Parameters<typeof fieldBaseline>[3] = { locale: 'en', source: true }) =>
  fieldBaseline(home, 'risk', shown, language);

describe('objectstack#45521 — what the form starts from', () => {
  it('the field as stored; an option removed earlier is not shown', () => {
    expect(openFieldForm(base(), undefined)).toEqual({
      label: 'Risk',
      description: 'Weekly',
      options: [{ value: 'low', label: 'Low', color: '#111111' }, { value: 'mid', label: 'Mid', color: '' }],
      defaultValue: 'low',
    });
  });

  it('what is staged already, over it', () => {
    const start = base();
    const form = { ...openFieldForm(start, undefined), label: 'Danger', description: '', options: [{ value: 'mid', label: 'Middle', color: '#222222' }], defaultValue: null };
    expect(openFieldForm(start, fieldEdit(start, form)!)).toEqual(form);
  });

  it.each<[string, Record<string, unknown>, string | null, unknown]>([
    ['a checkbox', { type: 'boolean', defaultValue: true }, 'boolean', true],
    ['a number', { type: 'number', defaultValue: 3 }, 'number', 3],
    ['an option marked as the default', { type: 'select', options: [{ value: 'a', label: 'A', default: true }] }, 'option', 'a'],
    ['a default that is computed is left to the settings', { type: 'number', defaultValue: { dialect: 'cel', source: '1 + 1' } }, null, null],
    ['a date is left to the settings', { type: 'date' }, null, null],
    ['a multiple choice too', { type: 'multiselect', multiple: true, options: OPTIONS }, null, null],
  ])('the default of %s', (_what, def, control, value) => {
    expect(base({ own: true, def })).toMatchObject({ defaultControl: control, defaultValue: value });
  });

  it('an installed app\'s field has no default to set, and options from a shared list are not listed', () => {
    expect(base({ ...RISK, own: false })).toMatchObject({ own: false, defaultControl: null });
    expect(base({ own: true, def: { type: 'select', picklist: 'levels', options: OPTIONS } })).toMatchObject({ options: null, sharedOptions: true });
  });
});

describe('objectstack#45521 — what the form stages', () => {
  it('nothing for a form left as it opened', () => {
    expect(fieldEdit(base(), openFieldForm(base(), undefined))).toBeNull();
    // A name taken back to what it was, over a staged one.
    expect(fieldEdit(base(), { ...openFieldForm(base(), undefined), label: ' Risk ' })).toBeNull();
  });

  it('only what changed: a renamed option carries its name, a kept one its value alone', () => {
    const form = openFieldForm(base(), undefined);
    expect(fieldEdit(base(), { ...form, label: 'Danger', description: ' ' })).toEqual({ shown: 'Danger', own: true, label: 'Danger', description: null });
    expect(fieldEdit(base(), { ...form, options: [form.options[0], { ...form.options[1], label: 'Middle' }, { value: 'high', label: 'High', color: '#333333' }] })?.options)
      .toEqual([{ value: 'low' }, { value: 'mid', label: 'Middle' }, { value: 'high', label: 'High', color: '#333333' }, { value: 'old', withdrawn: true }]);
  });

  it('an option removed is withdrawn, and leaves a field that is not saved yet', () => {
    const form = { ...openFieldForm(base(), undefined), options: [{ value: 'low', label: 'Low', color: '#111111' }] };
    expect(fieldEdit(base(), form)?.options).toEqual([{ value: 'low' }, { value: 'mid', withdrawn: true }, { value: 'old', withdrawn: true }]);
    expect(fieldEdit(base(), form, true)?.options).toEqual([{ value: 'low' }]);
  });

  it('in the source language a name that is translated changes with its translation, one that is not alone (objectstack#47973)', () => {
    const renamed = (shown: typeof AS_STORED) => fieldEdit(base(RISK, shown), { ...openFieldForm(base(), undefined), label: 'Danger' });
    expect(renamed({ ...AS_STORED, field: () => 'Risk' })).toEqual({ shown: 'Danger', own: true, label: 'Danger', translation: { locale: 'en', label: 'Danger' } });
    const optionsTranslated = { ...AS_STORED, option: (value: string) => ({ low: 'Low', mid: 'Mid', old: 'Old' })[value]! };
    expect(renamed(optionsTranslated)).toEqual({ shown: 'Danger', own: true, label: 'Danger' });
    const start = base(RISK, optionsTranslated);
    const form = openFieldForm(start, undefined);
    expect(fieldEdit(start, { ...form, options: [form.options[0], { ...form.options[1], label: 'Middle' }] })).toEqual({
      shown: 'Risk',
      own: true,
      options: [{ value: 'low' }, { value: 'mid', label: 'Middle' }, { value: 'old', withdrawn: true }],
      translation: { locale: 'en', options: { mid: 'Middle' } },
    });
    expect(renamed(AS_STORED)).toEqual({ shown: 'Danger', own: true, label: 'Danger' });
  });

  it('in another language a name typed over a translation is that language\'s, never the field\'s own', () => {
    const chinese = { field: () => '风险', option: (value: string, text: string) => (value === 'low' ? '低' : text) };
    const start = base(RISK, chinese, { locale: 'zh-CN', source: false });
    const form = openFieldForm(start, undefined);
    expect(form.options[0].label).toBe('低');
    const edit = fieldEdit(start, { ...form, label: '等级', options: [{ ...form.options[0], label: '很低' }, form.options[1]] });
    expect(edit).toEqual({ shown: '等级', own: true, translation: { locale: 'zh-CN', label: '等级', options: { low: '很低' } } });
    expect(openFieldForm(start, edit!)).toMatchObject({ label: '等级', options: [{ value: 'low', label: '很低' }, { value: 'mid' }] });
  });

  it('for an installed app\'s field, the options renamed alone', () => {
    const start = base({ ...RISK, own: false });
    const form = openFieldForm(start, undefined);
    expect(fieldEdit(start, { ...form, options: [form.options[0], { ...form.options[1], label: 'Middle' }] }))
      .toEqual({ shown: 'Risk', own: false, options: [{ value: 'mid', label: 'Middle' }] });
  });
});

describe('objectstack#45521 — how many records use an option', () => {
  const source = (rows: unknown) => ({ queryGroupHeaders: vi.fn(async () => rows) }) as never;

  it('is one grouped count; a multiple choice counts each value it holds', async () => {
    const counts = await countOptionUses(source([{ risk: 'low', uses: 2 }, { risk: '["low","mid"]', uses: 3 }, { risk: ['mid'], uses: 1 }, { risk: null, uses: 9 }]), 'account', 'risk');
    expect([...counts!]).toEqual([['low', 5], ['mid', 4]]);
  });

  it('is not said when the source cannot count, or did not count every group', async () => {
    expect(await countOptionUses({} as never, 'account', 'risk')).toBeNull();
    expect(await countOptionUses(source(Object.assign([{ risk: 'low', uses: 2 }], { hasMore: true })), 'account', 'risk')).toBeNull();
    expect(await countOptionUses(source([{ risk: 'low' }]), 'account', 'risk')).toBeNull();
  });
});

describe('objectstack#45521 — where a field is declared', () => {
  const object = { name: 'account', fields: { risk: { type: 'select', label: 'Risk', options: OPTIONS } } };
  const client = (extension: object | null = null) => ({ layered: async () => ({ code: object }), get: async () => extension }) as never;
  const read = (name: string, extension?: object) => readFieldHome({ objectName: 'account', packageId: 'app.crm', name }, client(extension));

  beforeEach(() => {
    packages.listed = new Map([
      ['app.crm', { id: 'app.crm', writable: false, manifest: { id: 'app.crm' } }],
      ['app.crm.custom', { id: 'app.crm.custom', writable: true, manifest: { id: 'app.crm.custom', customizationOf: 'app.crm' } }],
    ]);
  });

  it('in the object\'s own package', async () => {
    packages.listed = new Map([['app.crm', { id: 'app.crm', writable: true, manifest: { id: 'app.crm' } }]]);
    expect(await read('risk')).toEqual({ own: true, def: object.fields.risk });
    expect(await read('elsewhere')).toBeNull();
  });

  it('in an installed app, with what its customization says over it', async () => {
    expect(await read('risk')).toMatchObject({ own: false, def: { label: 'Risk' } });
    const extension = {
      extend: 'account',
      fields: { grade__c: { type: 'text', label: 'Grade' } },
      fieldPatches: { risk: { label: 'Danger', options: { mid: { label: 'Middle' } } } },
    };
    const patched = await read('risk', extension);
    expect(patched).toMatchObject({ own: false, def: { label: 'Danger', type: 'select' } });
    expect((patched!.def.options as Array<{ label: string }>).map((option) => option.label)).toEqual(['Low', 'Middle', 'Old']);
    expect(await read('grade__c', extension)).toEqual({ own: true, def: extension.fields.grade__c });
    expect(await read('elsewhere', extension)).toBeNull();
  });
});
