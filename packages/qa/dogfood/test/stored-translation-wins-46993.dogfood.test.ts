// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46993] A company renames a field and stores a translation of the new name:
 * the readers of that language get the translation on every door the server
 * answers, and every other reader the new name.
 *
 * Booted for real because the two halves are held apart only there: the
 * package's own translations load with the app, the stored ones arrive through
 * the sync that follows a save.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const APP = 'com.example.renamed';
const PAIR = `${APP}.custom`;
const ORG = 'com.objectstack.organization-customization';
const NOTE = 'p46993_note';

const app = defineStack({
  manifest: { id: APP, namespace: 'p46993', version: '0.0.1', type: 'app', name: 'Renamed' },
  objects: [{
    name: NOTE,
    label: 'Note',
    sharingModel: 'public_read_write',
    fields: {
      title: { type: 'text', label: 'Title', required: true },
      code: { type: 'text', label: 'Code', required: true },
      state: { type: 'select', label: 'State', options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] },
    },
  }],
  translations: [{
    'zh-CN': {
      objects: {
        [NOTE]: {
          fields: {
            title: { label: '标题' },
            code: { label: '编号' },
            state: { label: '状态', options: { open: '打开', done: '完成' } },
          },
        },
      },
    },
  }],
} as never);

describe('[#46993] a stored translation of a renamed field', () => {
  let stack: VerifyStack;
  let token: string;

  const call = async (method: string, path: string, body?: unknown, locale?: string): Promise<{ status: number; json: any }> => {
    const response = await stack.api(path, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        ...(locale ? { 'accept-language': locale } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, json: await response.json() };
  };
  const save = async (type: string, name: string, packageId: string, body: unknown) => {
    const answer = await call('PUT', `/meta/${type}/${name}?package=${encodeURIComponent(packageId)}`, body);
    expect(answer.status, JSON.stringify(answer.json)).toBeLessThan(300);
  };
  const objectIn = async (name: string, locale: string): Promise<any> => {
    const { json } = await call('GET', `/meta/object/${name}`, undefined, locale);
    return json?.data?.item ?? json?.item ?? json?.data ?? json;
  };
  /** What a reader of `locale` sees of the app's object: the item, the list, and the refusal that names the field. */
  const noteIn = async (locale: string) => {
    const item = await objectIn(NOTE, locale);
    const { json } = await call('GET', '/meta/object', undefined, locale);
    const items: any[] = json?.data?.items ?? json?.items ?? json?.data ?? json;
    const refused = await call('POST', `/data/${NOTE}`, { code: '1' }, locale);
    expect(refused.status).toBe(400);
    return {
      title: item.fields.title.label,
      listed: items.find((entry) => entry.name === NOTE)?.fields?.title?.label,
      option: item.fields.state.options[0].label,
      untouched: item.fields.code.label,
      refusal: JSON.stringify(refused.json),
    };
  };

  beforeAll(async () => {
    stack = await bootStack(app as never);
    token = await stack.signIn();
    expect((await call('POST', '/packages/ensure-organization-customization', {})).status).toBeLessThan(300);
    expect((await call('POST', `/packages/${APP}/ensure-customization`, {})).status).toBeLessThan(300);
    await save('object_extension', 'sys_user', ORG, { extend: 'sys_user', fieldPatches: { name: { label: 'Full name' } } });
    await save('object_extension', NOTE, PAIR, {
      extend: NOTE,
      fieldPatches: { title: { label: 'Headline' }, state: { options: { open: { label: 'Running' } } } },
    });
  }, 240_000);

  afterAll(async () => { await stack?.stop(); });

  it('before one is stored, every reader gets the new name: the shipped translation yields', async () => {
    for (const locale of ['en', 'zh-CN']) {
      const note = await noteIn(locale);
      expect(note).toMatchObject({ title: 'Headline', listed: 'Headline', option: 'Running' });
      expect(note.refusal).toContain('Headline');
      expect((await objectIn('sys_user', locale)).fields.name.label).toBe('Full name');
    }
  });

  it('once stored, readers of that language get it, and the others keep the new name', async () => {
    await save('translation', 'sys_user_fields_zh_cn', ORG, {
      name: 'sys_user_fields_zh_cn', locale: 'zh-CN', objects: { sys_user: { fields: { name: { label: '姓名' } } } },
    });
    await save('translation', `${NOTE}_fields_zh_cn`, PAIR, {
      name: `${NOTE}_fields_zh_cn`,
      locale: 'zh-CN',
      objects: { [NOTE]: { fields: { title: { label: '大标题' }, state: { options: { open: '进行中' } } } } },
    });

    const zh = await noteIn('zh-CN');
    expect(zh).toMatchObject({ title: '大标题', listed: '大标题', option: '进行中', untouched: '编号' });
    expect(zh.refusal).toContain('大标题');
    expect((await objectIn('sys_user', 'zh-CN')).fields.name.label).toBe('姓名');

    // A Traditional Chinese reader is not served the Simplified text.
    expect((await noteIn('zh-TW')).title).toBe('Headline');

    const en = await noteIn('en');
    expect(en).toMatchObject({ title: 'Headline', listed: 'Headline', option: 'Running', untouched: 'Code' });
    expect(en.refusal).toContain('Headline');
    expect((await objectIn('sys_user', 'en')).fields.name.label).toBe('Full name');
  });
});
