// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An entry added to the menu in another language than the app's source one
 * raises no "matches nothing" warning (objectstack#43966). Its translation is
 * published before the menu that carries it (objectstack#36504), so the server
 * answers that publish with `translation-target-unknown` about a key the same
 * save makes true a moment later. The other findings of that publish are told.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRANSLATION_TARGET_UNKNOWN as LINT_RULE } from '@objectstack/lint';

vi.mock('../../assistant/assistantBus', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  emitMetadataRefresh: vi.fn(),
}));

import type { Menu } from '../designModeMenuModel';
import type { AppMenuSaveDoors } from '../designModeMenuSave';
import type { TranslateFn } from '../../providers/saveAdvisoryToast';

// The `unit` project runs `isolate: false`: the save and the toast module it
// holds advisories in are taken together, after `resetModules`, at module scope.
vi.resetModules();
await import('@objectstack/spec/kernel');
await import('@objectstack/formula/eval-permissions');
const { TRANSLATION_TARGET_UNKNOWN, menuTranslationName, saveAppMenu } = await import('../designModeMenuSave');
const { emitSaveAdvisories } = await import('../../providers/saveAdvisoryToast');
afterAll(() => vi.resetModules());

const TEXTS = { notListed: 'not listed', pendingDraft: 'pending draft', noVersion: 'no version', notWritable: 'not writable' };
const PKG = 'com.acme.crm';
const TRANSLATION = menuTranslationName('crm', 'zh-CN');
const SERVED: Menu = [{ id: 'leads', type: 'object', objectName: 'crm_lead', label: '线索' }];

const t: TranslateFn = (_key, options) =>
  Object.entries(options ?? {}).reduce(
    (out, [k, v]) => out.split(`{{${k}}}`).join(String(v)),
    String(options?.defaultValue ?? ''),
  );

const warning = vi.fn<(title: string, options?: { description?: string }) => void>();
beforeEach(() => warning.mockReset());

/** The finding the publish gate answers for a menu translation key nothing declares. */
const orphan = (id: string) => ({
  rule: LINT_RULE,
  severity: 'warning' as const,
  path: `translations[0].apps.crm.navigation.${id}`,
  where: `navigation "${id}"`,
  message: `nothing declares ${id}`,
  hint: 'drop it',
});

const idsOf = (menu: Menu): string[] =>
  menu.flatMap((e) => [String(e.id), ...(Array.isArray(e.children) ? idsOf(e.children as Menu) : [])]);

/** What the fake server reads of a draft: the app's menu, or a translation item's name and keys. */
type Draft = { name: string; navigation: Menu; apps: { crm: { navigation: Record<string, unknown> } } };

/**
 * A server that judges a translation as the gate does: each navigation key
 * the published menu does not declare is a finding, on the draft door too when
 * `draftDoor`. `olderKeys` are in the stored translation item.
 */
function server(opts: { olderKeys?: string[]; draftDoor?: boolean; refuseMenu?: boolean } = {}) {
  let live: Menu = [{ id: 'leads', type: 'object', objectName: 'crm_lead', label: 'Leads' }];
  const drafts = new Map<string, Draft>();
  const written: string[] = [];
  const older = Object.fromEntries((opts.olderKeys ?? []).map((id) => [id, { label: 'x' }]));
  const judge = (body: Draft, door: 'save' | 'publish') => {
    const declared = new Set(idsOf(live));
    const advisories = Object.keys(body.apps.crm.navigation).filter((id) => !declared.has(id)).map(orphan);
    if (advisories.length === 0) return;
    emitSaveAdvisories(
      { type: 'translation', name: body.name, door, mode: door === 'save' ? 'draft' : 'publish', advisories },
      t,
      { warning },
    );
  };
  const doors: AppMenuSaveDoors = {
    listPackages: async () => new Map([[PKG, { id: PKG, name: 'CRM', writable: true, manifest: { version: '1.0.0' } }]]),
    ensureCustomization: async () => {
      throw new Error('not asked for');
    },
    readLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
    client: {
      list: async () => [],
      layered: async (type) => {
        const effective =
          type === 'app'
            ? { name: 'crm', label: 'CRM', navigation: live }
            : { name: TRANSLATION, locale: 'zh-CN', apps: { crm: { navigation: older } } };
        return { code: effective, effective };
      },
      save: async (type, _name, body) => {
        drafts.set(type, body as Draft);
        if (type === 'translation' && opts.draftDoor) judge(body as Draft, 'save');
        return {};
      },
      publish: async (type) => {
        if (type === 'app' && opts.refuseMenu) throw new Error('the menu was refused');
        written.push(type);
        if (type === 'app') live = drafts.get('app')!.navigation;
        else judge(drafts.get('translation')!, 'publish');
        return {};
      },
      reset: async () => ({}),
    },
  };
  return { doors, written };
}

const save = (navigation: Menu, doors: AppMenuSaveDoors) =>
  saveAppMenu({ appName: 'crm', packageId: PKG, served: SERVED, navigation, labels: { language: 'zh-CN' } }, TEXTS, doors);

const group = (id: string, label: string, children: Menu = []) => ({ id, type: 'group', label, children });
const link = (id: string, label: string) => ({ id, type: 'url', label, url: 'https://help.example.com' });

describe('a menu entry added outside the source language (objectstack#43966)', () => {
  it('the rule held back is the one the gate answers with', () => {
    expect(TRANSLATION_TARGET_UNKNOWN).toBe(LINT_RULE);
  });

  it('one added entry: nothing is warned, and its translation is still published before the menu', async () => {
    const { doors, written } = server();
    await save([...SERVED, link('help', '帮助中心')], doors);
    expect(written).toEqual(['translation', 'app']);
    expect(warning).not.toHaveBeenCalled();
  });

  it('several added at once, one inside an added group, through both doors: nothing is warned', async () => {
    const { doors, written } = server({ draftDoor: true });
    await save([...SERVED, group('support', '支持', [link('help', '帮助中心')]), link('news', '新闻')], doors);
    expect(written).toEqual(['translation', 'app']);
    expect(warning).not.toHaveBeenCalled();
  });

  it.each([false, true])('a key nothing declares, beside an added entry, is still warned, alone and once (draft door too: %s)', async (draftDoor) => {
    const { doors } = server({ olderKeys: ['gone', 'old_help'], draftDoor });
    await save([...SERVED, link('help', '帮助中心')], doors);
    expect(warning).toHaveBeenCalledTimes(1);
    const [title, options] = warning.mock.calls[0]!;
    expect(title).toBe('Published — the authoring check raised 2 advisory finding(s)');
    expect(options?.description).toContain('nothing declares gone');
    // An id that ends as an added one does is another key.
    expect(options?.description).toContain('nothing declares old_help');
    expect(options?.description).not.toContain('nothing declares help');
  });

  it('a refused menu: the refusal is passed on, and no toast says anything was published', async () => {
    const { doors, written } = server({ olderKeys: ['gone'], draftDoor: true, refuseMenu: true });
    await expect(save([...SERVED, link('help', '帮助中心')], doors)).rejects.toThrow('the menu was refused');
    expect(written).toEqual(['translation']);
    expect(warning).not.toHaveBeenCalled();
  });

  it('CONTROL: a save of names alone writes no menu, and what its publish raises is told', async () => {
    const { doors, written } = server({ olderKeys: ['gone'] });
    await save([{ ...SERVED[0]!, label: '潜在客户' }], doors);
    expect(written).toEqual(['translation']);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning.mock.calls[0]![1]?.description).toContain('nothing declares gone');
  });
});
