// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0046 §6.7] Every doc this package registers is claimed by its manual,
 * and gated as the manual is.
 *
 * The Studio manual claims its pages by the package's doc namespace
 * (`include: 'studio_*'`), and nothing else holds the package's docs to that
 * prefix: `docs/namespace-prefix` runs in `os build`, and this package is built
 * by tsup. So this pin reads what the plugin really registers, the shipped
 * constants and nothing copied, and resolves the audiences the docs doors
 * resolve. A doc named outside the prefix is claimed by no book and falls back
 * to `org`; the constant put back to `'*'` also claims the control doc bound to
 * no package. Either turns this red.
 */

import { describe, expect, it } from 'vitest';
import { resolveDocAudiences, translateBook, type AudienceBook, type ResolverDoc } from '@objectstack/spec/system';
import { en, zhCN, SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { createStudioAppPlugin, STUDIO_APP_PACKAGE_ID, STUDIO_MANUAL_BOOK, STUDIO_OVERVIEW_DOC } from './index.js';

interface Registered {
  id: string;
  docs: Array<{ name: string; label?: string }>;
  books: AudienceBook[];
}

async function registeredManifest(): Promise<Registered> {
  const registered: Registered[] = [];
  const manifest = { register: (m: Registered) => registered.push(m) };
  await createStudioAppPlugin().start({ getService: (name: string) => (name === 'manifest' ? manifest : undefined) });
  expect(registered, 'start() registers one manifest').toHaveLength(1);
  return registered[0]!;
}

describe('studio_manual claims every doc @objectstack/studio registers', () => {
  it('registers the manual beside its docs', async () => {
    const m = await registeredManifest();
    expect(m.id).toBe(STUDIO_APP_PACKAGE_ID);
    expect(m.books).toEqual([STUDIO_MANUAL_BOOK]);
    expect(m.docs.length, 'a package with no docs pins nothing').toBeGreaterThan(0);
  });

  it('gives every registered doc the manual\'s audience, and leaves a doc bound to no package alone', async () => {
    const m = await registeredManifest();
    // The metadata layer stamps each registered item with its package.
    const books: AudienceBook[] = m.books.map((b) => ({ ...b, packageId: m.id }));
    const docs: ResolverDoc[] = [
      ...m.docs.map((d) => ({ name: d.name, label: d.label, packageId: m.id })),
      // Control: a stored doc bound to no package is in every package scope.
      { name: 'unbound_page', label: 'Unbound' },
    ];
    const audiences = resolveDocAudiences(books, docs);
    for (const doc of m.docs) {
      expect(audiences.get(doc.name), `${doc.name} is not claimed by studio_manual`).toEqual([STUDIO_MANUAL_BOOK.audience]);
    }
    expect(audiences.get('unbound_page'), 'the manual claims a doc bound to no package').toEqual(['org']);
  });
});

/**
 * The overview used to say an edit is a draft only its author sees until it
 * is published. A Save in Studio publishes at once; only the AI assistant's
 * drafts wait. The statements themselves are read off the console under `ui/`,
 * which this package does not depend on, so what is held here is what this
 * package can read: the page is served in both languages, each names the app
 * by the label its screens show, and every link stays inside the package (a
 * page of another package is read by another audience).
 */
describe('the Studio overview is served in English and Chinese, under the app\'s own name', () => {
  const zh = STUDIO_OVERVIEW_DOC.translations?.zh;
  const appLabel = (bundle: unknown): string =>
    (bundle as { apps: { studio: { label: string } } }).apps.studio.label;

  it('carries a zh label, description and body', () => {
    expect(zh?.label).toBeTruthy();
    expect(zh?.description).toBeTruthy();
    expect(zh?.content).toBeTruthy();
  });

  it('each language opens with the Studio app\'s label in that language', () => {
    expect(STUDIO_OVERVIEW_DOC.content.startsWith(`# ${appLabel(en)} `)).toBe(true);
    expect(zh!.content.startsWith(`# ${appLabel(zhCN)}`)).toBe(true);
  });

  it('links to no page outside this package', async () => {
    const m = await registeredManifest();
    const names = new Set(m.docs.map((d) => d.name));
    for (const text of [STUDIO_OVERVIEW_DOC.content, zh!.content]) {
      for (const [, target] of text.matchAll(/\]\((?:\.\/)?([a-z][a-z0-9_]*)\.md(?:#[^)\s]*)?\)/g)) {
        expect(names.has(target!), `the overview links to ${target}, which this package does not register`).toBe(true);
      }
    }
  });
});

/**
 * The documentation page shows a manual by its book's label and section names,
 * translated from `books.<name>` of the platform bundle. The book is resolved
 * here as the server does it, over the bundle the server loads.
 */
describe('the Studio manual is named in every platform language', () => {
  const served = (locale: string) => translateBook(STUDIO_MANUAL_BOOK, SetupAppTranslations, { locale });

  it('reads as a manual of the app in Chinese', () => {
    const book = served('zh-CN');
    expect(book.label).toBe('应用搭建手册');
    expect(book.groups.map((g) => g.label)).toEqual(['文档']);
  });

  it.each(Object.keys(SetupAppTranslations))('%s names the manual and each of its sections', (locale) => {
    const own = SetupAppTranslations[locale]?.books?.studio_manual;
    expect(own?.label).toBeTruthy();
    for (const group of STUDIO_MANUAL_BOOK.groups) expect(own?.groups?.[group.key]?.label, group.key).toBeTruthy();
    // `en` is a copy of the source; every other language has a name of its own.
    if (locale === 'en') expect(served('en')).toEqual(STUDIO_MANUAL_BOOK);
    else expect(own?.label).not.toBe(SetupAppTranslations[locale]?.apps?.studio?.label);
  });
});
