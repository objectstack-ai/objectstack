/**
 * objectstack#27521 (Studio row 38) — the Studio access refusal says who
 * grants access.
 *
 * A member who opened a Studio URL read "You need Studio access to open
 * Studio." and nothing about where that access comes from. The `en` and `zh`
 * sentences now name an administrator and the Setup page where a set is
 * assigned. Since the Setup regroup (epic #39050) that entry sits under
 * Access & Sharing, and the sentence names the whole path, group included
 * (#39381, swept by #39768). The grants page left the menu
 * (objectstack#41584): a set is now granted from its own page, under the
 * Permission Sets entry, so the sentence names that entry.
 */
import { describe, it, expect } from 'vitest';
import { builtInLocales } from '../locales';

const sentence = (lang: 'en' | 'zh-Hans') =>
  (builtInLocales[lang] as unknown as { console: { studio: { accessRequired: string } } }).console.studio.accessRequired;

describe('the Studio access refusal names who grants it (objectstack#27521)', () => {
  it('en: an administrator, in Setup → Access & Sharing → Permission Sets', () => {
    expect(sentence('en')).toMatch(/^You need App Studio access to open App Studio\./u);
    expect(sentence('en')).toMatch(/administrator/u);
    expect(sentence('en')).toMatch(/Setup → Access & Sharing → Permission Sets\./u);
  });

  it('zh: 管理员，在「系统设置 → 权限与共享 → 权限集」', () => {
    expect(sentence('zh-Hans')).toMatch(/管理员/u);
    expect(sentence('zh-Hans')).toMatch(/系统设置 → 权限与共享 → 权限集”/u);
  });
});
