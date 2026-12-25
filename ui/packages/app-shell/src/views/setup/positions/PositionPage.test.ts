// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The restore-to-app-default confirm on a position's page (objectstack#42353):
 * its body is two or three whole sentences. English must put a space between
 * them ("…you added. Brings back…"); Chinese closes each with 「。」 and puts
 * nothing between them. The body used to be joined with `''` in both locales,
 * so English read "you added.Brings back".
 */

import { describe, expect, it } from 'vitest';

// PositionPage.tsx reaches these through dynamic imports deep in its graph;
// pay their first load during collection, not inside a test's clock
// (check:test-source-alias).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';

import { joinSentences, restoreConfirmBody as confirmBodyOf } from './PositionPage.js';
import { accessOverviewCopy } from '../accessOverview/accessOverviewCopy.js';
import { permissionSetsCopy } from '../permission-sets/permissionSetsCopy.js';
import { upgradeNoticesCopy } from '../upgradeNotices/upgradeNoticesCopy.js';
import { membersCopy } from './members/membersCopy.js';
import { fill, positionsCopy } from './positionsCopy.js';
import { twoLanguageSay } from './setupAccessWords.js';

const restoreConfirmBody = (locale: string, counts: Parameters<typeof confirmBodyOf>[1]) =>
  confirmBodyOf({ locale, c: twoLanguageSay('positions', locale) }, counts);

describe('restore-to-app-default confirm body (#42353)', () => {
  it('separates the English sentences with a space', () => {
    expect(restoreConfirmBody('en-US', { added: 2, removed: 3, people: 5 })).toBe(
      'Takes off the 2 permission sets you added. Brings back the 3 permission sets of the app. It takes effect at once for 5 people.',
    );
  });

  it('keeps the Chinese sentences as they read today, with nothing between them', () => {
    expect(restoreConfirmBody('zh-CN', { added: 2, removed: 3, people: 5 })).toBe(
      '去掉你添加的 2 份权限集。恢复应用自带的 3 份权限集。5 人立即生效。',
    );
  });

  it('leaves out a sentence with no sets, and names unknown holders', () => {
    expect(restoreConfirmBody('en', { added: 0, removed: 1, people: null })).toBe(
      'Brings back the 1 permission set of the app. It takes effect at once for holders of this position.',
    );
    expect(restoreConfirmBody('zh-CN', { added: 1, removed: 0, people: null })).toBe(
      '去掉你添加的 1 份权限集。担任这个岗位的人立即生效。',
    );
  });

  it('never runs an English full stop into the next word', () => {
    const body = restoreConfirmBody('en-US', { added: 4, removed: 4, people: 9 });
    expect(body).not.toMatch(/\.[A-Z]/);
  });

  it('joinSentences drops empty parts and picks the locale separator', () => {
    expect(joinSentences('en', ['A.', '', 'B.'])).toBe('A. B.');
    expect(joinSentences('zh-CN', ['甲。', '', '乙。'])).toBe('甲。乙。');
  });
});

describe('a count of 1 in the English copy (#42386)', () => {
  it('the restore confirm reads in the singular; Chinese reads as before', () => {
    expect(restoreConfirmBody('en-US', { added: 1, removed: 1, people: 1 })).toBe(
      'Takes off the 1 permission set you added. Brings back the 1 permission set of the app. It takes effect at once for 1 person.',
    );
    expect(restoreConfirmBody('zh-CN', { added: 1, removed: 1, people: 1 })).toBe(
      '去掉你添加的 1 份权限集。恢复应用自带的 1 份权限集。1 人立即生效。',
    );
  });

  it('fill picks the singular for 1 only, and leaves a token with no value as written', () => {
    const template = '{n} {n|person|people}';
    expect([0, 1, 2].map((n) => fill(template, { n }))).toEqual(['0 people', '1 person', '2 people']);
    expect(fill(template, {})).toBe(template);
  });

  it('the holders phrase has no capital where it stands in mid-sentence', () => {
    const t = positionsCopy('en');
    for (const key of ['remove.whoEveryone', 'remove.whoUnknown', 'delete.whoUnknown'] as const) {
      const body = t[key === 'delete.whoUnknown' ? 'delete.body' : 'remove.body'];
      expect(body.startsWith('{who}'), key).toBe(false);
      expect(t[key][0], key).toBe(t[key][0].toLowerCase());
    }
    expect(fill(t['remove.body'], { who: twoLanguageSay('positions', 'en')('remove.whoCount', { count: 1 }) })).toBe(
      'What this permission set grants ends at once for 1 person, unless they also get it from another position.',
    );
    expect(fill(t['delete.body'], { who: t['delete.whoUnknown'] })).toBe(
      'What this position grants ends at once for its holders. The permission sets themselves are not deleted. This cannot be undone.',
    );
  });

  it('no English text puts a plural noun straight after a count, and no Chinese text has a singular form', () => {
    const ONE = { n: 1, count: 1, people: 1, positions: 1, holders: 1, total: 1, unchanged: 1, shown: 1 };
    for (const copy of [positionsCopy, permissionSetsCopy, membersCopy, accessOverviewCopy, upgradeNoticesCopy] as Array<(locale: string) => Record<string, string>>) {
      // A plural family is read by its slots: 1 takes `_one`, never the base key or `_other`.
      const table = copy('en');
      const read = Object.entries(table).filter(([key]) => !(`${key}_one` in table) && !key.endsWith('_other'));
      const ones = read.map(([key, text]) => [key, fill(text, ONE)]);
      expect(ones.filter(([, text]) => /\b1 (\w+ )?(people|members|positions|sets|suggestions|cells|fields|days|objects|notices|adjustments)\b|\(s\)/.test(text))).toEqual([]);
      expect(Object.values(copy('zh-CN')).filter((text) => text.includes('|'))).toEqual([]);
    }
  });

  it('the access impact list agrees with a count of 1, and with a larger one (#42386)', () => {
    const c = twoLanguageSay('accessOverview', 'en');
    const say = (key: Parameters<typeof c>[0], ...counts: Array<Record<string, string | number>>) => counts.map((vars) => c(key, vars));
    const people = (count: number) => c('people', { count });
    expect(say('impact.total', { total: 1, people: people(1) }, { total: 1, people: people(3) })).toEqual([
      'It reaches 1 person and affects 1:',
      'It reaches 3 people and affects 1:',
    ]);
    expect(say('impact.unchanged', { count: 1 }, { count: 2 })).toEqual(['1 person has no change.', '2 people have no change.']);
    const changed = (count: number) => c('impact.changedPeople', { count });
    expect(say('impact.changedStillAllowed', { count: 1, people: changed(1) }, { count: 2, people: changed(3) })).toEqual([
      'Of the 1 person who changes, 1 keeps some or all of what this takes away through another source.',
      'Of the 3 people who change, 2 keep some or all of what this takes away through another source.',
    ]);
  });
});
