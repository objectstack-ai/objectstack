/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { resolveBookTree as specResolveBookTree, type Book as SpecBook } from '@objectstack/spec/system';
import {
  resolveBookTree,
  deriveImplicitPackageBook,
  buildBookCards,
  buildPortalBooks,
  firstDoc,
  homeBook,
  bookSlug,
  pkgOf,
  findBookContainingDoc,
  sortBooks,
  countEntries,
  type Book,
  type ResolverDoc,
} from './book-nav';

const docs: ResolverDoc[] = [
  { name: 'crm_intro', label: 'Intro', order: 1 },
  { name: 'crm_guide_lead', label: 'Leads', order: 2 },
  { name: 'crm_guide_deal', label: 'Deals', order: 1 },
  { name: 'crm_ref_api', label: 'API' },
  { name: 'misc_note' }, // matched by no rule → Uncategorized
];

describe('resolveBookTree (ADR-0046 §6)', () => {
  it('derives membership from glob include and sorts by order then label', () => {
    const book: Book = {
      name: 'crm_manual',
      label: 'CRM Manual',
      groups: [
        { key: 'start', label: 'Getting started', order: 1, include: 'crm_intro' },
        { key: 'guides', label: 'Guides', order: 2, include: 'crm_guide_*' },
      ],
    };
    const r = resolveBookTree(book, docs);
    expect(r.groups.map((g) => g.key)).toEqual(['start', 'guides', 'uncategorized']);
    // guides sorted by order: deal(1) before lead(2)
    expect(r.groups[1].entries.map((e) => e.doc)).toEqual(['crm_guide_deal', 'crm_guide_lead']);
  });

  it('a book that declares no package drops nothing — unmatched docs fall into Uncategorized last', () => {
    const book: Book = { name: 'b', groups: [{ key: 'g', label: 'G', include: 'crm_guide_*' }] };
    const r = resolveBookTree(book, docs);
    const uncategorized = r.groups.find((g) => g.key === 'uncategorized');
    expect(uncategorized?.entries.map((e) => e.doc)).toContain('misc_note');
    expect(uncategorized?.entries.map((e) => e.doc)).toContain('crm_intro');
  });

  it('first matching group wins — a doc is never duplicated across groups', () => {
    const book: Book = {
      name: 'b',
      groups: [
        { key: 'all', label: 'All', order: 1, include: 'crm_*' },
        { key: 'guides', label: 'Guides', order: 2, include: 'crm_guide_*' },
      ],
    };
    const r = resolveBookTree(book, docs);
    expect(r.groups[1].entries).toHaveLength(0); // everything already claimed by 'all'
  });

  it('honours a tag include rule', () => {
    const tagged: ResolverDoc[] = [{ name: 'd1', tags: ['start'] }, { name: 'd2' }];
    const book: Book = { name: 'b', groups: [{ key: 'g', label: 'G', include: { tag: 'start' } }] };
    const r = resolveBookTree(book, tagged);
    expect(r.groups[0].entries.map((e) => e.doc)).toEqual(['d1']);
  });

  it('explicit pages override: verbatim order, --- separator, badge, external link, ... rest', () => {
    const book: Book = {
      name: 'b',
      groups: [
        {
          key: 'curated',
          label: 'Curated',
          include: 'crm_guide_*',
          pages: [
            'crm_intro',
            '---',
            { doc: 'crm_guide_lead', label: 'Lead mgmt', badge: 'new' },
            { href: 'https://example.com', label: 'External' },
            '...', // expands to the remaining crm_guide_* (i.e. crm_guide_deal)
          ],
        },
      ],
    };
    const r = resolveBookTree(book, docs);
    const e = r.groups[0].entries;
    expect(e[0].doc).toBe('crm_intro');
    expect(e[1].separator).toBe(true);
    expect(e[2]).toMatchObject({ doc: 'crm_guide_lead', label: 'Lead mgmt', badge: 'new' });
    expect(e[3]).toMatchObject({ href: 'https://example.com', label: 'External' });
    expect(e[4].doc).toBe('crm_guide_deal'); // the rest
  });

  it('scopes include to a package when group.package / bookPackage is set', () => {
    const mixed: ResolverDoc[] = [
      { name: 'a_x', packageId: 'a' },
      { name: 'b_x', packageId: 'b' },
    ];
    const book: Book = { name: 'bk', groups: [{ key: 'g', label: 'G', include: '*', package: 'a' }] };
    const r = resolveBookTree(book, mixed);
    expect(r.groups[0].entries.map((e) => e.doc)).toEqual(['a_x']);
    // b_x is in no group, and package b is none of this book's packages, so it is
    // not this book's orphan either: no Uncategorized group (objectui#11340)
    expect(r.groups.map((g) => g.key)).toEqual(['g']);
  });
});

describe('deriveImplicitPackageBook', () => {
  it("includes only the package's own docs (scoped by name prefix when unstamped)", () => {
    const book = deriveImplicitPackageBook('crm', 'CRM');
    const r = resolveBookTree(book, docs);
    expect(r.groups[0].key).toBe('all');
    const inAll = r.groups[0].entries.map((e) => e.doc);
    // The four crm_* docs land in the implicit crm book...
    expect(inAll).toHaveLength(4);
    expect(inAll).toEqual(expect.arrayContaining(['crm_intro', 'crm_guide_lead', 'crm_guide_deal', 'crm_ref_api']));
    // ...and misc_note (package 'misc') does not.
    expect(inAll).not.toContain('misc_note');
  });
});

describe('buildPortalBooks (ADR-0046 §6.4 — no flat/book fork)', () => {
  it('synthesizes an implicit per-package book for packages without an authored one', () => {
    const authored: Book[] = [
      { name: 'crm_manual', label: 'CRM Manual', groups: [{ key: 'g', label: 'G', include: 'crm_guide_*' }] },
    ];
    const portal = buildPortalBooks(authored, docs);
    // crm has an authored book (pkg 'crm'); misc only has the implicit one.
    expect(portal.map((b) => b.name)).toContain('crm_manual');
    expect(portal.map((b) => b.name)).toContain('misc'); // implicit book keyed by packageId
    // no duplicate implicit 'crm' book, since crm_manual already owns 'crm'
    expect(portal.filter((b) => b.name === 'crm').length).toBe(0);
    // authored books lead, implicit ones follow
    expect(portal[0].name).toBe('crm_manual');
    expect(portal[portal.length - 1].name).toBe('misc');
    // implicit label is humanized, not the raw package id
    const misc = portal.find((b) => b.name === 'misc');
    expect(misc?.label).toBe('Misc');
    expect(misc?.implicit).toBe(true); // synthetic books are flagged
  });

  it('cards surface the package id as a subtitle for implicit books only', () => {
    const authored: Book[] = [
      { name: 'crm_manual', label: 'CRM Manual', description: 'd', groups: [{ key: 'g', label: 'G', include: 'crm_*' }] },
    ];
    const cards = buildBookCards(buildPortalBooks(authored, docs), docs);
    expect(cards.find((c) => c.name === 'crm_manual')?.subtitle).toBeUndefined(); // authored: has a description
    expect(cards.find((c) => c.name === 'misc')?.subtitle).toBe('misc'); // implicit: package id
  });

  it('with no authored books, every package becomes its own implicit book', () => {
    const portal = buildPortalBooks([], docs);
    expect(portal.map((b) => b.name).sort()).toEqual(['crm', 'misc']);
  });
});

describe('homeBook + bookSlug', () => {
  it('resolves a doc to its package book and exposes its url slug', () => {
    const portal = buildPortalBooks([], docs);
    const hb = homeBook('crm_intro', portal, docs);
    expect(hb?.name).toBe('crm');
    expect(bookSlug(hb!)).toBe('crm');
  });

  it('prefers an authored book over the implicit one as a doc\'s home', () => {
    const authored: Book[] = [
      { name: 'crm_manual', slug: 'manual', label: 'CRM Manual', groups: [{ key: 'g', label: 'G', include: 'crm_*' }] },
    ];
    const portal = buildPortalBooks(authored, docs);
    const hb = homeBook('crm_intro', portal, docs);
    expect(hb?.name).toBe('crm_manual');
    expect(bookSlug(hb!)).toBe('manual'); // explicit slug wins over name
  });

  it('pkgOf falls back to the name prefix when unstamped', () => {
    expect(pkgOf({ name: 'crm_intro' })).toBe('crm');
    expect(pkgOf({ name: 'crm_intro', packageId: 'override' })).toBe('override');
  });
});

describe('portal helpers', () => {
  it('sortBooks orders by order then label then index', () => {
    const books: Book[] = [
      { name: 'z', label: 'Z', order: 2 },
      { name: 'a', label: 'A', order: 1 },
      { name: 'b', label: 'B', order: 1 },
    ];
    expect(sortBooks(books).map((b) => b.name)).toEqual(['a', 'b', 'z']);
  });

  it('buildBookCards reports a deduped doc count', () => {
    const books: Book[] = [
      { name: 'm', label: 'Manual', groups: [{ key: 'g', label: 'G', include: 'crm_*' }] },
    ];
    const [card] = buildBookCards(books, docs);
    expect(card.label).toBe('Manual');
    expect(card.slug).toBe('m'); // no explicit slug → falls back to the book name
    expect(card.docCount).toBe(4); // the four crm_* docs
  });

  it('findBookContainingDoc returns the first book whose tree holds the doc', () => {
    const books: Book[] = [
      { name: 'guides', label: 'Guides', order: 1, groups: [{ key: 'g', label: 'G', include: 'crm_guide_*' }] },
      { name: 'all', label: 'All', order: 2, groups: [{ key: 'a', label: 'A', include: 'crm_*' }] },
    ];
    const hit = findBookContainingDoc(books, docs, 'crm_guide_lead');
    expect(hit?.book.name).toBe('guides');
    expect(findBookContainingDoc(books, docs, 'nonexistent')).toBeNull();
  });

  it('a doc that only lands in a book\'s synthetic Uncategorized is NOT owned by it', () => {
    // 'misc_note' matches neither book's rule → only ever in Uncategorized.
    const books: Book[] = [
      { name: 'guides', label: 'Guides', groups: [{ key: 'g', label: 'G', include: 'crm_guide_*' }] },
    ];
    expect(findBookContainingDoc(books, docs, 'misc_note')).toBeNull();
  });

  it('firstDoc prefers an *_index doc, else the first in reading order', () => {
    const withIndex = resolveBookTree(
      { name: 'b', groups: [{ key: 'g', label: 'G', include: 'crm_*' }] },
      [
        { name: 'crm_guide_lead', order: 1 },
        { name: 'crm_index', order: 9 }, // later in order, but the index wins
      ],
    );
    expect(firstDoc(withIndex)).toBe('crm_index');

    const noIndex = resolveBookTree(
      { name: 'b', groups: [{ key: 'g', label: 'G', include: 'crm_*' }] },
      [{ name: 'crm_b', order: 2 }, { name: 'crm_a', order: 1 }],
    );
    expect(firstDoc(noIndex)).toBe('crm_a'); // first by order

    // A book with no readable docs → undefined.
    expect(firstDoc({ name: 'b', label: 'B', groups: [] })).toBeUndefined();
  });

  it('countEntries ignores separators', () => {
    const groups = [
      { key: 'g', label: 'G', entries: [{ doc: 'a' }, { separator: true }, { href: 'x' }] },
    ];
    expect(countEntries(groups)).toBe(2);
  });
});

// objectstack ruling 7511624561 (ADR-0046 §6.2.1, ADR-0048 §3.3): the
// framework resolver's rule, ported — a package-scoped book prefers its own
// package's doc of a name over the environment's package-less entry of that
// name, which the `/meta/doc` list now carries beside the holders' docs.
describe('resolveBookTree — a package scope prefers its own doc over the environment\'s entry of a name', () => {
  const alpha: ResolverDoc = { name: 'shared_doc', label: 'alpha doc', packageId: 'com.qa.alpha' };
  const beta: ResolverDoc = { name: 'shared_doc', label: 'beta doc', packageId: 'com.qa.beta' };
  const entry: ResolverDoc = { name: 'shared_doc', label: 'environment doc' };
  const labels = (groups: { key: string; entries: { label?: string; doc?: string }[] }[]) =>
    Object.fromEntries(groups.map((g) => [g.key, g.entries.map((e) => e.label ?? e.doc)]));
  const pinBook = (pages: NonNullable<Book['groups']>[number]['pages']): Book => ({
    name: 'alpha_manual',
    packageId: 'com.qa.alpha',
    groups: [{ key: 'start', label: 'Start', pages }],
  });

  for (const [order, corpus] of [
    ['entry listed last', [alpha, entry]],
    ['entry listed first', [entry, alpha]],
  ] as const) {
    it(`a string pin resolves to the book package's own doc (${order})`, () => {
      expect(labels(resolveBookTree(pinBook(['shared_doc']), [...corpus]).groups)).toEqual({ start: ['alpha doc'] });
    });

    it(`a { doc } pin resolves to the book package's own doc (${order})`, () => {
      const tree = resolveBookTree(pinBook([{ doc: 'shared_doc', badge: 'new' }]), [...corpus]);
      expect(tree.groups[0].entries).toEqual([
        { doc: 'shared_doc', label: 'alpha doc', description: undefined, badge: 'new', icon: undefined },
      ]);
    });

    it(`a sibling book's claim and the Uncategorized pass list the name once (${order})`, () => {
      const other: Book = { name: 'alpha_extra', packageId: 'com.qa.alpha', groups: [{ key: 'x', label: 'X', include: 'none_*' }] };
      const tree = resolveBookTree(other, [...corpus], undefined, [other]);
      expect(labels(tree.groups)).toEqual({ x: [], uncategorized: ['alpha doc'] });
    });
  }

  // pkgOf falls back to the name prefix for a package-less doc, so an entry
  // whose prefix IS the scope's package id is in that scope; the stamp, not the
  // prefix, decides that it yields to the package's own doc.
  it('an entry whose name prefix equals the package id yields: derived, rest and orphan list the name once', () => {
    const own: ResolverDoc = { name: 'crm_intro', label: 'crm doc', packageId: 'crm' };
    const bare: ResolverDoc = { name: 'crm_intro', label: 'environment doc' };
    expect(pkgOf(bare)).toBe('crm');
    for (const corpus of [[own, bare], [bare, own]]) {
      expect(labels(resolveBookTree(deriveImplicitPackageBook('crm'), corpus).groups)).toEqual({ all: ['crm doc'] });
      const rest: Book = { name: 'crm_manual', packageId: 'crm', groups: [{ key: 's', label: 'S', include: '*', pages: ['...'] }] };
      expect(labels(resolveBookTree(rest, corpus).groups)).toEqual({ s: ['crm doc'] });
      const none: Book = { name: 'crm_manual', packageId: 'crm', groups: [{ key: 's', label: 'S', include: 'none_*' }] };
      expect(labels(resolveBookTree(none, corpus).groups)).toEqual({ s: [], uncategorized: ['crm doc'] });
    }
  });

  it('the holder\'s implicit book (dotted package id) lists only its own doc; the entry reads as its name prefix\'s package', () => {
    expect(labels(resolveBookTree(deriveImplicitPackageBook('com.qa.alpha'), [alpha, entry]).groups)).toEqual({
      all: ['alpha doc'],
    });
    expect(buildPortalBooks([], [alpha, entry]).map((b) => b.packageId)).toEqual(['com.qa.alpha', 'shared']);
  });

  it('two holders and the entry: each holder\'s book pins its own doc; a third package\'s pin gets the entry', () => {
    const corpus = [alpha, beta, entry];
    expect(labels(resolveBookTree(pinBook(['shared_doc']), corpus).groups)).toEqual({ start: ['alpha doc'] });
    expect(labels(resolveBookTree({ ...pinBook(['shared_doc']), packageId: 'com.qa.beta' }, corpus).groups)).toEqual({ start: ['beta doc'] });
    expect(labels(resolveBookTree({ ...pinBook(['shared_doc']), packageId: 'com.qa.gamma' }, corpus).groups)).toEqual({ start: ['environment doc'] });
  });

  it('two holders, no entry: a third package\'s pin still resolves (cross-package pin)', () => {
    expect(labels(resolveBookTree({ ...pinBook(['shared_doc']), packageId: 'com.qa.gamma' }, [alpha, beta]).groups)).toEqual({ start: ['beta doc'] });
  });

  it('a book with no package scope has no own doc to yield to: one doc per name, the package-less one, in either order', () => {
    const unscoped: Book = { name: 'manual', groups: [{ key: 'pins', label: 'Pins', pages: ['shared_doc'] }] };
    expect(labels(resolveBookTree(unscoped, [alpha, entry]).groups)).toEqual({ pins: ['environment doc'] });
    expect(labels(resolveBookTree(unscoped, [entry, alpha]).groups)).toEqual({ pins: ['environment doc'] });
    const derived: Book = { name: 'manual', groups: [{ key: 'all', label: 'All', include: '*' }] };
    expect(labels(resolveBookTree(derived, [alpha, entry]).groups)).toEqual({ all: ['environment doc'] });
    expect(labels(resolveBookTree(derived, [entry, alpha]).groups)).toEqual({ all: ['environment doc'] });
  });

  // The pin lookup's second step: a book of a package that ships no doc of
  // the name reads the package-less doc before any other package's.
  it('a third package\'s book pinning the name reads the package-less doc, not another package\'s', () => {
    for (const corpus of [[alpha, entry], [entry, alpha], [alpha, beta, entry], [entry, beta, alpha]]) {
      const book: Book = { ...pinBook(['shared_doc']), packageId: 'com.qa.gamma' };
      expect(labels(resolveBookTree(book, corpus).groups)).toEqual({ start: ['environment doc'] });
      const docPin: Book = { ...pinBook([{ doc: 'shared_doc' }]), packageId: 'com.qa.gamma' };
      expect(resolveBookTree(docPin, corpus).groups[0].entries[0].label).toBe('environment doc');
    }
  });
});

// The book's packages are judged as ONE set, in the port as in the framework
// resolver: a group scoped to a package that ships no doc of the name does not
// take the environment's entry in place of the book's own doc, whatever order
// the groups come in. The entry's name prefix names the non-holder group's
// package, so the port's prefix reading puts it in that group's scope too.
describe('resolveBookTree — a book whose groups carry different package scopes', () => {
  const own: ResolverDoc = { name: 'crm_intro', label: 'alpha doc', packageId: 'com.qa.alpha' };
  const entry: ResolverDoc = { name: 'crm_intro', label: 'environment doc' };
  const labels = (groups: { key: string; entries: { label?: string; doc?: string }[] }[]) =>
    Object.fromEntries(groups.map((g) => [g.key, g.entries.map((e) => e.label ?? e.doc)]));
  const groupsIn = (order: 'non-holder first' | 'own first', extra: Partial<NonNullable<Book['groups']>[number]>) => {
    const other = { key: 'crm', label: 'CRM', package: 'crm', include: '*', ...extra };
    const mine = { key: 'own', label: 'Own', include: '*', ...extra };
    return order === 'non-holder first' ? [other, mine] : [mine, other];
  };
  const bothResolvers = (book: Book, corpus: ResolverDoc[]) => ({
    port: labels(resolveBookTree(book, corpus).groups),
    spec: labels(specResolveBookTree(book as SpecBook, corpus, book.packageId).groups),
  });

  for (const order of ['non-holder first', 'own first'] as const) {
    for (const [listed, corpus] of [
      ['entry listed last', [own, entry]],
      ['entry listed first', [entry, own]],
    ] as const) {
      it(`derived membership: the name is the book's own doc, as the framework answers (${order}, ${listed})`, () => {
        const book: Book = { name: 'alpha_manual', packageId: 'com.qa.alpha', groups: groupsIn(order, {}) };
        const expected = { crm: [], own: ['alpha doc'] };
        expect(bothResolvers(book, [...corpus])).toEqual({ port: expected, spec: expected });
      });

      it(`the '...' rest: the name is the book's own doc, as the framework answers (${order}, ${listed})`, () => {
        const book: Book = { name: 'alpha_manual', packageId: 'com.qa.alpha', groups: groupsIn(order, { pages: ['...'] }) };
        const expected = { crm: [], own: ['alpha doc'] };
        expect(bothResolvers(book, [...corpus])).toEqual({ port: expected, spec: expected });
      });

      it(`explicit placement: the entry's own \`group\` does not place it in the non-holder group (${order}, ${listed})`, () => {
        const placed: ResolverDoc = { ...entry, group: 'crm' };
        const list = corpus[0] === entry ? [placed, own] : [own, placed];
        const book: Book = { name: 'alpha_manual', packageId: 'com.qa.alpha', groups: groupsIn(order, { include: 'none_*' }) };
        const expected = { crm: [], own: [], uncategorized: ['alpha doc'] };
        expect(bothResolvers(book, list)).toEqual({ port: expected, spec: expected });
      });
    }
  }

  it('CONTROL: where none of the book\'s packages ships the name, the entry is the book\'s doc of it', () => {
    const book: Book = { name: 'gamma_manual', packageId: 'com.qa.gamma', groups: groupsIn('non-holder first', {}) };
    const expected = { crm: ['environment doc'], own: [] };
    expect(bothResolvers(book, [own, entry])).toEqual({ port: expected, spec: expected });
  });
});

// The port reads a doc-name pattern as the framework resolver does: `*` is the
// only wildcard and every other character is literal, so a spelling the server
// accepts never fails to compile here.
describe('a doc-name pattern matches only what its `*` wildcards spell', () => {
  const corpus: ResolverDoc[] = [
    { name: 'crm', label: 'bare', packageId: 'com.qa.alpha' },
    { name: 'crmx', label: 'no underscore', packageId: 'com.qa.alpha' },
    { name: 'crm_?a', label: 'literal mark', packageId: 'com.qa.alpha' },
    { name: '?intro', label: 'leading mark', packageId: 'com.qa.alpha' },
  ];
  const book = (include: string): Book => ({
    name: 'patterns',
    packageId: 'com.qa.alpha',
    groups: [{ key: 'g', label: 'G', include }],
  });
  const members = (groups: { key: string; entries: { doc?: string }[] }[]) =>
    groups.filter((g) => g.key === 'g').flatMap((g) => g.entries.map((e) => e.doc));

  it.each([
    ['crm_?*', ['crm_?a']],
    ['?*', ['?intro']],
    ['crm*', ['crm', 'crm_?a', 'crmx']],
  ])('%s', (include, expected) => {
    const b = book(include);
    const port = members(resolveBookTree(b, corpus).groups);
    const spec = members(specResolveBookTree(b as SpecBook, corpus, b.packageId).groups);
    expect([...port].sort()).toEqual(expected);
    expect(port).toEqual(spec);
  });
});

// The port reads a public book's reach as the framework resolver does: its
// rules, its `...` rest and a doc's own `group` placement reach only the docs
// owned as the book is owned; any other doc only where a group pins its name.
describe('a public book reaches only the docs it owns, or names', () => {
  const corpus: ResolverDoc[] = [
    { name: 'alpha_intro', label: 'alpha intro', packageId: 'com.qa.alpha' },
    { name: 'beta_secret', label: 'beta secret', packageId: 'com.qa.beta' },
    { name: 'beta_placed', label: 'beta placed', packageId: 'com.qa.beta', group: 'start' },
    { name: 'beta_pinned', label: 'beta pinned', packageId: 'com.qa.beta' },
    { name: 'env_note', label: 'environment note' },
  ];
  const authored = (groups: { key: string; entries: { doc?: string }[] }[]) =>
    Object.fromEntries(
      groups.filter((g) => g.key !== 'uncategorized').map((g) => [g.key, g.entries.map((e) => e.doc).sort()]),
    );
  const bothResolvers = (book: Book, docs: ResolverDoc[] = corpus) => {
    const port = authored(resolveBookTree(book, docs).groups);
    const spec = authored(specResolveBookTree(book as SpecBook, docs, book.packageId).groups);
    expect(port).toEqual(spec);
    return port;
  };
  const groups: Book['groups'] = [
    { key: 'start', label: 'Start', include: '*' },
    { key: 'more', label: 'More', pages: ['beta_pinned', '...'], include: '*' },
  ];

  it('a package\'s public book reaches its own package\'s docs and the names it pins', () => {
    const book: Book = { name: 'alpha_book', audience: 'public', packageId: 'com.qa.alpha', groups };
    expect(bothResolvers(book)).toEqual({ start: ['alpha_intro'], more: ['beta_pinned'] });
  });

  it('a package-less public book reaches the package-less docs and the names it pins', () => {
    const book: Book = { name: 'site_book', audience: 'public', groups };
    expect(bothResolvers(book)).toEqual({ start: ['env_note'], more: ['beta_pinned'] });
  });

  it('an org book still takes another package\'s doc that places itself in its group', () => {
    // Stamped docs only: the port reads an unstamped doc's package off its name
    // prefix, which is not the rule under test here.
    const stamped = corpus.filter((d) => d.packageId);
    const book: Book = { name: 'alpha_book', audience: 'org', packageId: 'com.qa.alpha', groups };
    expect(bothResolvers(book, stamped)).toEqual({ start: ['alpha_intro', 'beta_placed'], more: ['beta_pinned'] });
  });
});
