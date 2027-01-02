// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — a name is written to the translation item that holds it.
 *
 * An app installed as an editable copy keeps every language whole in one item
 * (`crm_zh_cn`). The server lays the items of a language over each other by
 * name, the later one winning, so a name written to a new item that sorts
 * before it (`crm_account_fields_zh_cn`, `crm_app_menu_zh_cn`) was read by
 * nobody. The double below is such a server: it keeps the items with a
 * version each, refuses a publish pinned to an older one, and `serves` lays
 * them over each other as `readAuthoredTranslationLayer` does.
 */

// Loaded by the code under test with `import()`: paid here, never inside a test's own clock.
import '@objectstack/formula/eval-permissions';
import { describe, expect, it } from 'vitest';
import type { AppMenuSaveDoors } from '../../layout/designModeMenuSave';
import { saveAppMenu } from '../../layout/designModeMenuSave';
import { writeFieldTranslations } from './inspectors/fieldDisplayTranslation';
import { planTranslationItems, storedTextAt, translationItemsIn } from './translationItemWrite';
import '@objectstack/spec/kernel';

const COPY = 'com.example.crm-copy';
const TEXTS = { pendingDraft: 'pending draft' };

type Body = Record<string, any>;

/** What a copy of the CRM stores, one item per language. */
const copied = (): Body[] => [
  {
    name: 'crm_en',
    locale: 'en',
    objects: { crm_account: { label: 'Account', fields: { website: { label: 'Website' }, industry: { label: 'Industry', options: { tech: 'Technology', other: 'Other' } } } } },
    apps: { crm_app: { label: 'CRM', navigation: { leads: { label: 'Leads' } } } },
  },
  {
    name: 'crm_zh_cn',
    locale: 'zh-CN',
    objects: {
      crm_account: { label: '客户', fields: { website: { label: '官网' }, industry: { label: '行业', options: { tech: '科技', other: '其他' } } } },
      crm_contact: { label: '联系人', fields: { email: { label: '邮箱' } } },
    },
    apps: { crm_app: { label: '客户管理', navigation: { leads: { label: '线索', keywords: ['潜客'] }, accounts: { label: '客户' } } } },
    messages: { 'crm.won': '赢单' },
  },
];

function server(items: Body[], onRead?: (items: Map<string, { body: Body; version: number }>) => void) {
  const live = new Map(items.map((body) => [body.name as string, { body, version: 1 }]));
  const drafts = new Map<string, Body>();
  const saved: string[] = [];
  const conflict = () => Object.assign(new Error('moved'), { status: 409, code: 'METADATA_CONFLICT' });
  const client: AppMenuSaveDoors['client'] = {
    list: async () => [...live.values()].map(({ body }) => ({ ...structuredClone(body), _packageId: COPY })),
    layered: async (type, name) => {
      if (type === 'app') {
        const app = { name, navigation: [{ id: 'leads', type: 'object', objectName: 'crm_lead', label: 'Leads' }] };
        return { code: null, overlay: app, effective: app };
      }
      const held = structuredClone(live.get(name));
      onRead?.(live);
      return held
        ? { code: null, overlay: held.body, effective: { ...held.body, _packageId: COPY }, overlayVersion: `v${held.version}` }
        : { code: null, overlay: null, effective: null };
    },
    save: async (_type, name, body) => {
      saved.push(name);
      drafts.set(name, structuredClone(body) as Body);
      return {};
    },
    publish: async (_type, name, { ifMatch, ifNoneMatch }) => {
      const held = live.get(name);
      if (ifNoneMatch === '*' ? held : ifMatch !== undefined && ifMatch !== `v${held?.version}`) throw conflict();
      live.set(name, { body: drafts.get(name)!, version: (held?.version ?? 0) + 1 });
      drafts.delete(name);
      return {};
    },
    reset: async (_type, name) => {
      drafts.delete(name);
      return {};
    },
  };
  const serves = async (locale: string, ...path: string[]) => storedTextAt(await translationItemsIn(client, COPY, locale), path);
  return { client, live, drafts, saved, serves };
}

const website = ['objects', 'crm_account', 'fields', 'website', 'label'];

describe('the item a text is written to (objectstack#47973)', () => {
  it('is the one readers are served it from: the last by name of those that hold it', async () => {
    const own = { name: 'crm_account_fields_zh_cn', locale: 'zh-CN', objects: { crm_account: { fields: { website: { label: '网址' } } } } };
    const { client } = server([...copied(), own]);
    expect(await planTranslationItems(client, COPY, own, [{ path: website, text: '新' }])).toEqual([
      { name: 'crm_zh_cn', locale: 'zh-CN', texts: [{ path: website, text: '新' }] },
    ]);
    // A text taken off is taken off both, or the other one's would show.
    expect((await planTranslationItems(client, COPY, own, [{ path: website, text: null }])).map(({ name }) => name)).toEqual([
      'crm_account_fields_zh_cn',
      'crm_zh_cn',
    ]);
  });

  it('is the writer’s own where none holds it: another language’s and another package’s do not count', async () => {
    const own = { name: 'crm_account_fields_de', locale: 'de' };
    const { client } = server(copied());
    const foreign = { ...client, list: async () => [{ ...copied()[1], locale: 'de', _packageId: 'com.other' }, ...copied()] };
    for (const doors of [client, foreign]) {
      expect(await planTranslationItems(doors, COPY, own, [{ path: website, text: 'Webseite' }])).toEqual([
        { ...own, texts: [{ path: website, text: 'Webseite' }] },
      ]);
    }
  });
});

describe('a name changed in an app installed as a copy (objectstack#47973)', () => {
  it('a field and an option: readers of that language are served the new names, and every other sentence is kept', async () => {
    const { client, live, saved, serves } = server(copied());
    await writeFieldTranslations(
      { objectName: 'crm_account', locale: 'zh-CN', fields: { website: { label: '公司网站' }, industry: { options: { tech: '高科技' } } } },
      COPY,
      TEXTS,
      { client },
    );
    expect(saved).toEqual(['crm_zh_cn']);
    expect(await serves('zh-CN', ...website)).toBe('公司网站');
    const expected = copied()[1]!;
    expected.objects.crm_account.fields.website.label = '公司网站';
    expected.objects.crm_account.fields.industry.options.tech = '高科技';
    expect(live.get('crm_zh_cn')!.body).toStrictEqual(expected);
    expect(live.get('crm_en')!.body).toStrictEqual(copied()[0]);
  });

  it('a name the copy does not hold goes to the object’s own item, beside one it does', async () => {
    const { client, saved, serves } = server(copied());
    await writeFieldTranslations(
      { objectName: 'crm_account', locale: 'zh-CN', fields: { website: { label: '公司网站' }, added: { label: '新增' } } },
      COPY,
      TEXTS,
      { client },
    );
    expect(saved.sort()).toEqual(['crm_account_fields_zh_cn', 'crm_zh_cn']);
    expect(await serves('zh-CN', 'objects', 'crm_account', 'fields', 'added', 'label')).toBe('新增');
  });

  /** 「Save」 of the design mode after the entry `leads`, shown as `shown`, was renamed to `label` in `language`. */
  const renameLeads = (client: AppMenuSaveDoors['client'], language: string, shown: string, label: string) => {
    const entry = { id: 'leads', type: 'object', objectName: 'crm_lead' };
    return saveAppMenu(
      {
        appName: 'crm_app',
        packageId: COPY,
        served: [{ ...entry, label: shown }],
        navigation: [{ ...entry, label }],
        labels: { language },
      },
      { ...TEXTS, notListed: 'not listed', noVersion: 'no version', notWritable: 'not writable' },
      {
        listPackages: async () => new Map([[COPY, { id: COPY, name: 'CRM', writable: true, manifest: {} }]]),
        ensureCustomization: async () => {
          throw new Error('a copy has no customization package');
        },
        readLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
        client,
      },
    );
  };
  const leads = ['apps', 'crm_app', 'navigation', 'leads', 'label'];

  it('a menu entry renamed in design mode is served, its keywords and every other sentence kept', async () => {
    const { client, live, saved, serves } = server(copied());
    await renameLeads(client, 'zh-CN', '线索', '潜在客户');
    expect(saved).toEqual(['crm_zh_cn']);
    expect(await serves('zh-CN', ...leads)).toBe('潜在客户');
    const expected = copied()[1]!;
    expected.apps.crm_app.navigation.leads.label = '潜在客户';
    expect(live.get('crm_zh_cn')!.body).toStrictEqual(expected);
  });

  it.each([
    ['shown as the app stores it', 'Leads'],
    ['shown by a translation its label was renamed beside before', 'Enquiries'],
  ])('a menu entry renamed in the source language, %s: its label and that translation change together', async (_case, shown) => {
    const items = copied();
    items[0]!.apps.crm_app.navigation.leads.label = shown;
    const { client, live, saved, serves } = server(items);
    await renameLeads(client, 'en', shown, 'Prospects');
    expect(saved).toEqual(['crm_en', 'crm_app']);
    expect(await serves('en', ...leads)).toBe('Prospects');
    expect(live.get('crm_app')!.body.navigation).toEqual([expect.objectContaining({ id: 'leads', label: 'Prospects' })]);
    expect(live.get('crm_zh_cn')!.body).toStrictEqual(copied()[1]);
  });

  it('CONTROL: an app that stores no source language translation of the entry: its label alone', async () => {
    const { client, live, saved } = server(copied().slice(1));
    await renameLeads(client, 'en', 'Leads', 'Prospects');
    expect(saved).toEqual(['crm_app']);
    expect(live.get('crm_app')!.body.navigation).toEqual([expect.objectContaining({ id: 'leads', label: 'Prospects' })]);
  });
});

describe('somebody else saves the same item meanwhile (objectstack#47973)', () => {
  const theirs = (live: Map<string, { body: Body; version: number }>) => {
    const held = live.get('crm_zh_cn')!;
    const body = structuredClone(held.body);
    body.messages['crm.won'] = '成交';
    live.set('crm_zh_cn', { body, version: held.version + 1 });
  };
  const rename = (client: AppMenuSaveDoors['client']) =>
    writeFieldTranslations({ objectName: 'crm_account', locale: 'zh-CN', fields: { website: { label: '公司网站' } } }, COPY, TEXTS, { client });

  it('before the item is read: their change is kept beside the new name', async () => {
    const at = server(copied());
    const client = {
      ...at.client,
      list: async (...args: Parameters<AppMenuSaveDoors['client']['list']>) => {
        const rows = await at.client.list(...args);
        theirs(at.live);
        return rows;
      },
    };
    await rename(client);
    const { body } = at.live.get('crm_zh_cn')!;
    expect([body.messages['crm.won'], body.objects.crm_account.fields.website.label]).toEqual(['成交', '公司网站']);
  });

  it('after it is read: the write is refused, theirs stays live and no draft is left', async () => {
    const at = server(copied(), theirs);
    await expect(rename(at.client)).rejects.toThrow('moved');
    const { body } = at.live.get('crm_zh_cn')!;
    expect([body.messages['crm.won'], body.objects.crm_account.fields.website.label]).toEqual(['成交', '官网']);
    expect(at.drafts.size).toBe(0);
  });
});
