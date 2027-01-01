// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Clearing an entry's translated label in the design mode's menu keeps that
 * entry's translated keywords (objectstack#39210, review N4 of #39207).
 *
 * A navigation translation node may carry only this locale's `keywords`
 * (#39146). The menu save used to delete the whole node when a label was
 * cleared, so the locale's search words went with it. Now a cleared label
 * drops `label` only; a node left with no keywords translates nothing and is
 * still deleted.
 */

// Loaded by the code under test with `import()`: paid here, never inside a test's own clock.
import '@objectstack/spec/kernel';
import '@objectstack/formula/eval-permissions';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../assistant/assistantBus', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  emitMetadataRefresh: vi.fn(),
}));

import { menuTranslationName, writeAppMenu, type AppMenuSaveDoors } from '../designModeMenuSave';

const TEXTS = { pendingDraft: 'pending draft' };
const PKG = 'com.acme.crm';
const TRANSLATION = menuTranslationName('crm', 'zh-CN');

/** Write `labels` over the stored translation item `stored`; answers the body saved. */
async function saveOver(stored: Record<string, unknown>, labels: Record<string, string | null>) {
  const saved: unknown[] = [];
  const doors: Pick<AppMenuSaveDoors, 'client'> = {
    client: {
      list: async () => [],
      layered: async () => ({ code: stored, effective: stored, overlayVersion: 'v1' }),
      save: async (_type, _name, body) => {
        saved.push(body);
        return {};
      },
      publish: async () => ({}),
      reset: async () => ({}),
    },
  };
  await writeAppMenu(
    {
      appName: 'crm',
      target: PKG,
      body: {},
      publishPin: { ifMatch: 'v1' },
      writesMenu: false,
      translation: { name: TRANSLATION, locale: 'zh-CN', labels },
    },
    TEXTS,
    doors,
  );
  return saved[0] as { apps: { crm: { navigation: Record<string, unknown> } } };
}

const storedWith = (navigation: Record<string, unknown>) => ({
  name: TRANSLATION,
  locale: 'zh-CN',
  apps: { crm: { navigation } },
});

describe('a cleared translated label keeps the entry\'s keywords (objectstack#39210)', () => {
  it('a node with keywords loses only its label', async () => {
    const body = await saveOver(storedWith({ leads: { label: '线索', keywords: ['潜客', '商机'] } }), { leads: null });
    expect(body.apps.crm.navigation).toEqual({ leads: { keywords: ['潜客', '商机'] } });
  });

  it('CONTROL: a node with a label only is deleted', async () => {
    const body = await saveOver(storedWith({ leads: { label: '线索' }, cases: { label: '工单' } }), { leads: null });
    expect(body.apps.crm.navigation).toEqual({ cases: { label: '工单' } });
  });

  it('CONTROL: a node whose keywords are an empty list is deleted, since it translates nothing', async () => {
    const body = await saveOver(storedWith({ leads: { label: '线索', keywords: [] } }), { leads: null });
    expect(body.apps.crm.navigation).toEqual({});
  });

  it('CONTROL: a set label keeps the node\'s keywords', async () => {
    const body = await saveOver(storedWith({ leads: { label: '线索', keywords: ['潜客'] } }), { leads: '潜在客户' });
    expect(body.apps.crm.navigation).toEqual({ leads: { label: '潜在客户', keywords: ['潜客'] } });
  });

  it('a set label drops a hand-written empty keywords list, which the save door refuses (objectstack#39447)', async () => {
    const body = await saveOver(storedWith({ leads: { label: '线索', keywords: [] } }), { leads: '潜在客户' });
    expect(body.apps.crm.navigation).toEqual({ leads: { label: '潜在客户' } });
  });
});
