// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41095 — what a Chinese-speaking admin's first package showed in
 * Studio, item by item, pinned on the strings the screens read:
 *
 *   1. 新建软件包 · 类型 read `app`, the raw enum value. The package form's
 *      `type` row is a spec-derived select whose options go through
 *      `translateEnumOption('type', …)`; zh had labels only for the flow-edge
 *      `type` values. Pinned over EVERY value `ManifestSchema.type` declares,
 *      so a package type added to the spec without a zh label turns this red.
 *   3. Studio's empty lists read 「暂无 对象 条目」 and 「…创建第一个 对象。」: the
 *      zh rows carried the spaces English needs around `{type}`.
 *   7. The "no project packages" empty state (Studio lists and the metadata
 *      directory) was hard-coded English; it reads catalogue keys now.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { ManifestSchema } from '@objectstack/spec/kernel';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { t, tFormat, translateEnumOption } from './i18n';

await loadStudioCatalogue('zh');

const here = dirname(fileURLToPath(import.meta.url));

/** The package `type` values, as the spec declares them (the form's own source). */
const PACKAGE_TYPES = (ManifestSchema.shape.type as unknown as { options: string[] }).options;

describe('item 1 — the package type select shows a label, not the raw value', () => {
  it('the spec declares the values this pin walks (control)', () => {
    expect(PACKAGE_TYPES).toContain('app');
    expect(PACKAGE_TYPES.length).toBeGreaterThan(5);
  });

  it.each(PACKAGE_TYPES)('zh labels `%s`', (value) => {
    const label = translateEnumOption('type', value, 'zh-CN');
    expect(label).not.toBe(value);
    expect(label).toMatch(/[一-鿿]/);
  });

  it('`app` reads 应用', () => {
    expect(translateEnumOption('type', 'app', 'zh-CN')).toBe('应用');
  });

  it('en keeps the value (no en row is reachable, by construction)', () => {
    expect(translateEnumOption('type', 'app', 'en')).toBe('app');
  });
});

describe('item 3 — zh empty states put no Latin spacing around the type name', () => {
  it('the empty list title', () => {
    expect(tFormat('engine.list.emptyType', 'zh-CN', { type: '对象' })).toBe('暂无对象');
  });

  it('the create hint', () => {
    expect(tFormat('engine.list.createHint', 'zh-CN', { type: '权限集' })).toBe('点击上方"新建"创建第一个权限集。');
    // Studio's button reads `engine.list.createNamed`; its hint quotes that text whole.
    const button = tFormat('engine.list.createNamed', 'zh-CN', { type: '权限集' });
    expect(tFormat('engine.list.createNamedHint', 'zh-CN', { type: '权限集' })).toBe(`点击上方「${button}」创建第一个。`);
  });

  it('CONTROL: English keeps its spaces', () => {
    expect(tFormat('engine.list.emptyType', 'en', { type: 'object' })).toBe('No object items registered');
  });
});

describe('item 7 — the "no project packages" empty state is translated', () => {
  it.each(['engine.list.noProjectPackages', 'engine.list.noProjectPackagesHint'])('%s has en and zh text', (key) => {
    const en = t(key, 'en');
    const zh = t(key, 'zh-CN');
    expect(en).not.toBe(key);
    expect(zh).not.toBe(key);
    expect(zh).not.toBe(en);
    expect(zh).toMatch(/[一-鿿]/);
  });

  it.each(['ResourceListPage.tsx', 'DirectoryPage.tsx'])('%s draws it from the catalogue, not a literal', (file) => {
    const source = readFileSync(join(here, file), 'utf8');
    expect(source).not.toContain('No project packages installed');
    expect(source).toContain("t('engine.list.noProjectPackages', locale)");
    expect(source).toContain("t('engine.list.noProjectPackagesHint', locale)");
  });
});
