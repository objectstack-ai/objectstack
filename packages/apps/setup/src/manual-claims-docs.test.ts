// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0046 §6.7] Every doc this package registers is claimed by its manual,
 * and gated as the manual is.
 *
 * The Setup manual claims its pages by the package's doc namespace
 * (`include: 'setup_*'`), and nothing else holds the package's docs to that
 * prefix: `docs/namespace-prefix` runs in `os build`, and this package is built
 * by tsup. So this pin reads what the plugin really registers, the shipped
 * constants and nothing copied, and resolves the audiences the docs doors
 * resolve. A doc named outside the prefix is claimed by no book and falls back
 * to `org`; the constant put back to `'*'` also claims the control doc bound to
 * no package. Either turns this red.
 */

import { describe, expect, it } from 'vitest';
import { resolveDocAudiences, translateBook, type AudienceBook, type ResolverDoc } from '@objectstack/spec/system';
import { en, zhCN, SETUP_NAV_CONTRIBUTIONS, SetupAppTranslations } from '@objectstack/platform-objects/apps';
import {
  createSetupAppPlugin,
  SETUP_ACCESS_DOC,
  SETUP_APP_PACKAGE_ID,
  SETUP_GO_LIVE_DOC,
  SETUP_INSTALL_UPGRADE_DOC,
  SETUP_MANUAL_BOOK,
  SETUP_OVERVIEW_DOC,
} from './index.js';

interface RegisteredDoc {
  name: string;
  label?: string;
  content: string;
  translations?: Record<string, { label?: string; description?: string; content: string }>;
}

interface Registered {
  id: string;
  docs: RegisteredDoc[];
  books: AudienceBook[];
}

async function registeredManifest(): Promise<Registered> {
  const registered: Registered[] = [];
  const manifest = { register: (m: Registered) => registered.push(m) };
  await createSetupAppPlugin().start({ getService: (name: string) => (name === 'manifest' ? manifest : undefined) });
  expect(registered, 'start() registers one manifest').toHaveLength(1);
  return registered[0]!;
}

describe('setup_manual claims every doc @objectstack/setup registers', () => {
  it('registers the manual beside its docs', async () => {
    const m = await registeredManifest();
    expect(m.id).toBe(SETUP_APP_PACKAGE_ID);
    expect(m.books).toEqual([SETUP_MANUAL_BOOK]);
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
      expect(audiences.get(doc.name), `${doc.name} is not claimed by setup_manual`).toEqual([SETUP_MANUAL_BOOK.audience]);
    }
    expect(audiences.get('unbound_page'), 'the manual claims a doc bound to no package').toEqual(['org']);
  });
});

/**
 * The manual's pages name screens, buttons and lists, and a name the product
 * does not show sends an administrator looking for a page that is not there.
 * Each pin below reads the name from the declaration the screen is drawn from
 * (the Setup app's navigation labels and the object labels, per language), so
 * a renamed entry turns the page that still uses the old name red, and the
 * zh page is held to the labels the zh screens show.
 *
 * What these cannot hold: the rules a page states about `ui/` (the marketplace
 * and Studio screens) and about the security, sharing and approvals plugins.
 * This package depends on none of them; each doc's header names the code its
 * statements were read from.
 */

type Labelled = Record<string, { label?: string } | undefined>;
interface ObjectLabels {
  fields?: Labelled;
  _actions?: Labelled;
  _views?: Labelled;
}
interface Bundle {
  apps: { setup: { label: string; navigation: Labelled } };
  objects: Record<string, ObjectLabels | undefined>;
}

const BUNDLES: Record<'en' | 'zh', Bundle> = {
  en: en as unknown as Bundle,
  zh: zhCN as unknown as Bundle,
};

/** A page's body in one language: the base is English, `translations.zh` the Chinese. */
function body(doc: RegisteredDoc, locale: 'en' | 'zh'): string {
  const text = locale === 'en' ? doc.content : doc.translations?.zh?.content;
  expect(text, `${doc.name} has no ${locale} body`).toBeTruthy();
  return text!;
}

/** Every bold span of a page, with a span wrapped over two lines read as one. */
function boldSpans(markdown: string): string[] {
  return [...markdown.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]!.replace(/\s*\n\s*/g, ' ').trim());
}

/** The navigation id carrying `label` under `prefix`, in one language's bundle. */
function navIdOf(bundle: Bundle, prefix: 'group_' | 'nav_', label: string): string | undefined {
  return Object.entries(bundle.apps.setup.navigation).find(([id, node]) => id.startsWith(prefix) && node?.label === label)?.[0];
}

/**
 * The menu paths a page names, as `[group id, entry id]`: every bold span that
 * opens with the Setup app's own name in that language and an arrow.
 */
function menuPaths(doc: RegisteredDoc, locale: 'en' | 'zh'): Array<[string, string]> {
  const bundle = BUNDLES[locale];
  const app = bundle.apps.setup.label;
  return boldSpans(body(doc, locale))
    .filter((span) => span.startsWith(`${app} → `))
    .map((span) => {
      const parts = span.split(' → ');
      expect(parts, `${doc.name} (${locale}): "${span}" is not app → group → entry`).toHaveLength(3);
      const group = navIdOf(bundle, 'group_', parts[1]!);
      const entry = navIdOf(bundle, 'nav_', parts[2]!);
      expect(group, `${doc.name} (${locale}): Setup has no group labelled "${parts[1]}"`).toBeDefined();
      expect(entry, `${doc.name} (${locale}): Setup has no entry labelled "${parts[2]}"`).toBeDefined();
      return [group!, entry!];
    });
}

/** The group each entry this package's own contributions declare sits in. */
const DECLARED_GROUP = new Map<string, string>(
  SETUP_NAV_CONTRIBUTIONS.flatMap((c) => (c.items ?? []).map((item): [string, string] => [String(item.id), c.group ?? ''])),
);

describe('the Setup manual names the menu by the labels Setup shows', () => {
  it('every menu path of every page is a group and an entry of the Setup app, in English and in Chinese', async () => {
    const m = await registeredManifest();
    let named = 0;
    for (const doc of m.docs) {
      const enPaths = menuPaths(doc, 'en');
      const zhPaths = menuPaths(doc, 'zh');
      // The Chinese page sends the reader to the same screens, in the same order.
      expect(zhPaths, `${doc.name}: the zh page names other menu paths than the English one`).toEqual(enPaths);
      for (const [group, entry] of enPaths) {
        // An entry another package contributes is held to its label alone.
        const declared = DECLARED_GROUP.get(entry);
        if (declared !== undefined) expect(declared, `${doc.name}: ${entry} is not under ${group}`).toBe(group);
      }
      named += enPaths.length;
    }
    expect(named, 'a manual naming no menu path pins nothing').toBeGreaterThan(0);
  });

  it('the three administrator pages each name at least one menu path', () => {
    for (const doc of [SETUP_GO_LIVE_DOC, SETUP_ACCESS_DOC, SETUP_INSTALL_UPGRADE_DOC] as RegisteredDoc[]) {
      expect(menuPaths(doc, 'en').length, `${doc.name} names no menu path`).toBeGreaterThan(0);
    }
  });

  it('a link from one page to another names a page this package registers', async () => {
    const m = await registeredManifest();
    const names = new Set(m.docs.map((d) => d.name));
    let links = 0;
    for (const doc of m.docs) {
      for (const locale of ['en', 'zh'] as const) {
        // The console's rule (`doc-links.ts`): `./<name>.md` opens the doc `<name>`.
        for (const [, target] of body(doc, locale).matchAll(/\]\((?:\.\/)?([a-z][a-z0-9_]*)\.md(?:#[^)\s]*)?\)/g)) {
          expect(names.has(target!), `${doc.name} (${locale}) links to ${target}, which is not registered`).toBe(true);
          links += 1;
        }
      }
    }
    expect(links, 'the overview links to the three pages').toBeGreaterThan(0);
  });
});

describe('the going-live page names actions and lists by the labels their screens show', () => {
  const ACTIONS: Array<[object: string, action: string]> = [
    ['sys_user', 'create_user'],
    ['sys_user', 'ban_user'],
    ['sys_user', 'unban_user'],
    ['sys_user', 'resume_service_account'],
    ['sys_user', 'set_service_account_owner'],
    ['sys_invitation', 'invite_user'],
    ['sys_invitation', 'resend_invitation'],
    ['sys_invitation', 'copy_invitation_link'],
  ];

  it.each(['en', 'zh'] as const)('%s: each action, the Pending list and the Role field carry the bundle label', (locale) => {
    const objects = BUNDLES[locale].objects;
    const spans = new Set(boldSpans(body(SETUP_GO_LIVE_DOC as RegisteredDoc, locale)));
    const expected: Array<[what: string, label: string | undefined]> = [
      ...ACTIONS.map(([object, action]): [string, string | undefined] => [
        `${object}.${action}`,
        objects[object]?._actions?.[action]?.label,
      ]),
      ['sys_invitation list view pending', objects.sys_invitation?._views?.pending?.label],
      ['sys_invitation.role', objects.sys_invitation?.fields?.role?.label],
    ];
    for (const [what, label] of expected) {
      expect(label, `${locale}: the bundle carries no label for ${what}`).toBeTruthy();
      expect(spans.has(label!), `${locale}: the page does not name ${what} as "${label}"`).toBe(true);
    }
  });
});

describe('the Setup manual keeps to the platform vocabulary', () => {
  it('no page teaches a role hierarchy, and the overview names positions and business units', async () => {
    const m = await registeredManifest();
    for (const doc of m.docs) {
      expect(body(doc, 'en')).not.toMatch(/role hierarchy/i);
      expect(body(doc, 'zh')).not.toMatch(/角色层级/);
    }
    const overview = SETUP_OVERVIEW_DOC as RegisteredDoc;
    // The one place the word stays is the invitation's membership Role field, on the going-live page.
    expect(body(overview, 'en')).not.toMatch(/\broles?\b/i);
    expect(body(overview, 'zh')).not.toMatch(/角色/);
    expect(body(overview, 'en')).toMatch(/positions/);
    expect(body(overview, 'en')).toMatch(/business-unit tree/);
    expect(body(overview, 'zh')).toMatch(/岗位/);
    expect(body(overview, 'zh')).toMatch(/业务单元/);
  });

  it('every page carries a zh label, description and body', async () => {
    const m = await registeredManifest();
    for (const doc of m.docs) {
      const zh = doc.translations?.zh;
      expect(zh?.label, `${doc.name} has no zh label`).toBeTruthy();
      expect(zh?.description, `${doc.name} has no zh description`).toBeTruthy();
      expect(zh?.content, `${doc.name} has no zh body`).toBeTruthy();
    }
  });
});

/**
 * The documentation page shows a manual by its book's label and section names,
 * translated from `books.<name>` of the platform bundle. The book is resolved
 * here as the server does it, over the bundle the server loads.
 */
describe('the Setup manual is named in every platform language', () => {
  const served = (locale: string) => translateBook(SETUP_MANUAL_BOOK, SetupAppTranslations, { locale });

  it('reads as a manual of the app in Chinese', () => {
    const book = served('zh-CN');
    expect(book.label).toBe('系统设置手册');
    expect(book.groups.map((g) => g.label)).toEqual(['文档']);
  });

  it.each(Object.keys(SetupAppTranslations))('%s names the manual and each of its sections', (locale) => {
    const own = SetupAppTranslations[locale]?.books?.setup_manual;
    expect(own?.label).toBeTruthy();
    for (const group of SETUP_MANUAL_BOOK.groups) expect(own?.groups?.[group.key]?.label, group.key).toBeTruthy();
    // `en` is a copy of the source; every other language has a name of its own.
    if (locale === 'en') expect(served('en')).toEqual(SETUP_MANUAL_BOOK);
    else expect(own?.label).not.toBe(SetupAppTranslations[locale]?.apps?.setup?.label);
  });
});
