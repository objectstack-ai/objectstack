// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #41414 PR 2b: a child FK's `inlineTitle` / `relatedListTitle` and their
// overlays at `objects.<child>.fields.<field>.*` retired in 19.1 (the layout
// ruling of #41407). The titles live on the parent now: a `relatedLists`
// entry's `label` (translated at `_relatedLists.<list>.label`) and the placing
// field group's `label` (translated at `_sections.<group>.label`). This file
// replaces the two slot suites the retirement removed.

import { describe, expect, it } from 'vitest';
import { FieldTranslationSchema, ObjectTranslationDataSchema, TranslationDataSchema } from './translation.zod';
import { translateObject } from './i18n-resolver';

describe('the FK layout title overlays are retired', () => {
  it('a bundle refuses both slots under a field, at the bundle and the per-object doors, naming the new address', () => {
    for (const slot of ['inlineTitle', 'relatedListTitle'] as const) {
      const field = FieldTranslationSchema.safeParse({ [slot]: '明细' });
      expect(field.success, slot).toBe(false);
      const message = field.success ? '' : field.error.issues[0]!.message;
      expect(message).toContain('19.1.0');
      expect(message).toContain(slot === 'inlineTitle' ? '_sections.GROUP.label' : '_relatedLists.LIST.label');
      expect(ObjectTranslationDataSchema.safeParse({ fields: { order: { [slot]: '明细' } } }).success, slot).toBe(false);
      expect(TranslationDataSchema.safeParse({ objects: { line: { fields: { order: { [slot]: '明细' } } } } }).success, slot)
        .toBe(false);
    }
  });

  it('the new homes parse: `_relatedLists.<list>.label` and `_sections.<group>.label` under the parent', () => {
    expect(ObjectTranslationDataSchema.safeParse({
      _relatedLists: { order_line: { label: '订单明细' } },
      _sections: { lines: { label: '明细' } },
    }).success).toBe(true);
  });

  it('the parent\'s relatedLists entry label is what translates the list title; the child field is served as authored', () => {
    const bundle = { 'zh-CN': { objects: { order: { _relatedLists: { order_line: { label: '订单明细' } } } } } };
    const parent = translateObject(
      { name: 'order', label: 'Order', fields: {}, relatedLists: [{ list: 'order_line', label: 'Order Lines' }, '*'] },
      bundle as never,
      { locale: 'zh-CN' },
    );
    expect(parent.relatedLists).toEqual([{ list: 'order_line', label: '订单明细' }, '*']);
    const child = { name: 'order_line', label: 'Order Line', fields: { order: { name: 'order', label: 'Order', type: 'master_detail' } } };
    expect(translateObject(child, undefined, { locale: 'zh-CN' }).fields).toEqual(child.fields);
  });
});
