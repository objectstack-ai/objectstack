// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `slugHan` — the display-name → machine-name step every create door shares
 * (ruling Q1 = A on objectstack#39156): `slugify`, with Chinese romanised
 * first by the lazily loaded `romanizeHan`.
 *
 * The romaniser's state is module-wide, as it is in the Console. The `unit`
 * project runs files with `isolate: false`, so an earlier file in the same
 * worker may already have loaded the dictionary into the shared instance: the
 * "before" describe therefore reads a fresh instance (`vi.resetModules()` + a
 * dynamic import), never the one other files share. The door-level pins (each
 * Studio sanitizer over romanised text, the dictionary failing to load) stay
 * in app-shell beside the doors, reading this module through app-shell's
 * re-export.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadHanRomanizer, romanizeHan, romanizeHanByCharacter, romanizerPending, slugify } from './slugHan';
import * as entry from './index';

/** The `slugify` transform as every door applies it. */
const slug = (label: string) => slugify(romanizeHan(label));

describe('slugify', () => {
  it('turns a Latin label into a snake_case identifier', () => {
    expect(slugify('After Sales')).toBe('after_sales');
    expect(slugify('  Tier-1 / Support  ')).toBe('tier_1_support');
    expect(slugify('Café Owner')).toBe('cafe_owner');
  });

  it('prefixes a leading digit and clamps to 64 characters', () => {
    expect(slugify('2nd Line')).toBe('n_2nd_line');
    const long = slugify('word '.repeat(30));
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long.endsWith('_')).toBe(false);
  });

  it('keeps nothing of a script it cannot read, so the door asks by hand', () => {
    expect(slugify('维修中心')).toBe('');
    expect(slugify('')).toBe('');
  });
});

describe('romanizeHan before the dictionary has loaded', () => {
  let fresh: typeof import('./slugHan');
  beforeAll(async () => {
    vi.resetModules();
    fresh = await import('./slugHan');
  });

  it('returns the text unchanged and reports the Chinese text as pending', () => {
    expect(fresh.romanizeHan('售后支持')).toBe('售后支持');
    expect(fresh.romanizeHanByCharacter('售后支持')).toBe('售后支持');
    expect(fresh.romanizerPending('售后支持')).toBe(true);
  });

  it('is never pending for text that needs no dictionary', () => {
    expect(fresh.romanizerPending('After Sales')).toBe(false);
    expect(fresh.romanizerPending('顧客リスト')).toBe(false);
    expect(fresh.romanizerPending('')).toBe(false);
  });

  it('derives once its own instance has loaded', async () => {
    await fresh.loadHanRomanizer();
    expect(fresh.romanizerPending('售后支持')).toBe(false);
    expect(fresh.slugify(fresh.romanizeHan('售后支持'))).toBe('shou_hou_zhichi');
  });
});

describe('romanizeHan once the dictionary has loaded', () => {
  beforeAll(() => loadHanRomanizer());

  it('derives one snake_case identifier per Chinese word', () => {
    expect(romanizerPending('维修中心')).toBe(false);
    expect(slug('维修中心')).toBe('weixiu_zhongxin');
    expect(slug('售后支持')).toBe('shou_hou_zhichi');
  });

  it('names a label as an imported column of that name is named', () => {
    // The names `external-column-names-45293.test.ts` of
    // `service-datasource` pins for the same four columns.
    expect(['客户编号', '客户名称', '联系电话', '银行'].map(slug)).toEqual([
      'kehu_bianhao', 'kehu_mingcheng', 'lianxi_dianhua', 'yinhang',
    ]);
  });

  it('reads a polyphone by its word and writes ü as v', () => {
    expect(slug('银行')).toBe('yinhang');
    expect(slug('行动')).toBe('xingdong');
    expect(slug('绿色')).toBe('lvse');
  });

  it('spells character by character, a polyphone still by its word', () => {
    expect(slugify(romanizeHanByCharacter('维保复测'))).toBe('wei_bao_fu_ce');
    expect(slugify(romanizeHanByCharacter('银行 B'))).toBe('yin_hang_b');
  });

  it('keeps Latin words and digits where they were', () => {
    expect(slug('维修Center 2号')).toBe('weixiu_center_2_hao');
  });

  it('leaves Japanese (kana-bearing) text alone', () => {
    expect(romanizeHan('顧客リスト')).toBe('顧客リスト');
    expect(slug('顧客リスト')).toBe('');
  });
});

describe('romanizeHan where the runtime has no Intl.Segmenter', () => {
  const intl = Intl as unknown as { Segmenter?: unknown };
  const original = intl.Segmenter;
  afterEach(() => {
    intl.Segmenter = original;
  });

  it("joins each character's reading with `_`", async () => {
    await loadHanRomanizer();
    intl.Segmenter = undefined;
    expect(slug('客户等级')).toBe('ke_hu_deng_ji');
  });
});

describe('the package entry', () => {
  it('exports the one implementation, not a copy', () => {
    expect(entry.slugify).toBe(slugify);
    expect(entry.romanizeHan).toBe(romanizeHan);
    expect(entry.romanizeHanByCharacter).toBe(romanizeHanByCharacter);
    expect(entry.loadHanRomanizer).toBe(loadHanRomanizer);
  });
});
