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

import { joinSentences, restoreConfirmBody } from './PositionPage.js';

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
      'Brings back the 1 permission sets of the app. It takes effect at once for Holders of this position.',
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
