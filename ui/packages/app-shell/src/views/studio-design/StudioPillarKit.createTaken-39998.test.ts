// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39998 — the Studio create page's taken-name check reads ONE
 * package (ADR-0150 D2/D9: the same name in another package is allowed), and
 * says the refusal in the sentence of the item's type: a permission set its
 * pillar's own, any other type the type-neutral one naming the type.
 */

import { describe, expect, it, vi } from 'vitest';
import { createTakenSentence, findTakenIdentifier } from './StudioPillarKit';
import { tFormat } from '../metadata-admin/i18n';

describe('findTakenIdentifier — scoped to one package (objectstack#39998)', () => {
  it('with packageId, both the published and the draft read name that package', async () => {
    const list = vi.fn(async () => [{ name: 'walk_reader', label: 'Walk Reader' }]);
    const listDrafts = vi.fn(async () => []);
    const taken = await findTakenIdentifier({ list, listDrafts } as never, 'permission', 'walk_reader', 'en', { packageId: 'com.acme.crm' });
    expect(list).toHaveBeenCalledWith('permission', { packageId: 'com.acme.crm' });
    expect(listDrafts).toHaveBeenCalledWith({ type: 'permission', packageId: 'com.acme.crm' });
    expect(taken).toEqual({ name: 'walk_reader', label: 'Walk Reader' });
  });

  it('without packageId, the reads stay unscoped as every existing caller has them', async () => {
    const list = vi.fn(async () => []);
    const listDrafts = vi.fn(async () => [{ name: 'walk_app' }]);
    const taken = await findTakenIdentifier({ list, listDrafts } as never, 'app', 'walk_app', 'en');
    expect(list).toHaveBeenCalledWith('app', {});
    expect(listDrafts).toHaveBeenCalledWith({ type: 'app' });
    expect(taken).toEqual({ name: 'walk_app', label: 'walk_app' });
  });
});

describe('findTakenIdentifier — one member of a bundle (objectstack#43566)', () => {
  const ask = (rows: unknown[], drafts: unknown[], member?: string) =>
    findTakenIdentifier({ list: async () => rows, listDrafts: async () => drafts } as never, 'email_template', 'shipped', 'en', {
      bundle: { memberField: 'locale', ...(member ? { member } : {}) },
    });
  const zh = { name: 'shipped', label: 'Chinese', locale: 'zh-CN' };
  const bare = { name: 'shipped', label: 'Bare' };

  it('a published row holds the name for its own member only', async () => {
    expect(await ask([zh], [], 'en-US')).toBeNull();
    expect(await ask([zh], [])).toBeNull();
    expect(await ask([bare, zh], [], 'zh-CN')).toEqual({ name: 'shipped', label: 'Chinese' });
    expect(await ask([zh, bare], [])).toEqual({ name: 'shipped', label: 'Bare' });
  });

  it('a draft row holds the name for the member its header names', async () => {
    const draft = { name: 'shipped', label: 'Draft', member: 'zh-CN' };
    expect(await ask([], [draft], 'en-US')).toBeNull();
    expect(await ask([], [draft], 'zh-CN')).toEqual({ name: 'shipped', label: 'Draft' });
  });
});

describe('createTakenSentence (objectstack#39998)', () => {
  const taken = { name: 'walk_reader', label: 'Walk Reader' };

  it('a permission set says engine.studio.access.createTaken', () => {
    expect(createTakenSentence('permission', 'Permission Set', taken, 'en')).toBe(
      tFormat('engine.studio.access.createTaken', 'en', taken),
    );
  });

  it('an app says the type-neutral sentence, naming the type, in either locale', () => {
    for (const locale of ['en', 'zh']) {
      const sentence = createTakenSentence('app', 'App', { name: 'walk_app', label: 'Walk App' }, locale);
      expect(sentence).toBe(tFormat('engine.studio.create.taken', locale, { type: 'App', name: 'walk_app', label: 'Walk App' }));
      expect(sentence).not.toContain('engine.studio');
      expect(sentence).toContain('walk_app');
    }
  });

  it('an item with no label of its own is named once, by its identifier (objectstack#40125)', () => {
    for (const label of ['', 'walk_app', '  ']) {
      expect(createTakenSentence('app', 'App', { name: 'walk_app', label }, 'en')).toBe(
        'This package already has an item of type App with the identifier “walk_app”. Open it, or choose another identifier.',
      );
    }
    expect(createTakenSentence('permission', 'Permission Set', { name: 'walk_reader', label: 'walk_reader' }, 'en')).toBe(
      tFormat('engine.studio.access.createTakenNoLabel', 'en', { name: 'walk_reader' }),
    );
    for (const [type, key] of [
      ['object', 'engine.studio.data.createTakenNoLabel'],
      ['flow', 'engine.studio.auto.createTakenNoLabel'],
    ] as const) {
      const sentence = createTakenSentence(type, type, { name: 'walk_x', label: '' }, 'zh');
      expect(sentence).toBe(tFormat(key, 'zh', { name: 'walk_x' }));
      expect(sentence.split('walk_x')).toHaveLength(2);
      expect(sentence).not.toContain('engine.studio');
    }
  });
});
