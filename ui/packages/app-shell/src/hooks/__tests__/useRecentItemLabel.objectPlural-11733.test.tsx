/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11733 — a recent `object` entry is named with the object's PLURAL
 * label; and (objectstack#40629) so is an unlabelled navigation entry for the
 * object, while a record-scoped noun stays singular.
 *
 * A recent object entry opens the object's LIST (`useTrackRouteAsRecent`
 * records `href: …/<object>`), so it is named as that list page is titled
 * since objectui#11696: `objectPluralLabel` over the object's cached metadata.
 * It used to ask `useNavTargetLabel`, whose object rung was then the spec's
 * step 3 for an unlabelled nav entry — "the object's label", the singular.
 *
 * The maintainer's 「同意方案 A」 (objectstack#40629) amended that rung: an
 * unlabelled object entry opens the same list, so it inherits the same plural
 * (`pluralLabel`, else `label`). The second block below pins the amended rung
 * — the Acceptance of that card — and the singular that record-scoped
 * surfaces now read through `useObjectRecordNoun`.
 *
 * The `zh-CN` plural differs from the `zh-CN` label on purpose, so each
 * assertion can tell which key was read; the no-plural object is the control.
 *
 * Direction, written before the run: with the recent-item object kind put back
 * on the singular, the two plural cells RED (`Project` / `项目`); with the
 * object rung of `useNavTargetLabel` put back on `objectLabel` / the served
 * `label`, the nav-entry plural cells RED and the no-plural control GREEN.
 */

import { describe, it, expect } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { useRecentItemLabel } from '../useRecentItemLabel';
import { resolveNavItemLabel } from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';
import { useNavTargetLabel, useObjectRecordNoun } from '../useNavTargetLabel';
import type { RecentItem } from '../../context/RecentItemsProvider';

type Lang = 'en' | 'zh-CN';

/**
 * The served objects, per language: the server translates what it serves
 * under the request's language from the same catalog the console loads, so a
 * zh-CN session holds the zh-CN answer (objectstack#30311).
 */
const SERVED_PROJECT = {
  en: { name: 'showcase_project', label: 'Project', pluralLabel: 'Projects' },
  'zh-CN': { name: 'showcase_project', label: '项目', pluralLabel: '项目清单' },
} as const;

function metadata(lang: Lang, objects: readonly unknown[] = [SERVED_PROJECT[lang], { name: 'showcase_note', label: 'Note' }]) {
  return {
    apps: [],
    objects,
    dashboards: [],
    reports: [],
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
    getTypeStatus: () => 'ready' as const,
  };
}

function wrapper(lang: Lang, objects?: readonly unknown[]) {
  const i18n = createI18n({
    defaultLanguage: lang,
    detectBrowserLanguage: false,
    resources: { 'zh-CN': { showcase: { objects: { showcase_project: { label: '项目', pluralLabel: '项目清单' } } } } },
  });
  // The instance really booted in the language under test.
  expect(i18n.language).toBe(lang);
  return ({ children }: { children: ReactNode }) => (
    <I18nProvider instance={i18n} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata(lang, objects) as never}>{children}</MetadataCtx.Provider>
    </I18nProvider>
  );
}

const at = '2026-10-06T09:00:00.000Z';
const recent = (name: string): RecentItem => ({ id: `object:${name}`, type: 'object', name, href: `/apps/demo/${name}`, visitedAt: at });

function recentLabel(lang: Lang, name: string): string {
  const { result } = renderHook(() => useRecentItemLabel(), { wrapper: wrapper(lang) });
  return result.current(recent(name));
}

describe('useRecentItemLabel — a recent object entry names the list with the plural (objectui#11733)', () => {
  it('en: "Projects"', () => {
    expect(recentLabel('en', 'showcase_project')).toBe('Projects');
  });

  it('zh-CN: the translated plural', () => {
    expect(recentLabel('zh-CN', 'showcase_project')).toBe('项目清单');
  });

  it('control: an object that declares no plural is named by its label', () => {
    expect(recentLabel('en', 'showcase_note')).toBe('Note');
  });

  it('an object the metadata does not hold still shows its machine name', () => {
    expect(recentLabel('en', 'showcase_gone')).toBe('showcase_gone');
  });
});

/** The text the sidebar draws for `item` — `resolveNavItemLabel` over the console's resolver. */
function navText(lang: Lang, item: NavigationItem, objects?: readonly unknown[]): string {
  const { result } = renderHook(() => useNavTargetLabel({ byName: true }), { wrapper: wrapper(lang, objects) });
  return resolveNavItemLabel(item, (key) => key, result.current, lang);
}

const PROJECT_ENTRY = { id: 'nav_projects', type: 'object', objectName: 'showcase_project' } as NavigationItem;

describe('useNavTargetLabel — an unlabelled object entry inherits the PLURAL (objectstack#40629, 「同意方案 A」)', () => {
  it('en: the served pluralLabel, "Projects"', () => {
    expect(navText('en', PROJECT_ENTRY)).toBe('Projects');
  });

  it('zh-CN: the served, translated plural — drawn as given', () => {
    expect(navText('zh-CN', PROJECT_ENTRY)).toBe('项目清单');
  });

  it('CONTROL: an object that declares no pluralLabel renders its label', () => {
    expect(navText('en', { id: 'nav_notes', type: 'object', objectName: 'showcase_note' } as NavigationItem)).toBe('Note');
  });

  it('a present label renders verbatim — never replaced by the plural', () => {
    expect(navText('en', { ...PROJECT_ENTRY, label: 'My work' } as NavigationItem)).toBe('My work');
  });

  it('an entry naming a view the metadata does not label falls to the same plural', () => {
    expect(navText('en', { ...PROJECT_ENTRY, viewName: 'all' } as NavigationItem)).toBe('Projects');
  });

  it("a renamed pluralLabel shows on the next load (render-time inheritance, nothing stored)", () => {
    const renamed = [{ name: 'showcase_project', label: 'Project', pluralLabel: 'Initiatives' }];
    expect(navText('en', PROJECT_ENTRY)).toBe('Projects');
    expect(navText('en', PROJECT_ENTRY, renamed)).toBe('Initiatives');
  });

  it('an object no read has served yet takes the bundle plural', () => {
    expect(navText('zh-CN', PROJECT_ENTRY, [])).toBe('项目清单');
  });

  it('an object nothing names still shows its machine name', () => {
    expect(navText('en', { id: 'nav_gone', type: 'object', objectName: 'showcase_gone' } as NavigationItem)).toBe('showcase_gone');
  });

  it("a record-scoped noun stays singular (useObjectRecordNoun): a record row's object is not a list", () => {
    const en = renderHook(() => useObjectRecordNoun(), { wrapper: wrapper('en') });
    expect(en.result.current('showcase_project')).toBe('Project');
    const zh = renderHook(() => useObjectRecordNoun(), { wrapper: wrapper('zh-CN') });
    expect(zh.result.current('showcase_project')).toBe('项目');
    expect(en.result.current('showcase_gone')).toBeUndefined();
  });
});
