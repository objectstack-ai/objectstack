// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46993] `II18nService.getAuthoredTranslations`: what an organization stored,
 * told apart from what the packages shipped, in both engines.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { FileI18nAdapter } from './file-i18n-adapter.js';

const label = (text: string) => ({ objects: { sys_user: { label: text } } });

describe.each([
  ['FileI18nAdapter', () => new FileI18nAdapter()],
  ['createMemoryI18n', () => createMemoryI18n()],
])('[#46993] %s.getAuthoredTranslations', (_engine, create) => {
  it('answers the stored layer alone, while the merged read answers both', () => {
    const engine = create();
    engine.loadTranslations('zh-CN', { ...label('用户'), shipped: '随包' });
    engine.replaceAuthoredTranslations({ 'zh-CN': label('成员') });
    expect(engine.getAuthoredTranslations('zh-CN')).toEqual(label('成员'));
    expect(engine.getTranslations('zh-CN')).toEqual({ ...label('成员'), shipped: '随包' });
  });

  it('answers one language under each of its spellings, and no other language', () => {
    const engine = create();
    engine.replaceAuthoredTranslations({ 'zh-CN': label('成员') });
    expect(engine.getAuthoredTranslations('zh-Hans')).toEqual(label('成员'));
    expect(engine.getAuthoredTranslations('zh-Hant')).toEqual({});
    expect(engine.getAuthoredTranslations('en')).toEqual({});
  });

  it('answers nothing for shipped translations, and nothing once the stored ones are gone', () => {
    const engine = create();
    engine.loadTranslations('zh-CN', label('用户'));
    expect(engine.getAuthoredTranslations('zh-CN')).toEqual({});
    engine.replaceAuthoredTranslations({ 'zh-CN': label('成员') });
    engine.replaceAuthoredTranslations({});
    expect(engine.getAuthoredTranslations('zh-CN')).toEqual({});
  });
});
