// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, expectTypeOf } from 'vitest';
import type { z } from 'zod';
import {
  BookSchema,
  resolveBookTree,
  deriveImplicitPackageBook,
  isPublicAudience,
  audienceAllows,
  resolveBookClaimedDocs,
  resolveDocAudiences,
  resolveDocAudienceReader,
  resolveBookPlacement,
  docAudienceAllows,
  ResolvedEntrySchema,
  ResolvedGroupSchema,
  ResolvedBookSchema,
  type Book,
  type ResolverDoc,
  type ResolvedEntry,
  type ResolvedGroup,
  type ResolvedBook,
} from './book.zod';
import { DocSchema } from './doc.zod';
import { ArtifactPackageSchema, ObjectStackDefinitionSchema, defineStack } from '../stack.zod';
import {
  BOOK_INCLUDE_QUESTION_MARK_RULE_ID,
  describeAtRestFinding,
  parseAtRest,
  parseWithPosture,
} from '../automation/at-rest-tolerance';
import { entry as questionMarkEntry } from '../migrations/entries/semantic/19.book-include-question-mark-refused';

const docs = (names: string[]): ResolverDoc[] => names.map((name) => ({ name }));

describe('BookSchema (ADR-0046 §6)', () => {
  it('accepts a minimal spine', () => {
    expect(() =>
      BookSchema.parse({ name: 'crm_guide', groups: [{ key: 'start', label: 'Start', include: 'crm_*' }] }),
    ).not.toThrow();
  });
  it('rejects a non snake_case name', () => {
    expect(() => BookSchema.parse({ name: 'CrmGuide', groups: [] })).toThrow();
  });
  it('rejects a non snake_case group key', () => {
    expect(() => BookSchema.parse({ name: 'crm_guide', groups: [{ key: 'Start', label: 'x' }] })).toThrow();
  });
  it('accepts audience variants', () => {
    for (const audience of ['org', 'public', { permissionSet: 'crm_admin' }, { systemPermission: 'setup.access' }] as const) {
      expect(BookSchema.safeParse({ name: 'b', audience, groups: [] }).success).toBe(true);
      // Parsed as authored, never narrowed to another arm.
      expect(BookSchema.parse({ name: 'b', audience, groups: [] }).audience).toEqual(audience);
    }
  });
  it('rejects a { systemPermission } audience carrying an unknown key, and one with no string token', () => {
    for (const audience of [
      { systemPermission: 'setup.access', label: 'Admins' },
      { systemPermission: ['setup.access'] },
      { systemPermissions: ['setup.access'] },
    ]) {
      expect(BookSchema.safeParse({ name: 'b', audience, groups: [] }).success).toBe(false);
    }
  });
  it('refuses an audience naming both gates, and says which to keep (ADR-0046 §6.7)', () => {
    // Before the refusal this parsed as the `{ permissionSet }` arm with the
    // capability stripped: the book was gated on the set alone.
    const audience = { permissionSet: 'crm_admin', systemPermission: 'setup.access' };
    const result = BookSchema.safeParse({ name: 'b', audience, groups: [] });
    expect(result.success).toBe(false);
    const text = JSON.stringify(result.error?.issues);
    expect(text).toContain('names ONE gate');
    expect(text).toContain('Keep `systemPermission`');
    expect(text).toContain('keep `permissionSet`');
    // Either order of the keys is the same refusal.
    expect(BookSchema.safeParse({
      name: 'b', audience: { systemPermission: 'setup.access', permissionSet: 'crm_admin' }, groups: [],
    }).success).toBe(false);
  });
  it('keeps accepting every shape it accepted before the two-gate refusal', () => {
    // The refusal is the second gate key only: the set form still strips any
    // other stray key, exactly as it did.
    const parsed = BookSchema.parse({ name: 'b', audience: { permissionSet: 'crm_admin', label: 'Admins' }, groups: [] });
    expect(parsed.audience).toEqual({ permissionSet: 'crm_admin' });
    // An explicit `undefined` capability is no second gate.
    expect(BookSchema.parse({
      name: 'b', audience: { permissionSet: 'crm_admin', systemPermission: undefined }, groups: [],
    }).audience).toEqual({ permissionSet: 'crm_admin' });
  });
  it('rejects the removed { profile } audience shape (ADR-0090 D2)', () => {
    expect(() => BookSchema.parse({ name: 'b', audience: { profile: 'admin' }, groups: [] })).toThrow();
  });
});

describe('resolveBookTree — derived membership (the AI-safety core)', () => {
  it('derives membership by glob include, leaving docs untouched', () => {
    const book: Book = {
      name: 'crm',
      groups: [
        { key: 'guides', label: 'Guides', include: 'crm_guide_*' },
        { key: 'ref', label: 'Reference', include: 'crm_ref_*' },
      ],
    };
    const tree = resolveBookTree(book, docs(['crm_guide_lead', 'crm_guide_deal', 'crm_ref_api']));
    expect(tree.groups.map((g) => g.key)).toEqual(['guides', 'ref']);
    expect(tree.groups[0].entries.map((e) => e.doc)).toEqual(['crm_guide_deal', 'crm_guide_lead']); // alpha
    expect(tree.groups[1].entries.map((e) => e.doc)).toEqual(['crm_ref_api']);
  });

  it('derives membership by TAG include — the variant DocSchema.tags finally makes reachable', () => {
    // #4509: the tag branch of `matchesInclude` shipped long before anything
    // could feed it. `DocSchema` is strict and had no `tags` key, so authoring
    // tags was a parse error, every doc arrived with `tags === undefined`, and
    // this variant could not match a single doc in any stack. Declaring
    // `DocSchema.tags` was the whole fix — the matcher, the REST transport and
    // `ResolverDoc.tags` were all already in place.
    const book: Book = {
      name: 'crm',
      groups: [{ key: 'tut', label: 'Tutorials', include: { tag: 'tutorial' } }],
    };
    const tree = resolveBookTree(book, [
      { name: 'crm_guide_lead', tags: ['tutorial'] },
      { name: 'setup_sso', tags: ['tutorial', 'admin'] },
      { name: 'crm_ref_api', tags: ['reference'] },
      { name: 'crm_ref_bare' }, // no tags at all
    ]);
    // Tags cut ACROSS the naming convention — that is the point of the variant:
    // a glob could not have collected these two.
    expect(tree.groups[0].entries.map((e) => e.doc)).toEqual(['crm_guide_lead', 'setup_sso']);
  });

  it('accepts `tags` on an authored doc (the strict schema used to reject it)', () => {
    expect(() => DocSchema.parse({
      name: 'crm_guide_lead',
      content: '# Leads',
      tags: ['tutorial', 'crm'],
    })).not.toThrow();
  });

  it('a NEW doc matching a rule appears with zero edits to the book (create-and-forget)', () => {
    const book: Book = { name: 'crm', groups: [{ key: 'guides', label: 'Guides', include: 'crm_guide_*' }] };
    const before = resolveBookTree(book, docs(['crm_guide_lead']));
    expect(before.groups[0].entries).toHaveLength(1);
    // AI adds crm_guide_deal — same unchanged book spine:
    const after = resolveBookTree(book, docs(['crm_guide_lead', 'crm_guide_deal']));
    expect(after.groups[0].entries.map((e) => e.doc)).toEqual(['crm_guide_deal', 'crm_guide_lead']);
  });

  it('sorts within a group by doc.order then label', () => {
    const book: Book = { name: 'crm', groups: [{ key: 'g', label: 'G', include: '*' }] };
    const tree = resolveBookTree(book, [
      { name: 'b_doc', order: 2 },
      { name: 'a_doc', order: 1 },
      { name: 'z_doc' }, // order 0 → first
    ]);
    expect(tree.groups[0].entries.map((e) => e.doc)).toEqual(['z_doc', 'a_doc', 'b_doc']);
  });

  it('honours explicit doc.group placement', () => {
    const book: Book = {
      name: 'crm',
      groups: [
        { key: 'guides', label: 'Guides', include: 'never_*' },
        { key: 'admin', label: 'Admin' },
      ],
    };
    const tree = resolveBookTree(book, [{ name: 'setup', group: 'admin' }]);
    expect(tree.groups.find((g) => g.key === 'admin')!.entries.map((e) => e.doc)).toEqual(['setup']);
  });

  it('routes unmatched docs to a synthetic Uncategorized group, never dropping them', () => {
    const book: Book = { name: 'crm', groups: [{ key: 'guides', label: 'Guides', include: 'crm_guide_*' }] };
    const tree = resolveBookTree(book, docs(['crm_guide_lead', 'crm_stray', 'crm_other']));
    const unc = tree.groups.at(-1)!;
    expect(unc.key).toBe('uncategorized');
    expect(unc.entries.map((e) => e.doc)).toEqual(['crm_other', 'crm_stray']);
  });

  it('first group (by order) wins when two rules match the same doc — no duplicates', () => {
    const book: Book = {
      name: 'crm',
      groups: [
        { key: 'second', label: 'Second', order: 2, include: 'crm_*' },
        { key: 'first', label: 'First', order: 1, include: 'crm_*' },
      ],
    };
    const tree = resolveBookTree(book, docs(['crm_x']));
    expect(tree.groups.map((g) => g.key)).toEqual(['first', 'second']);
    expect(tree.groups[0].entries.map((e) => e.doc)).toEqual(['crm_x']);
    expect(tree.groups[1].entries).toHaveLength(0);
  });

  it('explicit pages override: verbatim order, separator, missing doc, and ... rest', () => {
    const book: Book = {
      name: 'crm',
      groups: [
        {
          key: 'tut',
          label: 'Tutorial',
          include: 'crm_tut_*',
          pages: ['crm_tut_intro', '---', 'crm_tut_missing', '...'],
        },
      ],
    };
    const tree = resolveBookTree(book, docs(['crm_tut_intro', 'crm_tut_b', 'crm_tut_a']));
    const e = tree.groups[0].entries;
    expect(e[0]).toMatchObject({ doc: 'crm_tut_intro' });
    expect(e[1]).toMatchObject({ separator: true });
    expect(e[2]).toMatchObject({ doc: 'crm_tut_missing' }); // missing → renderer shows not-found
    // '...' sweeps the rest of this group's matches, not the pinned intro:
    expect(e.slice(3).map((x) => x.doc)).toEqual(['crm_tut_a', 'crm_tut_b']);
  });

  it('object node carries badge/icon and label override; href node is a link', () => {
    const book: Book = {
      name: 'crm',
      groups: [{ key: 'g', label: 'G', pages: [{ doc: 'crm_api', badge: 'beta' }, { href: 'https://x', label: 'CHANGELOG' }] }],
    };
    const tree = resolveBookTree(book, [{ name: 'crm_api', label: 'API' }]);
    expect(tree.groups[0].entries[0]).toMatchObject({ doc: 'crm_api', badge: 'beta', label: 'API' });
    expect(tree.groups[0].entries[1]).toMatchObject({ href: 'https://x', label: 'CHANGELOG' });
  });

  it('include scoped by package ignores docs from other packages', () => {
    const book: Book = { name: 'crm', groups: [{ key: 'g', label: 'G', include: '*', package: 'crm' }] };
    const tree = resolveBookTree(book, [
      { name: 'a', packageId: 'crm' },
      { name: 'b', packageId: 'other' },
    ]);
    expect(tree.groups[0].entries.map((e) => e.doc)).toEqual(['a']);
    // 'b' is another package's doc: not this book's orphan either (#20980,
    // ADR-0046 §6.4), so no Uncategorized group is appended for it.
    expect(tree.groups.map((g) => g.key)).toEqual(['g']);
  });
});

// [#20980] ADR-0046 §6.4: "any doc left unplaced rolls up under a synthetic
// *Uncategorized* group" — the unplaced docs are the PACKAGE's. The orphan
// pass used to sweep every doc handed in, so `GET /meta/book/:name/tree`
// (which resolves over an env-wide corpus) filed every other package's
// ungrouped docs under this book's Uncategorized group.
describe('resolveBookTree — the Uncategorized group holds only the book\'s own packages\' docs (§6.4)', () => {
  const book: Book = { name: 'crm_guide', groups: [{ key: 'start', label: 'Start', include: 'crm_intro' }] };
  const keysAndDocs = (tree: ResolvedBook) =>
    Object.fromEntries(tree.groups.map((g) => [g.key, g.entries.map((e) => e.doc)]));

  it('another package\'s ungrouped doc is NOT in the book\'s Uncategorized group; the book\'s own is', () => {
    const tree = resolveBookTree(book, [
      { name: 'crm_intro', packageId: 'crm' },
      { name: 'crm_stray', packageId: 'crm' },
      { name: 'ops_keys', packageId: 'ops' },
    ], 'crm');
    expect(keysAndDocs(tree)).toEqual({ start: ['crm_intro'], uncategorized: ['crm_stray'] });
  });

  it('control: a cross-package doc whose `group` names the book\'s group still joins it (placement is unscoped)', () => {
    const tree = resolveBookTree(book, [
      { name: 'crm_intro', packageId: 'crm' },
      { name: 'ops_placed', packageId: 'ops', group: 'start' },
      { name: 'ops_keys', packageId: 'ops' },
    ], 'crm');
    expect(keysAndDocs(tree)).toEqual({ start: ['crm_intro', 'ops_placed'] });
  });

  it('a group\'s `package` is one of the book\'s packages: that package\'s unmatched doc is an orphan here', () => {
    const crossBook: Book = {
      name: 'crm_guide',
      groups: [{ key: 'ops', label: 'Operations', include: 'ops_runbook_*', package: 'ops' }],
    };
    const tree = resolveBookTree(crossBook, [
      { name: 'crm_stray', packageId: 'crm' },
      { name: 'ops_runbook_keys', packageId: 'ops' },
      { name: 'ops_other', packageId: 'ops' },
      { name: 'hr_policy', packageId: 'hr' },
    ], 'crm');
    expect(keysAndDocs(tree)).toEqual({ ops: ['ops_runbook_keys'], uncategorized: ['crm_stray', 'ops_other'] });
  });

  it('the implicit package book (no `bookPackage`, the tree route\'s fallback) catches no other package\'s doc', () => {
    const tree = resolveBookTree(deriveImplicitPackageBook('crm', 'CRM'), [
      { name: 'crm_intro', packageId: 'crm' },
      { name: 'ops_keys', packageId: 'ops' },
    ]);
    expect(keysAndDocs(tree)).toEqual({ all: ['crm_intro'] });
  });

  it('no package declared anywhere: every unclaimed doc is an orphan, as before', () => {
    const tree = resolveBookTree(book, [
      { name: 'crm_intro', packageId: 'crm' },
      { name: 'crm_stray', packageId: 'crm' },
      { name: 'ops_keys', packageId: 'ops' },
    ]);
    expect(keysAndDocs(tree)).toEqual({ start: ['crm_intro'], uncategorized: ['crm_stray', 'ops_keys'] });
  });

  it('a doc with no stamped `packageId` is in every scope — the same reading `include` scoping uses', () => {
    const tree = resolveBookTree(book, [{ name: 'crm_intro', packageId: 'crm' }, { name: 'loose_note' }], 'crm');
    expect(keysAndDocs(tree)).toEqual({ start: ['crm_intro'], uncategorized: ['loose_note'] });
  });

  it('the claim set is unchanged: neither the own nor the foreign orphan is claimed', () => {
    const corpus: ResolverDoc[] = [
      { name: 'crm_intro', packageId: 'crm' },
      { name: 'crm_stray', packageId: 'crm' },
      { name: 'ops_keys', packageId: 'ops' },
    ];
    expect([...resolveBookClaimedDocs(book, corpus, 'crm')]).toEqual(['crm_intro']);
  });
});

// [#27091] ADR-0046 §6.4 rolls up docs "left unplaced"; a doc a SIBLING book
// places is placed. Two books over one package (split by audience, §6.7) used
// to list each other's pages under *Uncategorized*, because "claimed" was
// judged against the book's own groups only.
describe('resolveBookTree — a doc a sibling book claims is not this book\'s orphan (§6.4)', () => {
  const corpus: ResolverDoc[] = [
    { name: 'crm_overview', packageId: 'crm' },
    { name: 'crm_sales_leads', packageId: 'crm' },
    { name: 'crm_admin_access', packageId: 'crm' },
    { name: 'crm_admin_automation', packageId: 'crm' },
  ];
  const withStray: ResolverDoc[] = [...corpus, { name: 'crm_stray', packageId: 'crm' }];
  const userManual: Book & { packageId?: string } = {
    name: 'crm_manual',
    packageId: 'crm',
    groups: [
      { key: 'start', label: 'Start', include: 'crm_overview' },
      { key: 'sales', label: 'Sales', include: 'crm_sales_*' },
    ],
  };
  const adminManual: Book & { packageId?: string } = {
    name: 'crm_admin_manual',
    packageId: 'crm',
    audience: { permissionSet: 'system_admin' },
    groups: [{ key: 'admin', label: 'Admin', include: 'crm_admin_*' }],
  };
  const books = [userManual, adminManual];
  const keysAndDocs = (tree: ResolvedBook) =>
    Object.fromEntries(tree.groups.map((g) => [g.key, g.entries.map((e) => e.doc)]));
  const docsOf = (tree: ResolvedBook) => tree.groups.flatMap((g) => g.entries.map((e) => e.doc));

  it('two books with disjoint includes over one package: neither tree has an Uncategorized group', () => {
    expect(keysAndDocs(resolveBookTree(userManual, corpus, 'crm', books))).toEqual({
      start: ['crm_overview'],
      sales: ['crm_sales_leads'],
    });
    expect(keysAndDocs(resolveBookTree(adminManual, corpus, 'crm', books))).toEqual({
      admin: ['crm_admin_access', 'crm_admin_automation'],
    });
  });

  it('a doc NO book claims still rolls up under Uncategorized, in every book of its package', () => {
    expect(keysAndDocs(resolveBookTree(userManual, withStray, 'crm', books)).uncategorized).toEqual(['crm_stray']);
    expect(keysAndDocs(resolveBookTree(adminManual, withStray, 'crm', books)).uncategorized).toEqual(['crm_stray']);
  });

  it('an audience-gated sibling\'s docs never reach the other book\'s tree, and nothing appears anywhere new', () => {
    const userDocs = docsOf(resolveBookTree(userManual, withStray, 'crm', books));
    expect(userDocs).not.toContain('crm_admin_access');
    expect(userDocs).not.toContain('crm_admin_automation');
    // The catch-all only shrinks: every entry with siblings was an entry without them.
    for (const book of books) {
      const before = docsOf(resolveBookTree(book, withStray, 'crm'));
      expect(before).toEqual(expect.arrayContaining(docsOf(resolveBookTree(book, withStray, 'crm', books))));
    }
  });

  it('the §6.7 audience union is unmoved: the claim sets never read the catch-all', () => {
    expect(Object.fromEntries(resolveDocAudiences(books, withStray))).toEqual({
      crm_overview: ['org'],
      crm_sales_leads: ['org'],
      crm_admin_access: [{ permissionSet: 'system_admin' }],
      crm_admin_automation: [{ permissionSet: 'system_admin' }],
      crm_stray: ['org'],
    });
    for (const book of books) {
      const authored = resolveBookTree(book, withStray, 'crm', books).groups.filter((g) => g.key !== 'uncategorized');
      expect([...resolveBookClaimedDocs(book, withStray, 'crm')]).toEqual(authored.flatMap((g) => g.entries.map((e) => e.doc)));
    }
  });

  it('a single-book package is byte-identical to the tree without `books`', () => {
    const alone = resolveBookTree(userManual, withStray, 'crm');
    expect(JSON.stringify(resolveBookTree(userManual, withStray, 'crm', [userManual]))).toBe(JSON.stringify(alone));
    expect(keysAndDocs(alone).uncategorized).toEqual(['crm_admin_access', 'crm_admin_automation', 'crm_stray']);
  });
});

// Ruling 7511624561 on ADR-0046 §6.2.1 / ADR-0048 §3.3: a package-scoped book
// prefers its own package's doc of a name over the environment's package-less
// entry of that name, in pinned pages and in derived membership; the entry
// appears in a book only where none of its packages ships that name.
describe('resolveBookTree — a package scope prefers its own doc over the environment\'s entry of a name', () => {
  const alpha: ResolverDoc = { name: 'shared_doc', label: 'alpha doc', packageId: 'com.qa.alpha' };
  const beta: ResolverDoc = { name: 'shared_doc', label: 'beta doc', packageId: 'com.qa.beta' };
  const entry: ResolverDoc = { name: 'shared_doc', label: 'environment doc' };
  const labels = (tree: ResolvedBook) =>
    Object.fromEntries(tree.groups.map((g) => [g.key, g.entries.map((e) => e.label ?? e.doc)]));
  const pinBook = (pages: Book['groups'][number]['pages']): Book => ({
    name: 'alpha_manual',
    groups: [{ key: 'start', label: 'Start', pages }],
  });

  for (const [order, corpus] of [
    ['entry listed last', [alpha, entry]],
    ['entry listed first', [entry, alpha]],
  ] as const) {
    it(`a string pin resolves to the scope's own doc (${order})`, () => {
      expect(labels(resolveBookTree(pinBook(['shared_doc']), [...corpus], 'com.qa.alpha'))).toEqual({
        start: ['alpha doc'],
      });
    });

    it(`a { doc } pin resolves to the scope's own doc (${order})`, () => {
      const tree = resolveBookTree(pinBook([{ doc: 'shared_doc', badge: 'new' }]), [...corpus], 'com.qa.alpha');
      expect(tree.groups[0].entries).toEqual([{ doc: 'shared_doc', label: 'alpha doc', description: undefined, badge: 'new', icon: undefined }]);
    });

    it(`derived membership lists the name once, as the scope's own doc (${order})`, () => {
      const tree = resolveBookTree(deriveImplicitPackageBook('com.qa.alpha', 'Alpha'), [...corpus]);
      expect(labels(tree)).toEqual({ all: ['alpha doc'] });
    });

    it(`the '...' rest lists the name once, as the scope's own doc (${order})`, () => {
      const book: Book = { name: 'alpha_manual', groups: [{ key: 'start', label: 'Start', include: '*', pages: ['...'] }] };
      expect(labels(resolveBookTree(book, [...corpus], 'com.qa.alpha'))).toEqual({ start: ['alpha doc'] });
    });

    it(`the Uncategorized orphan pass lists the name once, as the book's own doc (${order})`, () => {
      const book: Book = { name: 'alpha_manual', groups: [{ key: 'start', label: 'Start', include: 'none_*' }] };
      expect(labels(resolveBookTree(book, [...corpus], 'com.qa.alpha'))).toEqual({
        start: [],
        uncategorized: ['alpha doc'],
      });
    });

    it(`explicit placement: the entry's own \`group\` does not add it beside the scope's doc (${order})`, () => {
      const placed: ResolverDoc = { ...entry, group: 'start' };
      const book: Book = { name: 'alpha_manual', groups: [{ key: 'start', label: 'Start', include: '*' }] };
      const list = corpus[0] === entry ? [placed, alpha] : [alpha, placed];
      expect(labels(resolveBookTree(book, list, 'com.qa.alpha'))).toEqual({ start: ['alpha doc'] });
    });
  }

  it('two holders and the entry: each holder\'s book shows its own doc; another scope\'s pin gets the entry', () => {
    const corpus = [alpha, beta, entry];
    expect(labels(resolveBookTree(pinBook(['shared_doc']), corpus, 'com.qa.alpha'))).toEqual({ start: ['alpha doc'] });
    expect(labels(resolveBookTree(pinBook(['shared_doc']), corpus, 'com.qa.beta'))).toEqual({ start: ['beta doc'] });
    expect(labels(resolveBookTree(pinBook(['shared_doc']), corpus, 'com.qa.gamma'))).toEqual({ start: ['environment doc'] });
    expect(labels(resolveBookTree(deriveImplicitPackageBook('com.qa.beta'), corpus))).toEqual({ all: ['beta doc'] });
  });

  it('two holders, no entry: a pin from a third scope still resolves (cross-package pin, unscoped lookup)', () => {
    expect(labels(resolveBookTree(pinBook(['shared_doc']), [alpha, beta], 'com.qa.gamma'))).toEqual({ start: ['beta doc'] });
  });

  it('a group\'s own `package` scopes its pins: a cross-package group pin prefers that package\'s doc', () => {
    const book: Book = {
      name: 'alpha_manual',
      groups: [{ key: 'beta', label: 'Beta', package: 'com.qa.beta', pages: ['shared_doc'] }],
    };
    expect(labels(resolveBookTree(book, [beta, entry, alpha], 'com.qa.alpha'))).toEqual({ beta: ['beta doc'] });
  });

  it('as intended: a non-holder package\'s implicit book still lists the entry (no own doc of the name)', () => {
    const tree = resolveBookTree(deriveImplicitPackageBook('com.qa.beta', 'Beta'), [alpha, entry]);
    expect(labels(tree)).toEqual({ all: ['environment doc'] });
  });

  it('a book with no package scope has no own doc to yield to: one doc per name, the package-less one, in either order', () => {
    const unscoped: Book = { name: 'shared_manual', groups: [{ key: 'pins', label: 'Pins', pages: ['shared_doc'] }] };
    expect(labels(resolveBookTree(unscoped, [alpha, entry]))).toEqual({ pins: ['environment doc'] });
    expect(labels(resolveBookTree(unscoped, [entry, alpha]))).toEqual({ pins: ['environment doc'] });
    const derived: Book = { name: 'shared_manual', groups: [{ key: 'all', label: 'All', include: '*' }] };
    expect(labels(resolveBookTree(derived, [alpha, entry]))).toEqual({ all: ['environment doc'] });
    expect(labels(resolveBookTree(derived, [entry, alpha]))).toEqual({ all: ['environment doc'] });
  });

  // The book's packages are judged as ONE set: a group scoped to a package
  // that ships no doc of the name does not take the environment's entry in
  // place of the book's own doc, whatever order the groups come in.
  describe('a book whose groups carry different package scopes', () => {
    const groupsIn = (order: 'non-holder first' | 'own first'): Book['groups'] => {
      const other = { key: 'beta', label: 'Beta', package: 'com.qa.beta', include: '*' };
      const own = { key: 'own', label: 'Own', include: '*' };
      return order === 'non-holder first' ? [other, own] : [own, other];
    };

    for (const order of ['non-holder first', 'own first'] as const) {
      for (const [listed, corpus] of [
        ['entry listed last', [alpha, entry]],
        ['entry listed first', [entry, alpha]],
      ] as const) {
        it(`derived membership: the name is the book's own doc (${order}, ${listed})`, () => {
          const book: Book = { name: 'alpha_manual', groups: groupsIn(order) };
          expect(labels(resolveBookTree(book, [...corpus], 'com.qa.alpha'))).toEqual({ beta: [], own: ['alpha doc'] });
        });

        it(`the '...' rest: the name is the book's own doc (${order}, ${listed})`, () => {
          const book: Book = {
            name: 'alpha_manual',
            groups: groupsIn(order).map((g) => ({ ...g, pages: ['...'] })),
          };
          expect(labels(resolveBookTree(book, [...corpus], 'com.qa.alpha'))).toEqual({ beta: [], own: ['alpha doc'] });
        });

        it(`explicit placement: the entry's own \`group\` does not place it in the non-holder group (${order}, ${listed})`, () => {
          const placed: ResolverDoc = { ...entry, group: 'beta' };
          const list = corpus[0] === entry ? [placed, alpha] : [alpha, placed];
          const book: Book = { name: 'alpha_manual', groups: groupsIn(order).map((g) => ({ ...g, include: 'none_*' })) };
          expect(labels(resolveBookTree(book, list, 'com.qa.alpha'))).toEqual({
            beta: [],
            own: [],
            uncategorized: ['alpha doc'],
          });
        });
      }
    }

    it('the orphan pass: the entry is no orphan of a book one of whose packages stamps the name', () => {
      const book: Book = {
        name: 'gamma_manual',
        groups: [{ key: 'alpha', label: 'Alpha', package: 'com.qa.alpha', include: 'none_*' }],
      };
      expect(labels(resolveBookTree(book, [entry, alpha], 'com.qa.gamma'))).toEqual({
        alpha: [],
        uncategorized: ['alpha doc'],
      });
    });

    it('CONTROL: where none of the book\'s packages ships the name, the entry is the book\'s doc of it', () => {
      const book: Book = { name: 'gamma_manual', groups: groupsIn('non-holder first') };
      expect(labels(resolveBookTree(book, [alpha, entry], 'com.qa.gamma'))).toEqual({ beta: ['environment doc'], own: [] });
    });

    it('a pin keeps the per-scope order: a non-holder group\'s pin reads the package-less doc', () => {
      const book: Book = {
        name: 'alpha_manual',
        groups: [{ key: 'beta', label: 'Beta', package: 'com.qa.beta', pages: ['shared_doc'] }],
      };
      expect(labels(resolveBookTree(book, [alpha, entry], 'com.qa.alpha'))).toEqual({ beta: ['environment doc'] });
    });
  });

  // The pin lookup's second step: a book of a package that ships no doc of
  // the name reads the package-less doc before any other package's.
  it('a third package\'s book pinning the name reads the package-less doc, not another package\'s', () => {
    for (const corpus of [[alpha, entry], [entry, alpha], [alpha, beta, entry], [entry, beta, alpha]]) {
      expect(labels(resolveBookTree(pinBook(['shared_doc']), corpus, 'com.qa.gamma'))).toEqual({ start: ['environment doc'] });
      const tree = resolveBookTree(pinBook([{ doc: 'shared_doc' }]), corpus, 'com.qa.gamma');
      expect(tree.groups[0].entries[0].label).toBe('environment doc');
    }
  });
});

describe('deriveImplicitPackageBook + audience', () => {
  it('synthesizes a one-group book including every doc of the package', () => {
    const book = deriveImplicitPackageBook('app_todo', 'Todo');
    const tree = resolveBookTree(book, docs(['todo_index', 'todo_guide']));
    expect(tree.groups).toHaveLength(1);
    expect(tree.groups[0].entries.map((e) => e.doc)).toEqual(['todo_guide', 'todo_index']);
  });
  it('isPublicAudience only true for public', () => {
    expect(isPublicAudience('public')).toBe(true);
    expect(isPublicAudience('org')).toBe(false);
    expect(isPublicAudience({ permissionSet: 'crm_admin' })).toBe(false);
    expect(isPublicAudience(undefined)).toBe(false);
  });
});

describe('audienceAllows (ADR-0046 §6.7, ADR-0090 vocabulary)', () => {
  const anon = { authenticated: false };
  const member = { authenticated: true, permissionSets: ['member_default'] };
  const admin = { authenticated: true, permissionSets: ['member_default', 'crm_admin'] };
  const unresolved = { authenticated: true }; // security resolution unavailable

  it('public allows everyone, including anonymous', () => {
    for (const caller of [anon, member, admin, unresolved]) {
      expect(audienceAllows('public', caller)).toBe(true);
    }
  });
  it('org (and unset) allows any authenticated principal, never anonymous', () => {
    for (const audience of ['org', undefined] as const) {
      expect(audienceAllows(audience, anon)).toBe(false);
      expect(audienceAllows(audience, member)).toBe(true);
      expect(audienceAllows(audience, unresolved)).toBe(true);
    }
  });
  it('permission-set gate requires holding the named set', () => {
    const gated = { permissionSet: 'crm_admin' };
    expect(audienceAllows(gated, admin)).toBe(true);
    expect(audienceAllows(gated, member)).toBe(false);
    expect(audienceAllows(gated, anon)).toBe(false);
  });
  it('permission-set gate FAILS CLOSED when holdings are unknown (ADR-0049)', () => {
    expect(audienceAllows({ permissionSet: 'crm_admin' }, unresolved)).toBe(false);
  });

  // The capability gate: whoever holds the token, through any set — the
  // answer an app's `requiredPermissions: [token]` gives.
  it('system-permission gate requires holding the named capability, through whichever set', () => {
    const gated = { systemPermission: 'setup.access' };
    const orgAdmin = { authenticated: true, permissionSets: ['organization_admin'], systemPermissions: ['setup.access'] };
    const delegatedAdmin = { authenticated: true, permissionSets: ['ops_admin'], systemPermissions: ['setup.access'] };
    const plain = { authenticated: true, permissionSets: ['member_default'], systemPermissions: ['api.read'] };
    expect(audienceAllows(gated, orgAdmin)).toBe(true);
    expect(audienceAllows(gated, delegatedAdmin)).toBe(true);
    expect(audienceAllows(gated, plain)).toBe(false);
    expect(audienceAllows(gated, { authenticated: false, systemPermissions: ['setup.access'] })).toBe(false);
  });
  it('system-permission gate reads capabilities, never set names', () => {
    // A set NAMED like the token is not the capability.
    expect(audienceAllows({ systemPermission: 'setup.access' }, { authenticated: true, permissionSets: ['setup.access'] })).toBe(false);
    // And a { permissionSet } gate is not opened by a capability of that name.
    expect(audienceAllows({ permissionSet: 'crm_admin' }, { authenticated: true, systemPermissions: ['crm_admin'] })).toBe(false);
  });
  it('system-permission gate FAILS CLOSED when capabilities are unknown (ADR-0049)', () => {
    expect(audienceAllows({ systemPermission: 'setup.access' }, unresolved)).toBe(false);
    expect(audienceAllows({ systemPermission: 'setup.access' }, admin)).toBe(false);
  });
});

describe('resolveDocAudiences — union over claiming books (§6.7)', () => {
  const corpus: ResolverDoc[] = [
    { name: 'crm_guide_intro', packageId: 'crm' },
    { name: 'crm_guide_flows', packageId: 'crm' },
    { name: 'crm_admin_setup', packageId: 'crm' },
    { name: 'crm_unclaimed', packageId: 'crm' },
  ];
  const publicBook: Book & { packageId?: string } = {
    name: 'crm_guide',
    audience: 'public',
    groups: [{ key: 'g', label: 'Guide', include: 'crm_guide_*' }],
    packageId: 'crm',
  };
  const adminBook: Book & { packageId?: string } = {
    name: 'crm_admin_guide',
    audience: { permissionSet: 'crm_admin' },
    groups: [{ key: 'a', label: 'Admin', include: 'crm_admin_*' }],
    packageId: 'crm',
  };

  it('claimed docs union the audiences of every claiming book', () => {
    const audiences = resolveDocAudiences([publicBook, adminBook], corpus);
    expect(audiences.get('crm_guide_intro')).toEqual(['public']);
    expect(audiences.get('crm_admin_setup')).toEqual([{ permissionSet: 'crm_admin' }]);
  });
  it('a doc claimed by no book defaults to org — orphans do NOT ride along with public books', () => {
    const audiences = resolveDocAudiences([publicBook, adminBook], corpus);
    expect(audiences.get('crm_unclaimed')).toEqual(['org']);
    // The tree view still renders the orphan (nothing is dropped)…
    const tree = resolveBookTree(publicBook, corpus, 'crm');
    expect(tree.groups.at(-1)!.entries.some((e) => e.doc === 'crm_unclaimed')).toBe(true);
    // …but the CLAIM set excludes it, so it never inherits `public`.
    expect(resolveBookClaimedDocs(publicBook, corpus, 'crm').has('crm_unclaimed')).toBe(false);
  });
  it('docAudienceAllows applies the union: any allowing book grants access', () => {
    const both: Book & { packageId?: string } = {
      ...adminBook,
      name: 'crm_all',
      audience: 'org',
      groups: [{ key: 'all', label: 'All', include: 'crm_admin_*' }],
    };
    const audiences = resolveDocAudiences([adminBook, both], corpus);
    const member = { authenticated: true, permissionSets: ['member_default'] };
    // Reachable via the org book even without crm_admin.
    expect(docAudienceAllows(audiences.get('crm_admin_setup'), member)).toBe(true);
    // Gated-only doc stays gated.
    const gatedOnly = resolveDocAudiences([adminBook], corpus);
    expect(docAudienceAllows(gatedOnly.get('crm_admin_setup'), member)).toBe(false);
    expect(docAudienceAllows(gatedOnly.get('crm_admin_setup'), { authenticated: false })).toBe(false);
  });
  it('a doc only a { systemPermission } book claims is read by holders of the capability alone', () => {
    const setupBook: Book & { packageId?: string } = {
      name: 'setup_manual',
      audience: { systemPermission: 'setup.access' },
      groups: [{ key: 'all', label: 'All', include: 'setup_*' }],
      packageId: 'com.objectstack.setup',
    };
    const docs: ResolverDoc[] = [
      ...corpus,
      { name: 'setup_overview', packageId: 'com.objectstack.setup' },
      // A stored doc bound to no package: in EVERY package scope (see the
      // "no stamped packageId" pin above), so only the name glob keeps it out.
      { name: 'loose_note' },
    ];
    const audiences = resolveDocAudiences([publicBook, adminBook, setupBook], docs);
    expect(audiences.get('setup_overview')).toEqual([{ systemPermission: 'setup.access' }]);
    // Another package's doc is outside the book's package scope …
    expect(audiences.get('crm_unclaimed')).toEqual(['org']);
    // … and an unstamped doc outside its namespace keeps the org fallback.
    expect(audiences.get('loose_note')).toEqual(['org']);
    // Control: a catch-all `'*'` in the same scope WOULD claim the unstamped doc.
    const catchAll = { ...setupBook, groups: [{ key: 'all', label: 'All', include: '*' }] };
    expect(resolveDocAudiences([catchAll], docs).get('loose_note')).toEqual([{ systemPermission: 'setup.access' }]);
    const holder = { authenticated: true, systemPermissions: ['setup.access'] };
    const member = { authenticated: true, permissionSets: ['member_default'], systemPermissions: [] };
    expect(docAudienceAllows(audiences.get('setup_overview'), holder)).toBe(true);
    expect(docAudienceAllows(audiences.get('setup_overview'), member)).toBe(false);
  });
  it('an unknown doc (absent from the corpus map) gets the org default', () => {
    expect(docAudienceAllows(undefined, { authenticated: true })).toBe(true);
    expect(docAudienceAllows(undefined, { authenticated: false })).toBe(false);
  });
});

describe('resolveDocAudienceReader — a book\'s audience claim reaches only the doc it resolves to (§6.7)', () => {
  const PKG = 'com.qa.alpha';
  const NAME = 'shared_doc';
  const own: ResolverDoc = { name: NAME, label: 'alpha doc', packageId: PKG };
  const environments: ResolverDoc = { name: NAME, label: 'environment doc' };
  const pinning = (audience: Book['audience'], packageId?: string, name = 'alpha_manual'): Book & { packageId?: string } => ({
    name, audience, groups: [{ key: 'start', label: 'Start', pages: [NAME] }], ...(packageId ? { packageId } : {}),
  });
  const anonymous = { authenticated: false };
  const member = { authenticated: true, permissionSets: [], systemPermissions: [] };
  const orders: Array<[string, ResolverDoc[]]> = [
    ['package doc listed first', [own, environments]],
    ['environment doc listed first', [environments, own]],
  ];

  it.each(orders)('a package book\'s public claim reaches only its own package\'s doc (%s)', (_, corpus) => {
    const reader = resolveDocAudienceReader([pinning('public', PKG)], corpus, anonymous);
    expect(reader.doc({ name: NAME, packageId: PKG })).toBe(true);
    expect(reader.doc({ name: NAME })).toBe(false);
    expect(reader.doc({ name: NAME, packageId: null })).toBe(false);
    // The bare address serves the environment's own doc.
    expect(reader.address(NAME)).toBe(false);
    // The book's tree lists its own package's doc, never the namesake.
    expect(resolveBookTree(pinning('public', PKG), corpus, PKG).groups[0]!.entries).toEqual([
      { doc: NAME, label: 'alpha doc', description: undefined },
    ]);
  });

  it.each(orders)('a package book\'s rule claims its own package\'s doc of a shared name, not the namesake (%s)', (_, corpus) => {
    const book = { name: 'alpha_manual', audience: 'public' as const, packageId: PKG, groups: [{ key: 'all', label: 'All', include: 'shared_*' }] };
    const reader = resolveDocAudienceReader([book], corpus, anonymous);
    expect([reader.doc({ name: NAME, packageId: PKG }), reader.doc({ name: NAME })]).toEqual([true, false]);
    expect(resolveBookTree(book, corpus, PKG).groups[0]!.entries.map((e) => e.label)).toEqual(['alpha doc']);
  });

  it('the environment\'s own doc, absent from the corpus, is judged as its own: unclaimed, so org', () => {
    const reader = resolveDocAudienceReader([pinning('public', PKG)], [own], anonymous);
    expect(reader.doc({ name: NAME })).toBe(false);
    expect(reader.doc({ name: NAME, packageId: PKG })).toBe(true);
  });

  it.each(orders)('an environment book\'s gate on its own doc is not opened by a package book claiming the name (%s)', (_, corpus) => {
    const books = [pinning('org', PKG), pinning({ permissionSet: 'env_ops' }, undefined, 'env_manual')];
    const reader = resolveDocAudienceReader(books, corpus, member);
    expect(reader.doc({ name: NAME })).toBe(false);
    expect(reader.address(NAME)).toBe(false);
    expect(reader.doc({ name: NAME, packageId: PKG })).toBe(true);
    // The name's union is the union over both docs, as before.
    expect(resolveDocAudiences(books, corpus).get(NAME)).toEqual(['org', { permissionSet: 'env_ops' }]);
    expect(reader.name(NAME)).toBe(true);
  });

  it('a verdict never admits what the name\'s union refuses', () => {
    // A package-gated doc served without its stamp is not opened by being unclaimed.
    const reader = resolveDocAudienceReader([pinning({ permissionSet: 'alpha_ops' }, PKG)], [own], member);
    expect(reader.doc({ name: NAME, packageId: PKG })).toBe(false);
    expect(reader.doc({ name: NAME })).toBe(false);
  });

  it('CONTROL: with no namesake, a package book\'s claim and the bare address read the package\'s doc', () => {
    const reader = resolveDocAudienceReader([pinning('public', PKG)], [own], anonymous);
    expect([reader.doc({ name: NAME, packageId: PKG }), reader.address(NAME), reader.name(NAME)]).toEqual([true, true, true]);
    // A name the corpus does not hold reads org.
    expect(reader.address('missing_doc')).toBe(false);
    expect(resolveDocAudienceReader([], [], member).address('missing_doc')).toBe(true);
  });

  it.each([
    ['pinned page', { key: 'uncategorized', label: 'Misc', pages: [NAME] }],
    ['include rule', { key: 'uncategorized', label: 'Misc', include: NAME }],
  ])('a group keyed `uncategorized` (%s) claims nothing, on every reading of the claim', (_, group) => {
    const book = { name: 'alpha_manual', audience: 'public' as const, packageId: PKG, groups: [group] };
    const corpus = [own];
    // The tree still places the doc; the claim and the audience do not move.
    expect(resolveBookTree(book, corpus, PKG).groups.map((g) => g.entries.map((e) => e.doc))).toEqual([[NAME]]);
    expect([...resolveBookClaimedDocs(book, corpus, PKG)]).toEqual([]);
    expect(resolveDocAudiences([book], corpus).get(NAME)).toEqual(['org']);
    const reader = resolveDocAudienceReader([book], corpus, anonymous);
    expect([reader.doc({ name: NAME, packageId: PKG }), reader.address(NAME), reader.name(NAME)]).toEqual([false, false, false]);
  });
});

describe('a doc\'s audience is judged by the books of its own package and the environment\'s (§6.7)', () => {
  const ALPHA = 'com.qa.alpha';
  const BETA = 'com.qa.beta';
  const NAME = 'alpha_ops_guide';
  const alphaDoc: ResolverDoc = { name: NAME, label: 'alpha doc', packageId: ALPHA, group: 'shared' };
  const envDoc: ResolverDoc = { name: NAME, label: 'environment doc' };
  const gated = (set: string, packageId?: string, name = 'alpha_gate'): Book & { packageId?: string } => ({
    name, audience: { permissionSet: set }, groups: [{ key: 'start', label: 'Start', pages: [NAME] }],
    ...(packageId ? { packageId } : {}),
  });
  /** A book of another package that reaches the name in `form`; that package ships no doc of it. */
  const reaching = (form: string, audience: Book['audience']): Book & { packageId?: string } => ({
    name: 'beta_manual', audience, packageId: BETA,
    groups: [
      form === 'pinned page' ? { key: 'start', label: 'Start', pages: [NAME] }
        : form === 'group scoped to another package' ? { key: 'start', label: 'Start', package: ALPHA, include: '*' }
          : { key: 'shared', label: 'Shared' },
    ],
  });
  const FORMS = ['pinned page', 'group scoped to another package', 'explicit group placement'];
  const anonymous = { authenticated: false };
  const member = { authenticated: true, permissionSets: ['member_default'], systemPermissions: [] };
  const holder = { authenticated: true, permissionSets: ['alpha_ops'], systemPermissions: [] };

  it.each(FORMS)('another package\'s org book (%s) does not open a package\'s gated doc', (form) => {
    const books = [gated('alpha_ops', ALPHA), reaching(form, 'org')];
    const corpus = [alphaDoc];
    // The other package's book still places the doc in its tree: the rule is about audience, not placement.
    expect(resolveBookTree(books[1]!, corpus, BETA).groups[0]!.entries.map((e) => e.doc)).toEqual([NAME]);
    expect(resolveDocAudiences(books, corpus).get(NAME)).toEqual([{ permissionSet: 'alpha_ops' }]);
    const reader = resolveDocAudienceReader(books, corpus, member);
    expect([reader.doc({ name: NAME, packageId: ALPHA }), reader.address(NAME), reader.name(NAME)]).toEqual([false, false, false]);
    // CONTROL: the holder of the package's gate reads it.
    expect(resolveDocAudienceReader(books, corpus, holder).doc({ name: NAME, packageId: ALPHA })).toBe(true);
  });

  it.each(FORMS)('another package\'s public book (%s) does not make a package\'s doc public', (form) => {
    const books = [reaching(form, 'public')];
    const corpus = [alphaDoc];
    const reader = resolveDocAudienceReader(books, corpus, anonymous);
    expect([reader.doc({ name: NAME, packageId: ALPHA }), reader.address(NAME)]).toEqual([false, false]);
    // CONTROL: the doc keeps the org default its own package gives it.
    expect(resolveDocAudienceReader(books, corpus, member).doc({ name: NAME, packageId: ALPHA })).toBe(true);
  });

  it('a package\'s public book does not open the environment\'s gated doc', () => {
    const books = [gated('env_ops', undefined, 'env_manual'), reaching('pinned page', 'public')];
    const corpus = [envDoc];
    expect(resolveDocAudiences(books, corpus).get(NAME)).toEqual([{ permissionSet: 'env_ops' }]);
    const reader = resolveDocAudienceReader(books, corpus, member);
    expect([reader.doc({ name: NAME }), reader.address(NAME)]).toEqual([false, false]);
    // CONTROL: the holder of the environment book's gate reads it.
    expect(resolveDocAudienceReader(books, corpus, { ...member, permissionSets: ['env_ops'] }).address(NAME)).toBe(true);
  });

  it('CONTROL: an environment book still judges a package\'s doc it claims, so its gate holds', () => {
    const books = [gated('env_ops', undefined, 'env_manual')];
    const corpus = [alphaDoc];
    expect(resolveDocAudiences(books, corpus).get(NAME)).toEqual([{ permissionSet: 'env_ops' }]);
    expect(resolveDocAudienceReader(books, corpus, member).doc({ name: NAME, packageId: ALPHA })).toBe(false);
    expect(resolveDocAudienceReader(books, corpus, { ...member, permissionSets: ['env_ops'] })
      .doc({ name: NAME, packageId: ALPHA })).toBe(true);
  });

  it.each(FORMS)('CONTROL: another package\'s gated book (%s) still gates a doc its own books leave unclaimed', (form) => {
    const books = [{ ...reaching(form, 'org'), audience: { permissionSet: 'beta_ops' } }];
    const corpus = [alphaDoc];
    expect(resolveDocAudiences(books, corpus).get(NAME)).toEqual([{ permissionSet: 'beta_ops' }]);
    expect(resolveDocAudienceReader(books, corpus, member).doc({ name: NAME, packageId: ALPHA })).toBe(false);
  });

  it('CONTROL: two packages shipping the name keep their own audiences', () => {
    const betaDoc: ResolverDoc = { name: NAME, label: 'beta doc', packageId: BETA };
    const books = [gated('alpha_ops', ALPHA), reaching('pinned page', 'org')];
    const reader = resolveDocAudienceReader(books, [alphaDoc, betaDoc], member);
    expect([reader.doc({ name: NAME, packageId: ALPHA }), reader.doc({ name: NAME, packageId: BETA })]).toEqual([false, true]);
  });

  /** The environment's own doc of the name, bound to no package; no environment book claims it. */
  const looseDoc: ResolverDoc = { name: NAME, label: 'environment doc', group: 'shared', tags: ['ops'] };
  /** A public book of the beta package reaching a doc bound to no package in `form`. */
  const publicReaching = (form: string): Book & { packageId?: string } => ({
    name: 'beta_manual', audience: 'public', packageId: BETA,
    groups: [
      form === 'pinned page' ? { key: 'start', label: 'Start', pages: [NAME] }
        : form === 'name rule' ? { key: 'start', label: 'Start', include: 'alpha_*' }
          : form === 'tag rule' ? { key: 'start', label: 'Start', include: { tag: 'ops' } }
            : { key: 'shared', label: 'Shared' },
    ],
  });
  const LOOSE_FORMS = ['pinned page', 'name rule', 'tag rule', 'explicit group placement'];

  it.each(LOOSE_FORMS)('a package\'s public book (%s) does not make the environment\'s doc no environment book claims public', (form) => {
    const books = [publicReaching(form)];
    const corpus = [looseDoc];
    // A pin places the doc in the book's tree; a public book's rule or a doc's
    // own placement does not reach it, so it is at most an orphan of the
    // book's *Uncategorized* group, which claims nothing. Neither decides its audience.
    const claimedGroups = resolveBookTree(books[0]!, corpus, BETA).groups.filter((g) => g.key !== 'uncategorized');
    expect(claimedGroups.flatMap((g) => g.entries.map((e) => e.doc))).toEqual(form === 'pinned page' ? [NAME] : []);
    expect(resolveDocAudiences(books, corpus).get(NAME)).toEqual(['org']);
    const reader = resolveDocAudienceReader(books, corpus, anonymous);
    expect([reader.doc({ name: NAME }), reader.address(NAME), reader.name(NAME)]).toEqual([false, false, false]);
    // CONTROL: a signed-in member reads it at the `org` default.
    expect(resolveDocAudienceReader(books, corpus, member).address(NAME)).toBe(true);
  });

  /** A public book of the alpha package with two groups of different package scopes, each pinning the name. */
  const twoScopes = (order: 'other package first' | 'own package first'): Book & { packageId?: string } => {
    const other = { key: 'beta', label: 'Beta', package: BETA, pages: [NAME] };
    const ownGroup = { key: 'own', label: 'Own', pages: [NAME] };
    return {
      name: 'alpha_manual', audience: 'public', packageId: ALPHA,
      groups: order === 'other package first' ? [other, ownGroup] : [ownGroup, other],
    };
  };
  const GROUP_ORDERS = ['other package first', 'own package first'] as const;

  it.each(GROUP_ORDERS)('one book reading two docs of a name differently (%s): the name is the union over both', (order) => {
    const betaDoc: ResolverDoc = { name: NAME, label: 'beta doc', packageId: BETA };
    const books = [twoScopes(order)];
    const corpus = [alphaDoc, betaDoc];
    expect(new Set(resolveDocAudiences(books, corpus).get(NAME))).toEqual(new Set(['public', 'org']));
    const reader = resolveDocAudienceReader(books, corpus, anonymous);
    // The book's own package's doc is public; the other package's doc it places reads `org`.
    expect([reader.doc({ name: NAME, packageId: ALPHA }), reader.doc({ name: NAME, packageId: BETA })]).toEqual([true, false]);
    // CONTROL: a member reads both.
    const signedIn = resolveDocAudienceReader(books, corpus, member);
    expect([signedIn.doc({ name: NAME, packageId: ALPHA }), signedIn.doc({ name: NAME, packageId: BETA })]).toEqual([true, true]);
  });
});

describe('a public book\'s exact-name pin of a doc it does not govern lists it and never publishes it (§6.7)', () => {
  const ALPHA = 'com.qa.alpha';
  const BETA = 'com.qa.beta';
  const GAMMA = 'com.qa.gamma';
  const NAME = 'pricing';
  const envDoc: ResolverDoc = { name: NAME, label: 'environment pricing' };
  const betaDoc: ResolverDoc = { name: NAME, label: 'beta pricing', packageId: BETA };
  const gammaDoc: ResolverDoc = { name: NAME, label: 'gamma pricing', packageId: GAMMA };
  const alphaDoc: ResolverDoc = { name: NAME, label: 'alpha pricing', packageId: ALPHA };
  /** The alpha package's public book, pinning the name. */
  const pinning: Book & { packageId?: string } = {
    name: 'alpha_help', audience: 'public', packageId: ALPHA,
    groups: [{ key: 'start', label: 'Start', pages: [NAME] }],
  };
  const anonymous = { authenticated: false };
  const member = { authenticated: true, permissionSets: [], systemPermissions: [] };
  /** The doc the book's one entry stands for. */
  const pinnedDoc = (corpus: ResolverDoc[], book: Book & { packageId?: string } = pinning) => {
    const placement = resolveBookPlacement(book, corpus, book.packageId);
    return placement.docOf(placement.tree.groups[0]!.entries[0]!);
  };
  const identity = (d: ResolverDoc) => ({ name: d.name, packageId: d.packageId });

  // The pin resolves by NAME: the book's own doc, else the doc bound to no
  // package, else the last listed doc of any package. Each of those, when it
  // is not the book's own, is listed and not published.
  it.each([
    ['the doc bound to no package', [betaDoc, envDoc, gammaDoc], envDoc],
    ['the last listed doc of another package', [betaDoc, gammaDoc], gammaDoc],
  ] as const)('the book ships none of the name: the pin falls to %s, listed and refused to an anonymous reader', (_, corpus, resolved) => {
    expect(pinnedDoc([...corpus])).toBe(resolved);
    const reader = resolveDocAudienceReader([pinning], [...corpus], anonymous);
    expect(corpus.map((d) => [d.label, reader.doc(identity(d))])).toEqual(corpus.map((d) => [d.label, false]));
    expect(reader.name(NAME)).toBe(false);
    // CONTROL: a signed-in member reads the pinned doc at the default its governing books leave it.
    expect(resolveDocAudienceReader([pinning], [...corpus], member).doc(identity(resolved))).toBe(true);
  });

  it('a pinned doc of another package keeps its own package\'s gate, for a member too', () => {
    const betaGate: Book & { packageId?: string } = {
      name: 'beta_admin', audience: { permissionSet: 'beta_admin' }, packageId: BETA,
      groups: [{ key: 'admin', label: 'Admin', pages: [NAME] }],
    };
    const corpus = [betaDoc];
    expect(pinnedDoc(corpus)).toBe(betaDoc);
    expect(resolveDocAudiences([pinning, betaGate], corpus).get(NAME)).toEqual([{ permissionSet: 'beta_admin' }]);
    expect(resolveDocAudienceReader([pinning, betaGate], corpus, member).doc(identity(betaDoc))).toBe(false);
  });

  it('CONTROL: the book\'s own doc of the name is the one pinned, and it is public; the namesakes are not', () => {
    const corpus = [betaDoc, envDoc, alphaDoc];
    expect(pinnedDoc(corpus)).toBe(alphaDoc);
    const reader = resolveDocAudienceReader([pinning], corpus, anonymous);
    expect(corpus.map((d) => [d.label, reader.doc(identity(d))]))
      .toEqual([['beta pricing', false], ['environment pricing', false], ['alpha pricing', true]]);
  });

  it('CONTROL: an environment book governs every doc, so its public pin publishes the doc it resolves to', () => {
    const envHelp: Book & { packageId?: string } = { ...pinning, name: 'env_help', packageId: undefined };
    const corpus = [betaDoc];
    expect(pinnedDoc(corpus, envHelp)).toBe(betaDoc);
    expect(resolveDocAudienceReader([envHelp], corpus, anonymous).doc(identity(betaDoc))).toBe(true);
  });
});

describe('a book\'s claim is the docs its tree places, for every book BookSchema accepts (§6.7)', () => {
  const PKG = 'com.qa.alpha';
  const corpus: ResolverDoc[] = [
    { name: 'a_one', label: 'a one', packageId: PKG },
    { name: 'b_one', label: 'b one', packageId: PKG },
  ];
  const anonymous = { authenticated: false };
  const SHAPES: Array<[string, Book['groups']]> = [
    ['two rule groups sharing a key', [
      { key: 'k', label: 'First', include: 'a_*' },
      { key: 'k', label: 'Second', include: 'b_*' },
    ]],
    ['two rule groups sharing a key, the second matching nothing', [
      { key: 'k', label: 'First', include: 'a_*' },
      { key: 'k', label: 'Second', include: 'z_*' },
    ]],
    ['two pinned groups sharing a key', [
      { key: 'k', label: 'First', pages: ['a_one'] },
      { key: 'k', label: 'Second', pages: ['b_one'] },
    ]],
    ['a rule group and a pinned group sharing a key', [
      { key: 'k', label: 'First', include: 'a_*' },
      { key: 'k', label: 'Second', pages: ['b_one', '...'] },
    ]],
    ['a pinned group and a rule group sharing a key', [
      { key: 'k', label: 'First', pages: ['b_one'] },
      { key: 'k', label: 'Second', include: 'a_*' },
    ]],
    ['a rule group keyed `uncategorized` beside a rule group', [
      { key: 'uncategorized', label: 'Shelf', include: 'a_*' },
      { key: 'k', label: 'Second', include: 'b_*' },
    ]],
  ];

  /** The names the tree places outside every group keyed `uncategorized` — read off the tree alone. */
  const treeClaims = (book: Book): string[] =>
    resolveBookTree(book, corpus, PKG).groups
      .filter((g) => g.key !== 'uncategorized')
      .flatMap((g) => g.entries.flatMap((e) => (e.doc ? [e.doc] : [])));

  it.each(SHAPES)('%s: the claimed names, the claimed docs and the audiences are the tree\'s', (_, groups) => {
    const authored = { name: 'manual', audience: 'public' as const, groups };
    // The authored book is schema-valid; the resolver reads it with its stamped package.
    expect(BookSchema.safeParse(authored).success).toBe(true);
    const book = { ...authored, packageId: PKG };
    const placed = treeClaims(book);
    expect([...resolveBookClaimedDocs(book, corpus, PKG)].sort()).toEqual([...new Set(placed)].sort());
    // The claimed docs are the docs the tree's claimed entries stand for.
    const placement = resolveBookPlacement(book, corpus, PKG);
    const standFor = placement.tree.groups
      .filter((g) => g.key !== 'uncategorized')
      .flatMap((g) => g.entries.map((e) => placement.docOf(e)))
      .filter((d): d is ResolverDoc => d !== undefined);
    expect(new Set([...placement.pages.values()].flat())).toEqual(new Set(standFor));
    // Each doc's audience: `public` exactly where the tree places it as claimed, else `org`.
    const audiences = resolveDocAudiences([book], corpus);
    const reader = resolveDocAudienceReader([book], corpus, anonymous);
    for (const d of corpus) {
      const claimed = placed.includes(d.name);
      expect([d.name, audiences.get(d.name)]).toEqual([d.name, [claimed ? 'public' : 'org']]);
      expect([d.name, reader.doc(d), reader.name(d.name)]).toEqual([d.name, claimed, claimed]);
    }
  });

  it('the doc a shadowed rule group selected stays `org`; the one the tree shows turns `public`', () => {
    const book = { name: 'manual', audience: 'public' as const, packageId: PKG, groups: SHAPES[0]![1] };
    expect(treeClaims(book)).not.toContain('a_one');
    expect(resolveDocAudiences([book], corpus).get('a_one')).toEqual(['org']);
    expect(resolveDocAudiences([book], corpus).get('b_one')).toEqual(['public']);
  });

  it('an entry stands for the doc its book resolved, also where the book places it without claiming', () => {
    const namesake: ResolverDoc = { name: 'a_one', label: 'other a one', packageId: 'com.qa.beta' };
    const docsWithNamesake = [namesake, ...corpus];
    for (const book of [
      deriveImplicitPackageBook(PKG),
      { name: 'shelf', packageId: PKG, groups: [{ key: 'uncategorized', label: 'Shelf', pages: ['a_one'] }] },
    ]) {
      const placement = resolveBookPlacement(book, docsWithNamesake, PKG);
      const entry = placement.tree.groups.flatMap((g) => g.entries).find((e) => e.doc === 'a_one')!;
      expect([book.name, placement.docOf(entry)]).toEqual([book.name, corpus[0]]);
    }
  });
});

// ── A doc-name pattern matches only what its `*` wildcards spell ─────────────
describe('a doc-name pattern matches only what its `*` wildcards spell', () => {
  // Reference reading with no RegExp: the pattern is literal runs separated by
  // `*`, each `*` standing for any run of characters (none included).
  const spells = (pattern: string, name: string): boolean => {
    const parts = pattern.split('*');
    if (parts.length === 1) return name === pattern;
    const head = parts[0];
    const tail = parts[parts.length - 1];
    if (!name.startsWith(head) || name.length < head.length + tail.length) return false;
    let at = head.length;
    for (const mid of parts.slice(1, -1)) {
      const found = name.indexOf(mid, at);
      if (found === -1 || found + mid.length > name.length - tail.length) return false;
      at = found + mid.length;
    }
    return name.endsWith(tail);
  };

  const META = ['.', '+', '?', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\'];
  const patterns = [
    '*', '**', 'crm_*',
    ...META.flatMap((m) => [m, `*${m}`, `${m}*`, `*${m}*`, `crm${m}*`]),
    '*{0}', '.*', '*.*', '^*$', '(*)', '[*]', '*|*', '*?*', 'a{2}*', '[a-z]*',
  ];
  const names = [
    'crm_intro', 'ops_manual', 'a', 'aa',
    ...META.flatMap((m) => [m, `crm${m}x`, `x${m}`]),
  ];
  const corpus = docs(names);

  it('claims exactly the names the pattern spells, for every RegExp metacharacter around a `*`', () => {
    for (const include of patterns) {
      const book: Book = { name: 'b', groups: [{ key: 'g', label: 'G', include }] };
      const claimed = [...resolveBookClaimedDocs(book, corpus)].sort();
      const expected = names.filter((n) => spells(include, n)).sort();
      expect([include, claimed], include).toEqual([include, expected]);
    }
  });

  it('matches every name only for a pattern made of `*` alone', () => {
    for (const include of patterns) {
      const book: Book = { name: 'b', groups: [{ key: 'g', label: 'G', include }] };
      const claimsAll = resolveBookClaimedDocs(book, corpus).size === new Set(names).size;
      expect([include, claimsAll], include).toEqual([include, /^\*+$/.test(include)]);
    }
  });
});

// ── A public book reaches only the docs it owns, or names (ADR-0046 §6.7) ───
describe('a public book reaches only the docs it owns, or names (§6.7)', () => {
  const PKG = 'com.qa.alpha';
  const OTHER = 'com.qa.beta';
  const anonymous = { authenticated: false };
  const member = { authenticated: true, permissionSets: [], systemPermissions: [] };
  /** One doc per claim path, owned as `owner` says (`undefined`: bound to no package). */
  const docsOwnedBy = (prefix: string, owner?: string): ResolverDoc[] => [
    { name: `${prefix}_any`, ...(owner ? { packageId: owner } : {}) },
    { name: `help_${prefix}`, ...(owner ? { packageId: owner } : {}) },
    { name: `${prefix}_tagged`, tags: ['howto'], ...(owner ? { packageId: owner } : {}) },
    { name: `${prefix}_placed`, group: 'placed', ...(owner ? { packageId: owner } : {}) },
    { name: `${prefix}_rest`, group: 'curated', ...(owner ? { packageId: owner } : {}) },
  ];
  const own = docsOwnedBy('own', PKG);
  const other = docsOwnedBy('other', OTHER);
  const loose = docsOwnedBy('loose');
  const corpus = [...own, ...other, ...loose];
  /** Every claim path: catch-all, name pattern, tag, a doc's own `group`, a `...` rest. */
  const groups: Book['groups'] = [
    { key: 'help', label: 'Help', include: 'help_*' },
    { key: 'tagged', label: 'Tagged', include: { tag: 'howto' } },
    { key: 'placed', label: 'Placed' },
    { key: 'curated', label: 'Curated', pages: ['...'] },
    { key: 'all', label: 'All', include: '*' },
  ];
  const publicBook = (packageId?: string, extra: Book['groups'] = []): Book & { packageId?: string } => ({
    name: 'manual', audience: 'public', groups: [...extra, ...groups], ...(packageId ? { packageId } : {}),
  });
  const claimed = (book: Book & { packageId?: string }) =>
    [...resolveBookPlacement(book, corpus, book.packageId).pages.values()].flat();

  it('a packaged public book claims by every rule and placement only its own package\'s docs', () => {
    const book = publicBook(PKG);
    expect(new Set(claimed(book))).toEqual(new Set(own));
    const audiences = resolveDocAudiences([book], corpus);
    for (const d of own) expect([d.name, audiences.get(d.name)]).toEqual([d.name, ['public']]);
    for (const d of [...other, ...loose]) expect([d.name, audiences.get(d.name)]).toEqual([d.name, ['org']]);
  });

  it('a public book bound to no package claims by every rule and placement only the docs bound to none', () => {
    const book = publicBook();
    expect(new Set(claimed(book))).toEqual(new Set(loose));
    const reader = resolveDocAudienceReader([book], corpus, anonymous);
    for (const d of loose) expect([d.name, reader.doc(d)]).toEqual([d.name, true]);
    for (const d of [...own, ...other]) expect([d.name, reader.doc(d)]).toEqual([d.name, false]);
  });

  it('a group\'s own `package` scope does not widen what a public book reaches', () => {
    const book = { ...publicBook(PKG), groups: [{ key: 'beta', label: 'Beta', include: '*', package: OTHER }] };
    expect(claimed(book)).toEqual([]);
  });

  it('pinning the exact name brings any doc into a public book\'s tree, and does not publish it', () => {
    const pins = [{ key: 'pins', label: 'Pins', pages: ['other_any', { doc: 'loose_any' }] }];
    const book = publicBook(PKG, pins);
    expect(claimed(book)).toEqual(expect.arrayContaining([other[0], loose[0]]));
    // The book governs neither doc, so its pin lists them and never publishes them.
    const reader = resolveDocAudienceReader([book], corpus, anonymous);
    expect([reader.doc(other[0]!), reader.doc(loose[0]!)]).toEqual([false, false]);
    // CONTROL: a signed-in member reads both at the default their governing books leave them.
    const signedIn = resolveDocAudienceReader([book], corpus, member);
    expect([signedIn.doc(other[0]!), signedIn.doc(loose[0]!)]).toEqual([true, true]);
  });

  it('a doc a public book no longer reaches is read signed in, and the placement names why', () => {
    const book = publicBook(PKG);
    const placement = resolveBookPlacement(book, corpus, PKG);
    const why = new Map(placement.unreached.map((u) => [u.doc, [u.group, u.by]]));
    for (const d of [...other, ...loose]) {
      const reader = resolveDocAudienceReader([book], corpus, member);
      expect([d.name, reader.doc(d), resolveDocAudienceReader([book], corpus, anonymous).doc(d)])
        .toEqual([d.name, true, false]);
    }
    // Each one is named once, under the first group that names it, with how.
    // A rule's package scope already left another package's doc out, so only
    // the doc's own placement names it.
    expect(loose.map((d) => why.get(d))).toEqual([
      ['all', 'include'], ['help', 'include'], ['tagged', 'include'], ['placed', 'group'], ['curated', 'group'],
    ]);
    expect(other.map((d) => why.get(d))).toEqual([
      undefined, undefined, undefined, ['placed', 'group'], ['curated', 'group'],
    ]);
    // The book's own docs, and docs no rule names, are never listed.
    expect(own.some((d) => why.has(d))).toBe(false);
    const unnamed = resolveBookPlacement({ ...book, groups: [{ key: 'help', label: 'Help', include: 'help_*' }] }, corpus, PKG);
    expect(unnamed.unreached.map((u) => u.doc.name)).toEqual(['help_loose']);
  });

  it('a pinned doc is not listed as unreached, and a book of any other audience lists nothing', () => {
    const pinned = resolveBookPlacement(publicBook(PKG, [{ key: 'pins', label: 'Pins', pages: ['other_any'] }]), corpus, PKG);
    expect(pinned.unreached.map((u) => u.doc)).not.toContain(other[0]);
    for (const audience of ['org', { permissionSet: 'ops' }, { systemPermission: 'ops.access' }] as const) {
      const placement = resolveBookPlacement({ ...publicBook(PKG), audience }, corpus, PKG);
      expect([audience, placement.unreached]).toEqual([audience, []]);
    }
  });

  // The ruling scopes public books. An `'org'` or gated book keeps reading a
  // doc's own `group` placement across packages: such a placement never makes
  // a doc readable without sign-in, so it stays the doc author's choice.
  it('an org or gated book keeps its rules and a doc\'s own placement as they read before', () => {
    for (const audience of ['org', { permissionSet: 'ops' }, { systemPermission: 'ops.access' }] as const) {
      const book = { ...publicBook(PKG), audience, groups: groups.filter((g) => g.include !== '*') };
      const names = new Set(claimed(book).map((d) => d.name));
      expect([audience, names.has('other_placed'), names.has('loose_placed'), names.has('help_loose')])
        .toEqual([audience, true, true, true]);
      // Another package's doc stays out of a rule's package scope, as before.
      expect([audience, names.has('help_other')]).toEqual([audience, false]);
    }
  });
});

// ── A gated book keeps its claim over the environment's namesake (§6.7) ─────
describe('a gated book keeps its claim over the environment\'s package-less doc of the same name (§6.7)', () => {
  const PKG = 'com.qa.alpha';
  const own: ResolverDoc = { name: 'guide', label: 'alpha doc', packageId: PKG };
  const environments: ResolverDoc = { name: 'guide', label: 'environment doc' };
  const member = { authenticated: true, permissionSets: [], systemPermissions: [] };
  const holder = { authenticated: true, permissionSets: ['ops'], systemPermissions: ['ops.read'] };
  const anonymous = { authenticated: false };
  // An environment book whose second group scopes to the package, so the
  // package is one of the book's packages and ships a doc of the name.
  const gated = (
    first: Book['groups'][number],
    audience: Book['audience'] = { permissionSet: 'ops' },
  ): AudienceBook => ({
    name: 'ops_manual',
    audience,
    groups: [first, { key: 'misc', label: 'Misc', include: 'x_*', package: PKG }],
  });
  const packageOrgBook: AudienceBook = {
    name: 'alpha_manual', audience: 'org', packageId: PKG, groups: [{ key: 'g', label: 'G', include: 'guide' }],
  };
  const orders: Array<[string, ResolverDoc[]]> = [
    ['package doc listed first', [own, environments]],
    ['environment doc listed first', [environments, own]],
  ];
  const ways: Array<[string, Book['groups'][number], (d: ResolverDoc) => ResolverDoc]> = [
    ['a name rule', { key: 'all', label: 'All', include: 'guide*' }, (d) => d],
    ['a `...` rest', { key: 'all', label: 'All', include: 'guide*', pages: ['...'] }, (d) => d],
    ['the doc\'s own `group`', { key: 'all', label: 'All', include: 'none_*' }, (d) => (d.packageId ? d : { ...d, group: 'all' })],
  ];
  type AudienceBook = Book & { packageId?: string };

  for (const [order, corpus] of orders) {
    it.each(ways)(`the environment's doc stays under the gate, claimed by %s (${order})`, (_, first, shape) => {
      const books = [gated(first), packageOrgBook];
      const list = corpus.map(shape);
      const asMember = resolveDocAudienceReader(books, list, member);
      expect([asMember.doc({ name: 'guide' }), asMember.address('guide')]).toEqual([false, false]);
      const asHolder = resolveDocAudienceReader(books, list, holder);
      expect([asHolder.doc({ name: 'guide' }), asHolder.address('guide')]).toEqual([true, true]);
    });

    it(`the tree still shows the book's own package's doc, once (${order})`, () => {
      const books = [gated(ways[0][1]), packageOrgBook];
      const tree = resolveBookTree(books[0], [...corpus], undefined, books);
      expect(tree.groups.map((g) => [g.key, g.entries.map((e) => e.label)])).toEqual([
        ['all', ['alpha doc']],
        ['misc', []],
      ]);
      expect([...resolveBookClaimedDocs(books[0], [...corpus])]).toEqual(['guide']);
    });
  }

  it('a doc asked by a name with no package, absent from the corpus, is judged under the gate', () => {
    const publicPackageBook: AudienceBook = {
      name: 'alpha_public', audience: 'public', packageId: PKG, groups: [{ key: 'g', label: 'G', include: 'guide' }],
    };
    const reader = resolveDocAudienceReader([gated(ways[0][1]), publicPackageBook], [own], member);
    expect(reader.doc({ name: 'guide' })).toBe(false);
    expect(reader.doc({ name: 'guide', packageId: PKG })).toBe(true);
  });

  it.each([
    ['{ permissionSet }', { permissionSet: 'ops' }],
    ['{ systemPermission }', { systemPermission: 'ops.read' }],
  ] as const)('both gated forms keep the claim: %s', (_, audience) => {
    const books = [gated(ways[0][1], audience), packageOrgBook];
    expect(resolveDocAudienceReader(books, [own, environments], member).doc({ name: 'guide' })).toBe(false);
    expect(resolveDocAudienceReader(books, [own, environments], holder).doc({ name: 'guide' })).toBe(true);
  });

  it('CONTROL: a public book does not regain the claim, so the environment\'s doc is not opened', () => {
    const books = [gated(ways[0][1], 'public')];
    const reader = resolveDocAudienceReader(books, [own, environments], anonymous);
    expect([reader.doc({ name: 'guide' }), reader.doc({ name: 'guide', packageId: PKG })]).toEqual([false, false]);
  });

  it('CONTROL: with no package of the book shipping the name, the gate claims the environment\'s doc as before', () => {
    const books = [gated(ways[0][1]), packageOrgBook];
    const reader = resolveDocAudienceReader(books, [environments], member);
    expect(reader.doc({ name: 'guide' })).toBe(false);
  });
});

// ── A gated book's namesake claim, placed as if its packages shipped no doc of the name ──
describe('a gated book claims the environment\'s namesake where it would without its packages\' doc of the name (§6.7)', () => {
  const P = 'com.qa.p';
  const pkgDoc: ResolverDoc = { name: 'guide', label: 'p doc', packageId: P };
  const envDoc: ResolverDoc = { name: 'guide', label: 'environment doc' };
  const member = { authenticated: true, permissionSets: [], systemPermissions: [] };
  const holder = { authenticated: true, permissionSets: ['y'], systemPermissions: [] };
  type AudienceBook = Book & { packageId?: string };
  const packageOrgBook: AudienceBook = {
    name: 'p_manual', audience: 'org', packageId: P, groups: [{ key: 'g', label: 'G', include: 'guide' }],
  };
  const shapes: Array<[string, AudienceBook[]]> = [
    ['a rule in a group scoped to the package', [
      { name: 'ops', audience: { permissionSet: 'y' }, groups: [{ key: 'g', label: 'G', include: 'guide', package: P }] },
      packageOrgBook,
    ]],
    ['a pin in a group scoped to the package', [
      { name: 'ops', audience: { permissionSet: 'y' }, groups: [{ key: 'g', label: 'G', pages: ['guide'], package: P }] },
      packageOrgBook,
    ]],
    ['a rule in a package book\'s own scope', [
      { name: 'ops', audience: { permissionSet: 'y' }, packageId: P, groups: [{ key: 'g', label: 'G', include: 'guide' }] },
      packageOrgBook,
    ]],
  ];

  for (const [order, corpus] of [['package doc first', [pkgDoc, envDoc]], ['environment doc first', [envDoc, pkgDoc]]] as const) {
    it.each(shapes)(`%s: the environment's doc is judged under the gate (${order})`, (_, books) => {
      const asMember = resolveDocAudienceReader(books, [...corpus], member);
      expect([asMember.doc({ name: 'guide' }), asMember.address('guide')]).toEqual([false, false]);
      const asHolder = resolveDocAudienceReader(books, [...corpus], holder);
      expect([asHolder.doc({ name: 'guide' }), asHolder.address('guide')]).toEqual([true, true]);
    });

    it.each(shapes)(`%s: the tree, the pages and the unreached list are the prefer-local ones (${order})`, (_, books) => {
      const placement = resolveBookPlacement(books[0], [...corpus], books[0].packageId, books);
      expect(placement.tree.groups.map((g) => [g.key, g.entries.map((e) => e.label)])).toEqual([['g', ['p doc']]]);
      expect([...placement.pages.entries()].map(([n, ds]) => [n, ds.map((d) => d.label)])).toEqual([['guide', ['p doc']]]);
      expect(placement.unreached).toEqual([]);
    });
  }

  it('CONTROL: the package\'s own doc keeps its own books\' reading', () => {
    const [, books] = shapes[0];
    expect(resolveDocAudienceReader(books, [pkgDoc, envDoc], member).doc({ name: 'guide', packageId: P })).toBe(true);
  });
});

// ── A doc several gated books claim reads as the union of their gates ──────
describe('a gated book\'s namesake claim joins the doc\'s other gates as a union (§6.7)', () => {
  type AudienceBook = Book & { packageId?: string };
  const books: AudienceBook[] = [
    { name: 'a_manual', audience: { permissionSet: 'x' }, packageId: 'q', groups: [{ key: 'a', label: 'A', include: 'guide' }] },
    { name: 'b_manual', audience: { permissionSet: 'y' }, packageId: 'p', groups: [{ key: 'g', label: 'G', include: 'none_*' }] },
  ];
  const corpus: ResolverDoc[] = [{ name: 'guide', group: 'g' }, { name: 'guide', packageId: 'p' }];
  const caller = (sets: string[]) => ({ authenticated: true, permissionSets: sets, systemPermissions: [] });

  it.each([
    ['x', true],
    ['y', true],
    ['none', false],
  ] as const)('a %s holder reads the environment\'s doc as the union of the two books\' gates', (set, allowed) => {
    const reader = resolveDocAudienceReader(books, corpus, caller(set === 'none' ? [] : [set]));
    expect([reader.doc({ name: 'guide' }), reader.address('guide'), reader.name('guide')]).toEqual([allowed, allowed, allowed]);
  });
});

// ── A name whose verdict is the AND of two different gates ─────────────────
describe('resolveDocAudiences refuses a name no single audience list expresses; the reader answers it (§6.7)', () => {
  type AudienceBook = Book & { packageId?: string };
  const books: AudienceBook[] = [
    { name: 'b1', audience: { systemPermission: 'c1' }, groups: [
      { key: 'uncategorized', label: 'U' },
      { key: 'extra', label: 'E', package: 'p2' },
    ] },
    { name: 'b2', audience: { permissionSet: 's2' }, packageId: 'p2', groups: [{ key: 'extra', label: 'E' }] },
  ];
  const corpus: ResolverDoc[] = [{ name: 'intro', group: 'extra' }, { name: 'intro', packageId: 'p2', group: 'uncategorized' }];
  const caller = (sets: string[], caps: string[]) => ({ authenticated: true, permissionSets: sets, systemPermissions: caps });

  it('throws, fail closed, rather than list a wider verdict', () => {
    expect(() => resolveDocAudiences(books, corpus)).toThrow(
      "resolveDocAudiences: doc 'intro' is claimed only by differently gated books whose combined verdict "
      + 'no single audience list expresses; read it with resolveDocAudienceReader',
    );
  });

  it.each([
    ['neither gate', [], [], false],
    ['c1 alone', [], ['c1'], false],
    ['s2 alone', ['s2'], [], false],
    ['s2 and c1', ['s2'], ['c1'], true],
  ] as const)('the reader answers the name: a caller holding %s', (_, sets, caps, allowed) => {
    expect(resolveDocAudienceReader(books, corpus, caller([...sets], [...caps])).name('intro')).toBe(allowed);
  });
});

// ── A doc the corpus does not hold ──────────────────────────────────────────
describe('a doc identity absent from the corpus is never admitted wider than the books\' trees alone admit it (§6.7)', () => {
  type AudienceBook = Book & { packageId?: string };
  const books: AudienceBook[] = [
    { name: 'b0', audience: { permissionSet: 's2' }, packageId: 'p2', groups: [
      { key: 'g1', label: 'G1', include: 'none_*', package: 'p1' },
      { key: 'misc', label: 'Misc', include: 'x_*' },
    ] },
    { name: 'b2', audience: { permissionSet: 's1' }, packageId: 'p2', groups: [{ key: 'all', label: 'All', pages: ['x_a'] }] },
  ];
  const corpus: ResolverDoc[] = [{ name: 'x_a', group: 'g1' }, { name: 'x_a', packageId: 'p1' }];
  const s2 = { authenticated: true, permissionSets: ['s2'], systemPermissions: [] };

  it('refuses the absent identity to a caller the trees alone do not admit', () => {
    expect(resolveDocAudienceReader(books, corpus, s2).doc({ name: 'x_a', packageId: 'p2' })).toBe(false);
  });

  it('CONTROL: the same identity, held by the corpus, reads as its own claims say', () => {
    const held = [...corpus, { name: 'x_a', packageId: 'p2' }];
    expect(resolveDocAudienceReader(books, held, s2).doc({ name: 'x_a', packageId: 'p2' })).toBe(true);
  });

  it('CONTROL: an absent identity a gated book claims with the prefer-local rule off reads as the trees alone say', () => {
    const gated: AudienceBook[] = [
      { name: 'b1', audience: { permissionSet: 's1' }, packageId: 'p1', groups: [{ key: 'all', label: 'All', include: 'x_*', package: 'p2' }] },
      { name: 'b9', audience: { permissionSet: 's9' }, packageId: 'p1', groups: [{ key: 'k', label: 'K', include: 'x_b' }] },
    ];
    const held: ResolverDoc[] = [{ name: 'x_b' }, { name: 'x_b', packageId: 'p1' }];
    const caller = (sets: string[]) => ({ authenticated: true, permissionSets: sets, systemPermissions: [] });
    // The trees alone read the name as the s9 gate and the identity as the s1 gate.
    expect([['s1'], ['s9'], ['s1', 's9'], []].map((sets) => resolveDocAudienceReader(gated, held, caller(sets)).doc({ name: 'x_b', packageId: 'p2' })))
      .toEqual([false, false, true, false]);
  });

  it('a restored claim never lifts the trees\' cap on the name for an identity the corpus lacks', () => {
    const capped: AudienceBook[] = [
      { name: 'b1', audience: { systemPermission: 'c1' }, packageId: 'p2', groups: [
        { key: 'g1', label: 'G1', include: 'guide*' },
        { key: 'g2', label: 'G2', include: 'none_*', package: 'p1' },
      ] },
      { name: 'b2', audience: { permissionSet: 's2' }, packageId: 'p1', groups: [{ key: 'g1', label: 'G1', include: 'none_*' }] },
    ];
    const held: ResolverDoc[] = [{ name: 'guide' }, { name: 'guide', packageId: 'p1', group: 'g1' }];
    const c1 = resolveDocAudienceReader(capped, held, { authenticated: true, permissionSets: [], systemPermissions: ['c1'] });
    expect(c1.doc({ name: 'guide', packageId: 'p2' })).toBe(false);
    // CONTROL: the environment's own doc, which the corpus holds, keeps the restored claim.
    expect(c1.doc({ name: 'guide' })).toBe(true);
  });
});

// ── The name-keyed map reads both claim passes, as the reader does ─────────
describe('resolveDocAudiences never admits a caller the reader\'s name verdict refuses (§6.7)', () => {
  type AudienceBook = Book & { packageId?: string };
  const books: AudienceBook[] = [
    { name: 'b0', audience: { permissionSet: 's2' }, packageId: 'p1', groups: [
      { key: 'more', label: 'More', include: '*', order: 0 },
      { key: 'main', label: 'Main', include: '*a*', package: 'p1' },
    ] },
    { name: 'b1', audience: { permissionSet: 's2' }, packageId: 'p1', groups: [
      { key: 'main', label: 'Main', include: 'g*e' },
      { key: 'extra', label: 'Extra', include: 'guide*', pages: ['...', 'intro'] },
      { key: 'more', label: 'More', include: 'intro', package: 'p2' },
    ] },
    { name: 'b2', audience: { systemPermission: 'c1' }, packageId: 'p1', groups: [
      { key: 'uncategorized', label: 'Other', include: { tag: 't1' } },
      { key: 'extra', label: 'Extra', include: 'guide*' },
    ] },
  ];
  const corpus: ResolverDoc[] = [
    { name: 'guides', packageId: 'p3' }, { name: 'guide', packageId: 'p2' }, { name: 'guides' },
    { name: 'faq', packageId: 'p1' }, { name: 'guides', packageId: 'p1', tags: ['t1'] },
  ];
  const callers = [
    { authenticated: false },
    { authenticated: true, permissionSets: [], systemPermissions: [] },
    { authenticated: true, permissionSets: ['s2'], systemPermissions: [] },
    { authenticated: true, permissionSets: [], systemPermissions: ['c1'] },
  ];

  it('answers every name as the reader\'s name verdict does, for every caller', () => {
    const audiences = resolveDocAudiences(books, corpus);
    for (const caller of callers) {
      const reader = resolveDocAudienceReader(books, corpus, caller);
      for (const name of ['guides', 'guide', 'faq']) {
        expect([name, docAudienceAllows(audiences.get(name), caller)]).toEqual([name, reader.name(name)]);
      }
    }
  });

  it('CONTROL: a holder of the gate both passes read admits the name', () => {
    const s2 = callers[2]!;
    expect(docAudienceAllows(resolveDocAudiences(books, corpus).get('guides'), s2)).toBe(true);
    expect(resolveDocAudienceReader(books, corpus, s2).name('guides')).toBe(true);
  });
});

// ── `?` is not part of the doc-name pattern grammar (ADR-0046 §6.2.1) ───────
describe('`?` in an include pattern is refused at publish and loaded at rest', () => {
  const book = (include: unknown) => ({
    name: 'ops_manual', label: 'Ops', audience: { permissionSet: 'ops' }, groups: [{ key: 'g', label: 'G', include }],
  });
  const entry = (include: unknown) => ({
    manifest: { id: 'com.example.core', name: 'core', version: '1.0.0', type: 'app', namespace: 'crm', books: [book(include)] },
  });

  it.each(['guides?', '?', 'guide*?', 'a?b*', '?guide*'])('refuses %s at every strict parse, naming the include', (include) => {
    const result = BookSchema.safeParse(book(include));
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => [i.code, i.path.join('.')])).toEqual([['custom', 'groups.0.include']]);
    expect(() => defineStack({ books: [book(include)] } as never)).toThrow(/books\.0\.groups\.0\.include/);
    const strict = parseWithPosture(ArtifactPackageSchema, entry(include), 'strict');
    expect(strict.success).toBe(false);
    expect(strict.findings).toEqual([]);
  });

  it.each(['guides?', 'a?b*'])('loads %s at rest, with one finding named by the rule\'s entry', (include) => {
    const definition = parseAtRest(ObjectStackDefinitionSchema, { books: [book(include)] });
    expect(definition.success).toBe(true);
    expect(definition.findings.map((f) => [f.ruleId, f.path.join('.')])).toEqual([
      [BOOK_INCLUDE_QUESTION_MARK_RULE_ID, 'books.0.groups.0.include'],
    ]);
    const artifact = parseWithPosture(ArtifactPackageSchema, entry(include), 'at-rest');
    expect(artifact.success).toBe(true);
    expect(artifact.findings.map((f) => [f.ruleId, f.path.join('.')])).toEqual([
      [BOOK_INCLUDE_QUESTION_MARK_RULE_ID, 'manifest.books.0.groups.0.include'],
    ]);
    expect(describeAtRestFinding(artifact.findings[0]!)).toMatch(/^Loaded as stored although a save or publish refuses it/);
  });

  it('the rule\'s id is its upgrade entry\'s id', () => {
    expect(BOOK_INCLUDE_QUESTION_MARK_RULE_ID).toBe(questionMarkEntry.id);
  });

  it.each(['guide*', 'crm_guide_*', 'guide', '*_intro', '.*', '[*]'])('CONTROL: still accepts %s', (include) => {
    expect(BookSchema.safeParse(book(include)).success).toBe(true);
  });

  it('CONTROL: a tag rule is untouched', () => {
    expect(BookSchema.safeParse(book({ tag: 'tutorial?' })).success).toBe(true);
  });
});

// ── Inline translation maps retired in 17.0.0 (#4667, ADR-0049) ─────────────
describe('retired book translation maps', () => {
  it('rejects a book-level `translations` map and names the live neighbour', () => {
    // The prescription has to mention `doc.translations`: that key is live on
    // every doc render path and is what the author actually wanted. Without it
    // the rejection reads as "localization is unsupported", which is false.
    const parse = () => BookSchema.parse({
      name: 'crm_guide', label: 'CRM Guide',
      translations: { 'zh-CN': { label: 'CRM 指南' } },
      groups: [{ key: 'basics', label: 'Basics' }],
    });
    expect(parse).toThrow(/translations.*removed.*17\.0\.0/s);
    expect(parse).toThrow(/doc\.translations/s);
  });

  it('rejects the `i18n` alias with the same prescription, not a rename', () => {
    // `i18n` used to alias `translations`. An alias surviving its target would
    // answer "did you mean `translations`?" — a rename onto a key that is gone.
    expect(() => BookSchema.parse({
      name: 'crm_guide', label: 'CRM Guide',
      i18n: { 'zh-CN': { label: 'CRM 指南' } },
      groups: [{ key: 'basics', label: 'Basics' }],
    })).toThrow(/translations.*removed/s);
  });

  it('rejects a GROUP-level `translations` map — the tombstone, not a silent strip', () => {
    // BookGroupSchema is a plain z.object with no .strict(), so this key is
    // TOMBSTONED rather than deleted. Pinning the throw is what proves the
    // tombstone is still there: a plain delete here would make zod strip the
    // key silently and this test would fail with "expected to throw".
    expect(() => BookSchema.parse({
      name: 'crm_guide', label: 'CRM Guide',
      groups: [{ key: 'basics', label: 'Basics', translations: { 'zh-CN': { label: '基础' } } }],
    })).toThrow(/translations.*removed.*17\.0\.0/s);
  });

  it('still accepts a book with no translation map', () => {
    expect(() => BookSchema.parse({
      name: 'crm_guide', label: 'CRM Guide',
      groups: [{ key: 'basics', label: 'Basics', include: 'crm_*' }],
    })).not.toThrow();
  });
});

// ==========================================
// book-tree response contract (#12038)
// ==========================================

describe('ResolvedBookSchema is the book-tree response contract', () => {
  // The conformance suite for the `GET /meta/book/:name/tree` ledger rows
  // (#3877's no-row-without-conformance rule). Stronger than the handwritten
  // captures its meta.* siblings use: `resolveBookTree()` is pure and lives in
  // this file's module, so the suite drives the REAL producer and parses what
  // it actually returns.
  const spine: Book = {
    name: 'crm_guide',
    label: 'CRM Guide',
    groups: [
      { key: 'basics', label: 'Basics', include: 'crm_*' },
      { key: 'links', label: 'Links', pages: ['---', { href: 'https://example.com', label: 'Site', badge: 'new' }] },
    ],
  };
  const resolverDocs: ResolverDoc[] = [
    { name: 'crm_intro', label: 'Intro', description: 'Start here', order: 1 },
    { name: 'crm_setup', label: 'Setup', order: 2 },
  ];

  it('parses the real resolver output and PRESERVES it', () => {
    const tree = resolveBookTree(BookSchema.parse(spine) as Book, resolverDocs);
    const result = ResolvedBookSchema.safeParse(tree);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toEqual(JSON.parse(JSON.stringify(tree)));
  });

  it('the honest-empty tree parses — a book whose rules match nothing is a declared, legal body', () => {
    const empty = { name: 'crm_guide', groups: [] };
    expect(ResolvedBookSchema.safeParse(empty).success).toBe(true);
  });

  it('each schema stays type-identical to the interface the resolver is typed by', () => {
    // The interfaces remain the compile-time source `resolveBookTree` is typed
    // by; these pins are what keeps the Zod transcription from drifting.
    expectTypeOf<z.infer<typeof ResolvedEntrySchema>>().toEqualTypeOf<ResolvedEntry>();
    expectTypeOf<z.infer<typeof ResolvedGroupSchema>>().toEqualTypeOf<ResolvedGroup>();
    expectTypeOf<z.infer<typeof ResolvedBookSchema>>().toEqualTypeOf<ResolvedBook>();
  });
});
