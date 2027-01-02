// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — the names of an item in an app installed as an editable
 * copy, which stores every language it shipped with: what an editor shows, and
 * what its save changes.
 */

// Loaded by the code under test with `import()`: paid here, never inside a test's own clock.
import '@objectstack/spec/kernel';
import '@objectstack/formula/eval-permissions';
import { translateMetadataDocument } from '@objectstack/spec/system';
import '@objectstack/metadata-core';
import { describe, expect, it } from 'vitest';
import type { TranslationItemClient } from './metadata-admin/translationItemWrite';
import { editHeld, NO_PENDING_TEXTS, pendingMatches, readHeldTexts, shownHeld, splitStagedHeld, textsAsSaved, writeHeldTexts } from './ownItemTexts';

const COPY = 'com.example.crm-copy';
type Body = Record<string, any>;
const LOCALES = async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' });

/** One case per type: the item as stored, where its name stands in a translation item, and how an editor renames it. */
const CASES: Array<{ type: string; name: string; doc: Body; node: string[]; slot: string[]; rename: (doc: Body, text: string) => Body }> = [
  { type: 'object', name: 'crm_account', doc: { name: 'crm_account', label: 'Old' }, node: ['objects', 'crm_account'], slot: ['label'], rename: (d, label) => ({ ...d, label }) },
  { type: 'app', name: 'crm_app', doc: { name: 'crm_app', label: 'Old' }, node: ['apps', 'crm_app'], slot: ['label'], rename: (d, label) => ({ ...d, label }) },
  {
    type: 'app',
    name: 'crm_app',
    doc: { name: 'crm_app', label: 'CRM', navigation: [{ id: 'sales', type: 'group', children: [{ id: 'leads', label: 'Old' }] }] },
    node: ['apps', 'crm_app'],
    slot: ['navigation', 'leads', 'label'],
    rename: (d, label) => ({ ...d, navigation: [{ ...d.navigation[0], children: [{ id: 'leads', label }] }] }),
  },
  {
    type: 'object',
    name: 'crm_lead',
    doc: { name: 'crm_lead', label: 'Lead', actions: [{ name: 'convert', label: 'Old' }] },
    node: ['objects', 'crm_lead'],
    slot: ['_actions', 'convert', 'label'],
    rename: (d, label) => ({ ...d, actions: [{ name: 'convert', label }] }),
  },
  { type: 'page', name: 'crm_home', doc: { name: 'crm_home', label: 'Old' }, node: ['pages', 'crm_home'], slot: ['label'], rename: (d, label) => ({ ...d, label }) },
  {
    type: 'dashboard',
    name: 'pipeline',
    doc: { name: 'pipeline', label: 'Pipeline', widgets: [{ id: 'won', title: 'Old' }] },
    node: ['dashboards', 'pipeline'],
    slot: ['widgets', 'won', 'title'],
    rename: (d, title) => ({ ...d, widgets: [{ id: 'won', title }] }),
  },
  { type: 'report', name: 'stages', doc: { name: 'stages', label: 'Old' }, node: ['reports', 'stages'], slot: ['label'], rename: (d, label) => ({ ...d, label }) },
  {
    type: 'dataset',
    name: 'deals',
    doc: { name: 'deals', label: 'Deals', measures: [{ name: 'count', label: 'Old' }] },
    node: ['datasets', 'deals'],
    slot: ['measures', 'count', 'label'],
    rename: (d, label) => ({ ...d, measures: [{ name: 'count', label }] }),
  },
  {
    type: 'action',
    name: 'convert',
    doc: { name: 'convert', objectName: 'crm_lead', label: 'Old' },
    node: ['objects', 'crm_lead', '_actions', 'convert'],
    slot: ['label'],
    rename: (d, label) => ({ ...d, label }),
  },
  { type: 'action', name: 'export_all', doc: { name: 'export_all', label: 'Old' }, node: ['globalActions', 'export_all'], slot: ['label'], rename: (d, label) => ({ ...d, label }) },
  {
    type: 'view',
    name: 'crm_lead.all_leads',
    doc: { name: 'crm_lead.all_leads', object: 'crm_lead', viewKind: 'list', label: 'Old', config: { type: 'grid' } },
    node: ['objects', 'crm_lead', '_views', 'all_leads'],
    slot: ['label'],
    rename: (d, label) => ({ ...d, label }),
  },
];

for (const [type, name] of [['permission', 'crm_rep'], ['position', 'crm_lead']] as const) {
  CASES.push({ type, name, doc: { name, label: 'Old' }, node: [type === 'permission' ? 'permissions' : 'positions', name], slot: ['label'], rename: (d, label) => ({ ...d, label }) });
}

const nest = (path: readonly string[], text: string): Body => path.reduceRight<any>((below, key) => ({ [key]: below }), text);
const read = (doc: Body | undefined, path: readonly string[]) => path.reduce<any>((node, key) => node?.[key], doc);

function server(items: Body[]) {
  const live = new Map(items.map((item) => [item.name as string, item]));
  const drafts = new Map<string, Body>();
  const saved: string[] = [];
  const client: TranslationItemClient = {
    list: async () => [...live.values()].map((item) => ({ ...structuredClone(item), _packageId: COPY })),
    layered: async (_type, name) => {
      const held = structuredClone(live.get(name));
      return held ? { code: null, overlay: held, effective: held } : { code: null, overlay: null, effective: null };
    },
    save: async (_type, name, body) => {
      saved.push(name);
      drafts.set(name, structuredClone(body) as Body);
      return {};
    },
    publish: async (_type, name) => {
      live.set(name, drafts.get(name)!);
      return {};
    },
    reset: async () => ({}),
  };
  return { client, live, saved };
}

const edit = async (client: TranslationItemClient, { type, name, doc, rename }: (typeof CASES)[number], language: string, text: string) => {
  const held = await readHeldTexts(client, { type, name, packageId: COPY, language, doc }, LOCALES);
  const opened = { doc, pending: NO_PENDING_TEXTS };
  const shown = shownHeld(opened, held);
  // Typed a letter at a time, as a box reports it.
  const edited = [text.slice(0, 1), text].reduce((buffer, typed) => editHeld(buffer, rename(shownHeld(buffer, held), typed), held), opened as Parameters<typeof editHeld>[0]);
  if (held) await writeHeldTexts(client, COPY, held, edited.pending, { pendingDraft: 'pending' });
  return { shown, body: edited.doc };
};

describe.each(CASES)('the name of $type at $slot in a copied app (objectstack#47973)', (at) => {
  const path = [...at.node, ...at.slot];
  const items = () => [
    { name: 'crm_en', locale: 'en', messages: { hello: 'Hello' }, ...nest(path, 'Old') },
    { name: 'crm_zh_cn', locale: 'zh-CN', messages: { hello: '你好' }, ...nest(path, '旧名') },
  ];

  it('in the source language: the name and its translation change together, in the item that holds it', async () => {
    const { client, live, saved } = server(items());
    const { body } = await edit(client, at, 'en', 'New');
    expect(body).toEqual(at.rename(at.doc, 'New'));
    expect(saved).toEqual(['crm_en']);
    expect(read(live.get('crm_en'), path)).toBe('New');
    expect(live.get('crm_en')!.messages).toEqual({ hello: 'Hello' });
    expect(live.get('crm_zh_cn')).toEqual(items()[1]);
  });

  it('in another language: the translation is shown and changed, and the name itself stays', async () => {
    const { client, live, saved } = server(items());
    const { shown, body } = await edit(client, at, 'zh-CN', '新名');
    expect(shown).toEqual(at.rename(at.doc, '旧名'));
    expect(body).toEqual(at.doc);
    expect(saved).toEqual(['crm_zh_cn']);
    expect(read(live.get('crm_zh_cn'), path)).toBe('新名');
    expect(live.get('crm_en')).toEqual(items()[0]);
  });

  it('saved under a name somebody else gave it, its translation in the source language is that one (ADR-0171 D5)', async () => {
    const theirs = at.rename(at.doc, 'Theirs');
    for (const [language, tag, stored] of [['en', 'crm_en', 'Theirs'], ['zh-CN', 'crm_zh_cn', 'Mine']] as const) {
      const { client, live } = server(items());
      const held = (await readHeldTexts(client, { type: at.type, name: at.name, packageId: COPY, language, doc: at.doc }, LOCALES))!;
      const { pending } = editHeld({ doc: at.doc, pending: NO_PENDING_TEXTS }, at.rename(at.doc, 'Mine'), held);
      await writeHeldTexts(client, COPY, held, textsAsSaved(theirs, pending, held), { pendingDraft: 'pending' });
      expect(read(live.get(tag), path)).toBe(stored);
    }
  });

  it('CONTROL: with no stored translation the name is the item’s own, in either language', async () => {
    for (const language of ['en', 'zh-CN']) {
      const { client, saved } = server([]);
      const { shown, body } = await edit(client, at, language, 'New');
      expect(shown).toBe(at.doc);
      expect(body).toEqual(at.rename(at.doc, 'New'));
      expect(saved).toEqual([]);
    }
  });
});

const held = (type: string, doc: Body, language: string, items: Body[]) =>
  readHeldTexts(server(items).client, { type, name: doc.name, packageId: COPY, language, doc }, LOCALES);

describe('what an edit leaves alone (objectstack#47973)', () => {
  const doc: Body = { name: 'crm_account', label: 'Firm', pluralLabel: 'Firms' };
  const opened = { doc, pending: NO_PENDING_TEXTS };
  const en = [{ name: 'crm_en', locale: 'en', objects: { crm_account: { label: 'Account' } } }];
  const zh = [{ name: 'crm_zh_cn', locale: 'zh-CN', objects: { crm_account: { label: '客户' } } }];

  it('a name left as shown never becomes the stored text, nor a translation', async () => {
    const texts = await held('object', doc, 'en', en);
    const shown = shownHeld(opened, texts);
    expect(shown).toEqual({ ...doc, label: 'Account' });
    const { doc: body, pending } = editHeld(opened, { ...shown, pluralLabel: 'Companies', icon: 'building' }, texts);
    expect(body).toEqual({ ...doc, pluralLabel: 'Companies', icon: 'building' });
    expect(pending.size).toBe(0);
  });

  it('a name emptied in another language drops that translation alone, and the box stays empty', async () => {
    const texts = await held('object', doc, 'zh-CN', zh);
    const next = editHeld(opened, { ...shownHeld(opened, texts), label: undefined }, texts);
    expect(next.doc).toEqual(doc);
    expect([...next.pending.values()]).toEqual([{ path: ['label'], text: null }]);
    expect(shownHeld(next, texts).label).toBe('');
  });

  it('a name typed back to the stored translation leaves nothing to write', async () => {
    const texts = await held('object', doc, 'zh-CN', zh);
    const typed = editHeld(opened, { ...shownHeld(opened, texts), label: '客' }, texts);
    expect(typed.pending.size).toBe(1);
    expect(editHeld(typed, { ...shownHeld(typed, texts), label: '客户' }, texts)).toEqual(opened);
  });

  it('a name stored as one text per language is edited in place', async () => {
    const texts = await held('object', doc, 'en', en);
    const inline = { ...doc, label: { en: 'Firm', 'zh-CN': '公司' } };
    const edited = { ...doc, label: { en: 'Company', 'zh-CN': '公司' } };
    expect(shownHeld({ ...opened, doc: inline }, texts)).toBe(inline);
    expect(editHeld({ ...opened, doc: inline }, edited, texts)).toEqual({ doc: edited, pending: new Map() });
  });

  it('a part given another key takes its translation along, and its stored name stays in the source language', async () => {
    const deals: Body = { name: 'deals', label: 'Deals', measures: [{ name: 'count', label: 'Deal count' }] };
    const texts = await held('dataset', deals, 'zh-CN', [
      { name: 'crm_zh_cn', locale: 'zh-CN', datasets: { deals: { measures: { count: { label: '商机数' } } } } },
    ]);
    const next = editHeld({ doc: deals, pending: NO_PENDING_TEXTS }, { ...deals, measures: [{ name: 'total', label: '商机数' }] }, texts);
    expect(next.doc.measures).toEqual([{ name: 'total', label: 'Deal count' }]);
    expect([...next.pending.values()]).toEqual([{ path: ['measures', 'total', 'label'], text: '商机数' }]);
  });

  it('a source-language name waits for the save of the item it belongs to', async () => {
    const texts = (await held('object', doc, 'en', en))!;
    const next = editHeld(opened, { ...shownHeld(opened, texts), label: 'Client' }, texts);
    expect(pendingMatches(doc, next.pending, texts)).toBe(false);
    expect(pendingMatches(next.doc, next.pending, texts)).toBe(true);
  });
});

describe('a document staged by the design mode (objectstack#47973)', () => {
  const opened: Body = { name: 'stages', label: 'Stage Summary', description: 'By stage' };
  const split = async (language: string, tag: string, edited: Body) =>
    splitStagedHeld({ opened, edited, language }, await held('report', opened, language, [
      { name: `crm_${tag}`, locale: language, reports: { stages: { label: language === 'en' ? 'Stage summary' : '阶段汇总' } } },
    ]));

  it('a name typed over the translation shown, which the box stages as a map, is that translation', async () => {
    const zh = await split('zh-CN', 'zh', { ...opened, label: { default: 'Stage Summary', 'zh-CN': '阶段分布' } });
    expect(zh.doc).toEqual(opened);
    expect([...zh.pending.values()]).toEqual([{ path: ['label'], text: '阶段分布' }]);
    const en = await split('en', 'en', { ...opened, label: { default: 'Stage Summary', en: 'Deals by stage' } });
    expect(en.doc).toEqual({ ...opened, label: 'Deals by stage' });
    expect([...en.pending.values()]).toEqual([{ path: ['label'], text: 'Deals by stage' }]);
  });

  it('CONTROL: a text no translation covers, and one not touched, are stored as staged', async () => {
    const edited = { ...opened, description: '按阶段' };
    expect(await split('zh-CN', 'zh', edited)).toEqual({ doc: edited, pending: new Map() });
  });
});

it('a view named in another language keeps the label of its list, which its editor writes with the name', async () => {
  const doc = { name: 'crm_lead.all_leads', object: 'crm_lead', label: 'All', config: { type: 'grid', label: 'All' } };
  const node = ['objects', 'crm_lead', '_views', 'all_leads', 'label'];
  const { client } = server([{ name: 'crm_en', locale: 'en', ...nest(node, 'All') }, { name: 'crm_zh_cn', locale: 'zh-CN', ...nest(node, '全部') }]);
  const both = (d: Body, label: string) => ({ ...d, label, config: { ...d.config, label } });
  const view = { type: 'view', name: doc.name, doc, node: [], slot: [], rename: both };
  expect((await edit(client, view, 'zh-CN', '所有')).body).toEqual(doc);
  expect((await edit(client, view, 'en', 'Every')).body).toEqual(both(doc, 'Every'));
});

it.each(CASES)('the name of $type at $slot is written where the server reads it', ({ type, doc, node, slot, rename }) => {
  const bundle = { 'zh-CN': nest([...node, ...slot], '新名') };
  expect(translateMetadataDocument(type, doc, bundle as never, { locale: 'zh-CN' })).toEqual(rename(doc, '新名'));
});
