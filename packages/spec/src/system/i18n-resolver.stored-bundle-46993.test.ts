// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46993] A translation an organization stored wins over a label it changed,
 * for its own language; a shipped one still yields to the changed label.
 *
 * Both halves are driven together, `itemTranslateOptions` handing its answer to
 * `translateObject`, because that is the pair every server-side reader runs.
 */

import { describe, it, expect } from 'vitest';
import { translateObject } from './i18n-resolver';
import { itemTranslateOptions, type ItemTranslationI18n } from './item-translate-options';
import type { TranslationBundle } from './translation.zod';

const OBJ = 'crm_account';
const APP = 'com.example.crm';

const base = (): any => ({
  name: OBJ,
  label: 'Account',
  pluralLabel: 'Accounts',
  fields: {
    title: { name: 'title', type: 'text', label: 'Title', description: 'The title.' },
    status: { name: 'status', type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] },
  },
  validations: [{ name: 'title_needed', type: 'script', message: 'Title is needed' }],
  relatedLists: [{ list: 'crm_contact', label: 'Contacts' }],
});

/** What the customer changed: one text of every kind. */
const renamed = (): any => {
  const doc = base();
  doc.label = 'Customer';
  doc.fields.title.label = 'Headline';
  doc.fields.status.options[0].label = 'Running';
  doc.validations[0].message = 'Give it a headline';
  doc.relatedLists[0].label = 'People';
  return doc;
};

const entry = (t: Record<string, string>): any => ({
  objects: {
    [OBJ]: {
      label: t.object,
      fields: { title: { label: t.title }, status: { label: t.status, options: { open: t.open, done: t.done } } },
      _validations: { title_needed: { message: t.rule } },
      _relatedLists: { crm_contact: { label: t.list } },
    },
  },
});

const SHIPPED = entry({ object: '客户', title: '标题', status: '状态', open: '打开', done: '完成', rule: '标题必填', list: '联系人' });
const STORED = entry({ object: '顾客', title: '抬头', status: '状态', open: '进行中', done: '完成', rule: '请填写抬头', list: '人员' });

/** An engine holding `shipped` under `stored`, written in `source`. */
function engine(stored: Record<string, any>, over: Partial<ItemTranslationI18n> = {}): ItemTranslationI18n {
  return {
    getFallbackLocale: () => 'en',
    getDefaultLocale: () => 'en',
    getSourceLocale: () => 'en',
    getPackageSourceLocale: (id) => (id === APP ? 'en' : undefined),
    getAuthoredTranslations: (locale) => stored[locale] ?? {},
    ...over,
  };
}

/** The merged catalog the readers hand the translator: shipped, with what is stored on top. */
const catalog = (stored: Record<string, any>): TranslationBundle => ({ 'zh-CN': SHIPPED, ...stored }) as TranslationBundle;

const read = (i18n: ItemTranslationI18n, stored: Record<string, any>, locale: string, owner: string | undefined = APP, doc = renamed()): any =>
  translateObject(doc, catalog(stored), { ...itemTranslateOptions(i18n, locale, owner), packagedBase: base() });

const texts = (doc: any) => [
  doc.label, doc.fields.title.label, doc.fields.status.options[0].label, doc.validations[0].message, doc.relatedLists[0].label,
];
const CHANGED = texts(renamed());

describe('[#46993] a stored translation of a changed label', () => {
  const stored = { 'zh-CN': STORED };

  it('is shown to the readers of its language, on every kind of text', () => {
    expect(texts(read(engine(stored), stored, 'zh-CN'))).toEqual(['顾客', '抬头', '进行中', '请填写抬头', '人员']);
  });

  it('a text nobody changed reads the catalog as before', () => {
    const doc = read(engine(stored), stored, 'zh-CN');
    expect(doc.fields.status.label).toBe('状态');
    expect(doc.fields.status.options[1].label).toBe('完成');
  });

  it('with nothing stored the changed text stands: a shipped translation still yields', () => {
    expect(texts(read(engine({}), {}, 'zh-CN'))).toEqual(CHANGED);
  });

  it('a stored entry for one text leaves the other changed texts as written', () => {
    const one = { 'zh-CN': { objects: { [OBJ]: { fields: { title: { label: '抬头' } } } } } };
    expect(texts(read(engine(one), one, 'zh-CN'))).toEqual(['Customer', '抬头', 'Running', 'Give it a headline', 'People']);
  });

  it('an engine that cannot tell stored from shipped answers as before', () => {
    expect(texts(read(engine(stored, { getAuthoredTranslations: undefined }), stored, 'zh-CN'))).toEqual(CHANGED);
  });

  it('a reader of the source language keeps the changed text, also where one is stored in it', () => {
    const both = { ...stored, en: entry({ object: 'Old', title: 'Old', status: 'Old', open: 'Old', done: 'Old', rule: 'Old', list: 'Old' }) };
    expect(texts(read(engine(both), both, 'en'))).toEqual(CHANGED);
    expect(texts(read(engine(both), both, 'en-US'))).toEqual(CHANGED);
  });

  it('for a package that declares no language the source language is the deployment\'s', () => {
    const both = { ...stored, en: entry({ object: 'Old', title: 'Old', status: 'Old', open: 'Old', done: 'Old', rule: 'Old', list: 'Old' }) };
    expect(texts(read(engine(both), both, 'en', 'sys'))).toEqual(CHANGED);
    expect(texts(read(engine(both), both, 'zh-CN', 'sys'))[0]).toBe('顾客');
  });

  it('another language\'s reader does not get it, though the deployment falls back to it', () => {
    const i18n = engine(stored, { getFallbackLocale: () => 'zh-CN' });
    expect(texts(read(i18n, stored, 'fr-FR'))).toEqual(CHANGED);
  });

  it('a text stored in one script of a language is not shown to the readers of the other', () => {
    expect(texts(read(engine(stored), stored, 'zh-Hant'))).toEqual(CHANGED);
  });

  it('wins over a patching package\'s translation, and yields to the pair\'s', () => {
    const patchedBase = base();
    patchedBase.fields.title.label = 'Headline';
    const patchBundles = [{ patchedBase, bundle: { 'zh-CN': { objects: { [OBJ]: { fields: { title: { label: '补丁' } } } } } } as any }];
    const options = { packagedBase: base(), patchBundles };
    const title = (o: any) => (translateObject(renamed(), catalog(stored), { ...options, ...o }) as any).fields.title.label;
    expect(title({ locale: 'zh-CN' })).toBe('补丁');
    const withStored = itemTranslateOptions(engine(stored), 'zh-CN', APP);
    expect(title(withStored)).toBe('抬头');
    const pairBundle = { 'zh-CN': { objects: { [OBJ]: { fields: { title: { label: '搭档' } } } } } };
    expect(title({ ...withStored, pairBundle })).toBe('搭档');
  });

  it('adds no option where nothing is stored', () => {
    expect(itemTranslateOptions(engine({}), 'zh-CN', APP)).not.toHaveProperty('storedBundle');
  });
});
