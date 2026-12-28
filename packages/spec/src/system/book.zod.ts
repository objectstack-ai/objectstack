// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { retiredKey } from '../shared/retired-key';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { BOOK_INCLUDE_QUESTION_MARK_RULE_ID, reportAtRestToleratedRule } from '../automation/at-rest-tolerance';

/**
 * Package Documentation Navigation — the `book` element (ADR-0046 §6).
 *
 * A `book` is the **spine** of a table of contents: an ordered set of groups
 * (sections) plus identity and access. It deliberately does NOT store its
 * members. Membership — which doc sits in which group — is **derived** from a
 * rule on each group (`include` glob/tag) plus an optional per-doc
 * `order`/`group`, never held in a central array.
 *
 * Why a spine and not a container (ADR-0046 §6.2.1): storing the whole tree in
 * one array conflates low-cardinality group definitions (curated by a human,
 * rarely changed) with high-cardinality membership (churned by the AI on every
 * new doc). A central array forces a read-modify-write on every doc the AI
 * adds — stale/concurrent edits silently drop or reorder siblings — and breaks
 * overlay (RFC 7396 replaces arrays atomically, shadowing docs a later package
 * version adds). A derived spine removes the write entirely: the AI creates a
 * doc named to match a rule and it files itself (create-and-forget), and the
 * only per-doc storage is the scalar `doc.order`, which merges cleanly.
 */

/** A node inside an explicit `pages` override (the curated-order escape hatch). */
export const BookNodeSchema = lazySchema(() =>
  z.union([
    z.string(), // a doc name, or the literals '---' / '...'
    z.object({
      doc: z.string().optional().describe('Doc name to reference'),
      href: z.string().optional().describe('External link (use instead of `doc`)'),
      label: z.string().optional().describe('Optional label override; title authority stays in the doc'),
      badge: z.string().optional().describe('e.g. "beta" | "new"'),
      icon: z.string().optional(),
    }),
  ]),
);
export type BookNode =
  | string
  | { doc?: string; href?: string; label?: string; badge?: string; icon?: string };

/**
 * The refusal for a `?` in a doc-name pattern (ADR-0046 §6.2.1): the pattern
 * grammar is doc-name characters plus one wildcard, `*`; `?` is not in it and
 * is refused. It is refused at publish, never at load: every authoring door
 * (`defineStack`, `os validate` / `lint` / `build`, the Studio, REST and MCP
 * save) parses strict, and a body already published or stored is loaded past
 * it with a finding ({@link BOOK_INCLUDE_QUESTION_MARK_RULE_ID}, one of
 * `AT_REST_TOLERATED_RULES`). A refinement, as that mechanism needs, so the
 * published JSON Schema does not carry it (`dropped-refinements.baseline.json`).
 */
const BOOK_INCLUDE_NO_QUESTION_MARK =
  'A doc-name pattern has one wildcard, `*`, which stands for any run of characters (none included). `?` is '
  + 'not part of the pattern grammar and is refused. Write the pattern with `*` (`crm_guide*` matches '
  + '`crm_guide` and `crm_guides`), or name each doc in the group\'s `pages`.';

/** Rule that derives a group's membership without storing it. */
export const BookIncludeSchema = lazySchema(() =>
  z.union([
    z
      .string()
      .superRefine((pattern, ctx) => {
        if (pattern.includes('?')) {
          reportAtRestToleratedRule(ctx, BOOK_INCLUDE_QUESTION_MARK_RULE_ID, { path: [], message: BOOK_INCLUDE_NO_QUESTION_MARK });
        }
      })
      .describe('Glob over doc names, e.g. "crm_guide_*". `*` is the only wildcard; a `?` is refused'),
    z.object({ tag: z.string() }).describe('Match by doc tag (§5 vocabulary)'),
  ]),
);
export type BookInclude = string | { tag: string };

/**
 * Book-level and group-level inline translation maps, retired in 17.0.0
 * (#4667, ADR-0049).
 *
 * The trap here was PROXIMITY, not plausibility. `doc.translations` — two files
 * over, the same shape, the same name — is read on every path that renders a
 * doc. So a book's own map reads as the same feature switched on one level up.
 * It never was: no resolver read a book's own map, and the tree endpoint and
 * the portal rendered `label` / `description` verbatim. A localized book was
 * parsed, stored, round-tripped — and rendered in the authoring locale to every
 * reader.
 *
 * The spine's strings now localize through the one path the rest of the
 * platform uses: the translation bundle's `books` group
 * (`books.<name>.label` / `.description`, `books.<name>.groups.<key>.label`),
 * overlaid by `translateBook` (`i18n-resolver.ts`) on `GET /meta/book` and on
 * the tree. So the prescription is a move, not only a delete — and the inline
 * map stays retired, because a second translation path is the trap.
 *
 * Shared by both levels deliberately: an author who localized one almost
 * certainly localized the other, and splitting the wording would make the second
 * rejection read like a different problem.
 */
const BOOK_TRANSLATIONS_RETIRED =
  'Inline `translations` on a book (and on a book group) was removed in @objectstack/spec '
  + '17.0.0 (ADR-0049) — no resolver ever read it, so a localized book shipped its '
  + 'authoring-locale strings to every reader. Delete the key and move each locale\'s strings '
  + 'into the translation bundle: `books.<book>.label` / `.description` and '
  + '`books.<book>.groups.<group_key>.label` (`os i18n extract` seeds them). The book list, '
  + 'the book tree and the docs sidebar resolve those per reader locale. A doc\'s own title '
  + 'and body still localize through `doc.translations`. '
  + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

export const BookGroupSchema = lazySchema(() =>
  z.object({
    key: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/, 'group key must be lowercase snake_case')
      .describe('Stable group key (used by overrides, deep links, explicit `doc.group`)').meta({ title: 'Key' }),
    label: z.string().describe('Section title — first-class, i18n-homed: translated by `books.<book>.groups.<key>.label` in the translation bundle').meta({ title: 'Label' }),
    // TOMBSTONE, not a deletion: `BookGroupSchema` is a plain `z.object` with
    // no `.strict()`, so a bare delete would have zod silently STRIP the key —
    // replacing one silent no-op with another. `retiredKey` types it `never`
    // (a tsc error at the authoring site) and raises the prescription on parse.
    // Its liveness row therefore STAYS: the key is still in the walked shape.
    translations: retiredKey(BOOK_TRANSLATIONS_RETIRED),
    order: z.number().optional().describe('Order of THIS group within the book').meta({ title: 'Order' }),
    include: BookIncludeSchema.optional().describe('Rule that derives membership (glob or tag)').meta({ title: 'Include' }),
    package: z
      .string()
      .optional()
      .describe(
        'Scope the rule to a package id (default: the book package; cross-package via ADR-0048). '
          + "Scoping places docs in the tree and never decides who reads them: a doc's readers are decided by "
          + "its governing books, the books of its own package and the environment's own. In a 'public' book a "
          + "rule reaches only the docs owned as the book is owned, whatever this names; pinning another "
          + "package's doc by its exact name in `pages` lists it without publishing it. To publish such a doc, "
          + "claim it from a 'public' book of its own package, move it into a package (Studio's package menu) "
          + "and publish it from that package's book, or declare an override of its package's book (ADR-0046 §6.7)",
      )
      .meta({ title: 'Package' }),
    // `xReference: 'doc'` declares the binding the property NAME misstates:
    // every string here names a DOC (or is a `'---'` / `'...'` literal), never
    // a `page` item. The reference index (`reference-sites.ts`) derives its
    // sites from property names, and `pages` spells the plural of the `page`
    // type, so without this marker a doc's "Used by" answer missed the book
    // and a namespace copy left the book's doc pins unrenamed. The marker is
    // read the way `.meta({ xExpression })` is: through `z.toJSONSchema`.
    pages: z
      .array(BookNodeSchema)
      .meta({ xReference: 'doc' })
      .optional()
      .describe('OPTIONAL explicit override — hand-pin a curated order; wins over `include`').meta({ title: 'Pages' }),
  }),
);
export type BookGroup = {
  key: string;
  label: string;
  order?: number;
  include?: BookInclude;
  package?: string;
  pages?: BookNode[];
};

/**
 * The refusal for an audience that names both gates (ADR-0046 §6.7).
 *
 * The two object forms are alternatives, never a conjunction: `audienceAllows`
 * reads one of them. Before this refusal the older `{ permissionSet }` arm,
 * a plain object, accepted `{ permissionSet, systemPermission }` and stripped
 * the capability without a word — the author believed the book was gated on a
 * capability and it was gated on one set. The refusal is narrow on purpose:
 * only the second gate key is refused, so no other shape that parsed before is
 * refused now. Every authoring door meets it at the parse (`defineStack`, the
 * `/meta` save), which is why it lives here and not in a lint rule: a
 * `defineStack` config is parsed before any rule runs, so a rule would never
 * see the key.
 */
const BOOK_AUDIENCE_ONE_GATE =
  'A book audience names ONE gate, and this one names two: `permissionSet` and `systemPermission`. '
  + 'Keep `systemPermission` when the readers are everyone who holds a capability through any '
  + 'permission set (the form for an app\'s manual, matching the app\'s `requiredPermissions`); keep '
  + '`permissionSet` when the readers are the holders of that one set. Delete the other key.';

/**
 * Access audience for a book — a reference into the permission model
 * (ADR-0046 §6.7, vocabulary per ADR-0090). The gate is a capability
 * reference, never a distribution one: books ship in packages, and packages
 * own permission sets but never positions (ADR-0090 D9) — a package gating
 * its Admin Guide to its own `crm_admin` set keeps provenance and uninstall
 * semantics intact (ADR-0086).
 *
 * Two gated forms:
 *  - `{ permissionSet }` — the reader holds that ONE named set;
 *  - `{ systemPermission }` — the reader holds that capability (a
 *    `systemPermissions` token, ADR-0066 D1) through ANY set, the same answer
 *    an app's `requiredPermissions: [token]` gets in a session (on a delegated
 *    OAuth grant the delegating person's own capabilities decide, whatever the
 *    token carries — ADR-0090 D10). This is the form for a
 *    manual that belongs to an app gated on a capability several sets grant
 *    (Setup's `setup.access`): a set name would shut out every other holder.
 *
 * An audience names one of the two, never both: the pair is refused at the
 * parse ({@link BOOK_AUDIENCE_ONE_GATE}).
 */
export const BookAudienceSchema = lazySchema(() =>
  z.union([
    z.literal('org'), // default — inherits the package grant (§3.6)
    z.literal('public'), // ≡ the built-in `guest` position (ADR-0090 D9): anonymous, indexable
    z.object({
      // `xReference: 'permission'`: read by the reference index, as a group's `pages` is.
      permissionSet: z.string().meta({ xReference: 'permission' }), // gated on one named set, e.g. { permissionSet: 'crm_admin' }
      // Declared only to be refused: see BOOK_AUDIENCE_ONE_GATE. Without it this
      // plain arm accepted `{ permissionSet, systemPermission }` and stripped the
      // capability, so the book was gated on the set alone.
      systemPermission: z
        .never({ error: () => BOOK_AUDIENCE_ONE_GATE })
        .optional()
        .describe('Not accepted beside `permissionSet`: an audience names one gate'),
    }),
    strictObject(
      {
        surface: 'this book audience',
        history: 'A `{ permissionSet }` audience that also named `systemPermission` used to parse as the '
          + 'set form with the capability dropped, so the book was gated on the set alone.',
        guidance: { permissionSet: BOOK_AUDIENCE_ONE_GATE },
      },
      { systemPermission: z.string() },
    ).describe("Readers holding this capability through any permission set, e.g. { systemPermission: 'setup.access' }"),
  ]),
);
export type BookAudience = 'org' | 'public' | { permissionSet: string } | { systemPermission: string };

export const BookSchema = lazySchema(() =>
  strictObject({
    surface: 'this book',
    history:
      'Until this shape was closed these were dropped silently — the book still '
      + 'registered, minus whatever the key was meant to configure.',
    aliases: {
      title: 'label', sections: 'groups', chapters: 'groups', toc: 'groups',
      access: 'audience', visibility: 'audience', sort: 'order', position: 'order',
      url: 'slug', path: 'slug',
      // `i18n: 'translations'` retired with the key it pointed at (#4667).
    },
    guidance: {
      translations: BOOK_TRANSLATIONS_RETIRED,
      i18n: BOOK_TRANSLATIONS_RETIRED,
    },
  }, {
    name: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/, 'name must be lowercase snake_case')
      .describe('Book name (namespace prefix recommended, like every metadata name)'),
    label: z.string().optional().describe('Display title — translated by `books.<book>.label` in the translation bundle'),
    description: z.string().optional(),
    // `translations` removed in 17.0.0 (#4667) — see BOOK_TRANSLATIONS_RETIRED.
    slug: z.string().optional().describe('Portal URL segment; defaults to name sans prefix'),
    icon: z.string().optional(),
    order: z.number().optional().describe('Orders books within the portal'),
    audience: BookAudienceSchema.optional().describe("Access audience; defaults to 'org' (inherits package grant)"),
    groups: z.array(BookGroupSchema).describe('The spine: ordered sections. Two levels total.'),

    // ADR-0010 — runtime protection envelope (internal — set by the loader).
    // `book` is a registered metadata type, so the artifact loader stamps
    // `_packageId` / `_provenance` on it like every sibling. Undeclared, they
    // were dropped on every parse — protection metadata lost on round-trip, and
    // a hard 422 waiting for the day this shape is closed.
    ...MetadataProtectionFields,
    // ADR-0146 D2 — the override declaration (authored; travels with the item).
    ...OverrideDeclarationFields,
  }),
);

export type Book = {
  name: string;
  label?: string;
  description?: string;
  slug?: string;
  icon?: string;
  order?: number;
  audience?: BookAudience;
  groups: BookGroup[];
};

/** Typed authoring helper, mirroring the other `define*` helpers. */
export function defineBook(book: Book): Book {
  return book;
}

// ---------------------------------------------------------------------------
// Derived-membership resolver (ADR-0046 §6.2.1) — the heart of the design.
// Pure function: given a book spine and the docs that exist *now*, produce the
// rendered tree. Membership is computed, never read from storage, so a doc a
// package adds appears immediately and no central array can shadow it.
// ---------------------------------------------------------------------------

/** Minimal doc header the resolver needs (a subset of `Doc` + provenance/order). */
export interface ResolverDoc {
  name: string;
  label?: string;
  description?: string;
  order?: number;
  /** Explicit placement: the `key` of the group this doc belongs to. */
  group?: string;
  /** Tags for `include: { tag }` matching — `DocSchema.tags` (declared #4509). */
  tags?: string[];
  /** Owning package id (stamped as `_packageId`); used to scope `include`. */
  packageId?: string;
}

export interface ResolvedEntry {
  /** Doc name, or undefined for an external link / separator. */
  doc?: string;
  href?: string;
  label?: string;
  description?: string;
  badge?: string;
  icon?: string;
  /** True for a `---` separator node. */
  separator?: boolean;
}

export interface ResolvedGroup {
  key: string;
  label: string;
  entries: ResolvedEntry[];
}

export interface ResolvedBook {
  name: string;
  label?: string;
  groups: ResolvedGroup[];
}

/**
 * The rendered-tree shapes above, as Zod — the response contract of
 * `GET /meta/book/:name/tree`, which answers `resolveBookTree()`'s
 * `ResolvedBook` verbatim (#12038, a describe-only transcription: the
 * interfaces above stay the compile-time source `resolveBookTree` is typed
 * by, and the `book-tree response contract` block in `book.test.ts` pins each
 * schema type-identical to its interface so the two spellings cannot drift).
 * Re-exported into `@objectstack/spec/api` (ruling 5A) so the route-ledger
 * resolver can name it.
 */
export const ResolvedEntrySchema = lazySchema(() => z.object({
  doc: z.string().optional().describe('Doc name, or undefined for an external link / separator.'),
  href: z.string().optional().describe('External link target, when the entry is a link.'),
  label: z.string().optional().describe('Display label, when one resolved.'),
  description: z.string().optional().describe('Doc description, when one resolved.'),
  badge: z.string().optional().describe('Badge text (e.g. "beta"), when declared.'),
  icon: z.string().optional().describe('Icon name, when declared.'),
  separator: z.boolean().optional().describe('True for a `---` separator node.'),
}));

/** One resolved group (section) of the tree — see {@link ResolvedEntrySchema}. */
export const ResolvedGroupSchema = lazySchema(() => z.object({
  key: z.string().describe('The group\'s key (from the spine, or `uncategorized`).'),
  label: z.string().describe('The group\'s display label.'),
  entries: z.array(ResolvedEntrySchema).describe('The group\'s resolved entries, in render order.'),
}));

/** The whole resolved tree `GET /meta/book/:name/tree` answers. */
export const ResolvedBookSchema = lazySchema(() => z.object({
  name: z.string().describe('The book\'s machine name.'),
  label: z.string().optional().describe('The book\'s display label, when it declares one.'),
  groups: z.array(ResolvedGroupSchema).describe('The resolved groups, in render order.'),
}));

const UNCATEGORIZED_KEY = 'uncategorized';

/**
 * Compile a `*`-glob over doc names to a RegExp anchored on the whole name.
 * `*` is the only wildcard: every other character, each RegExp metacharacter
 * included, is matched literally, so a pattern matches only what its `*`
 * wildcards spell and no spelling fails to compile.
 */
function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function matchesInclude(doc: ResolverDoc, include: BookInclude, scopePackage?: string): boolean {
  if (scopePackage && doc.packageId && doc.packageId !== scopePackage) return false;
  if (typeof include === 'string') return globToRegExp(include).test(doc.name);
  return Array.isArray(doc.tags) && doc.tags.includes(include.tag);
}

/**
 * Whether a doc is owned as a book is owned (ADR-0046 §6.7): stamped with the
 * book's own package, or, for a book bound to no package, bound to none
 * either. A `'public'` book's rules — a name pattern, a tag, a `...` rest —
 * and a doc's own `group` placement reach only such docs; any other doc
 * enters a public book only where the book pins it by its exact name, and is
 * then listed there, not published: who reads it is its governing books'
 * decision ({@link governsDoc}). This answers what a public book's rules
 * REACH; {@link governsDoc} answers whose audience COUNTS.
 */
function ownedAsBook(doc: ResolverDoc, bookPackage?: string): boolean {
  return (doc.packageId || undefined) === (bookPackage || undefined);
}

function byOrderThenLabel(a: ResolverDoc, b: ResolverDoc): number {
  return (a.order ?? 0) - (b.order ?? 0) || (a.label ?? a.name).localeCompare(b.label ?? b.name);
}

function entryFromDoc(doc: ResolverDoc): ResolvedEntry {
  return { doc: doc.name, label: doc.label, description: doc.description };
}

/**
 * Of the docs that share one name, the one a book scoped to `scope` means
 * (ADR-0046 §6.7: a doc is the envelope a read serves, its owning package and
 * its name). The scope's own doc first; else the doc bound to no package,
 * which is in every scope (the reading `matchesInclude` gives); else the last
 * listed, as a name-keyed lookup resolved it before.
 */
function docInScope(candidates: readonly ResolverDoc[], scope?: string): ResolverDoc | undefined {
  if (candidates.length === 0) return undefined;
  if (scope) {
    const own = candidates.find((d) => d.packageId === scope);
    if (own) return own;
  }
  return candidates.find((d) => !d.packageId) ?? candidates[candidates.length - 1];
}

/** The docs grouped by name, in corpus order within each name. */
function docsByName(docs: readonly ResolverDoc[]): Map<string, ResolverDoc[]> {
  const byName = new Map<string, ResolverDoc[]>();
  for (const d of docs) {
    const list = byName.get(d.name);
    if (list) list.push(d);
    else byName.set(d.name, [d]);
  }
  return byName;
}

/** One doc per name — the one {@link docInScope} picks — in first-seen order. */
function oneDocPerName(matched: readonly ResolverDoc[], scope?: string): ResolverDoc[] {
  return [...docsByName(matched).values()].map((candidates) => docInScope(candidates, scope) as ResolverDoc);
}

/**
 * The doc names some package in `packages` stamps (`packageId`) — the names a
 * book of those packages holds its own doc of (ADR-0048 §3.3, prefer-local).
 */
function namesStampedBy(docs: readonly ResolverDoc[], packages: readonly string[]): Set<string> {
  const names = new Set<string>();
  if (packages.length === 0) return names;
  for (const d of docs) {
    if (d.packageId && packages.includes(d.packageId)) names.add(d.name);
  }
  return names;
}

/** A book's packages: `bookPackage` plus every group's `package`. */
function packagesOfBook(book: Book, bookPackage?: string): string[] {
  return [bookPackage, ...book.groups.map((g) => g.package)].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  );
}

/**
 * Resolve a book spine against the current doc set into a rendered tree.
 *
 * Rules (ADR-0046 §6.2.1):
 *  - A group with explicit `pages` uses that order verbatim; `'---'` is a
 *    separator and `'...'` expands to this group's rest (docs matched by the
 *    group's `include`/explicit-`group` but not named, then by order).
 *  - Otherwise membership is derived: a doc joins the first group (in group
 *    order) whose `include` matches it OR whose `key` equals the doc's explicit
 *    `group`. Within a group, docs sort by `doc.order` then label.
 *  - Any doc OF THE BOOK'S PACKAGES that NO registered book claims falls
 *    into a synthetic *Uncategorized* group appended last — no doc of the
 *    book is ever dropped (ADR-0046 §6.4: "any doc left unplaced rolls up
 *    under a synthetic *Uncategorized* group", the unplaced docs being the
 *    package's). The book's packages are `bookPackage` plus every group's
 *    `package`; a doc of any OTHER package is not this book's to catch — it
 *    stays reachable through its own package's book. When the book declares
 *    no package at all, every unclaimed doc is an orphan, as before.
 *    Explicit placement is NOT scoped by `package`: a doc of another
 *    package whose `group` names one of an `'org'` or gated book's groups
 *    still joins that group (such a placement never makes a doc readable
 *    without sign-in).
 *  - A `'public'` book reaches only the docs it owns, or names (ADR-0046
 *    §6.7): its rules — a name pattern, a tag, a `...` rest — and a doc's
 *    own `group` placement reach only a doc owned as the book is owned (its
 *    own package's; for a book bound to no package, a doc bound to none). Any
 *    other doc enters it only where a group pins the doc's exact name, and
 *    is listed there without being published (its governing books decide
 *    who reads it, {@link audiencesOf}). A doc a rule or placement names but
 *    does not reach is listed in {@link BookPlacement.unreached}, never
 *    dropped without a word.
 *  - A name stands for ONE doc of the book (ADR-0046 §6.7, the doc is the
 *    envelope a read serves): where several docs share a name — a package's
 *    doc and the environment's own, or two packages' — a pinned page, a rule
 *    and a `...` rest each resolve it to the doc of the group's scope, else
 *    the doc bound to no package, else the last listed. So a book's claim
 *    reaches the doc it resolves to, never a namesake.
 *  - A book of a package is a package-addressed surface (ADR-0048 §3.3,
 *    prefer-local; ruling 7511624561): a doc bound to no package — the
 *    environment's own entry — of a name one of the book's packages stamps
 *    joins none of the book's groups by rule, by explicit placement or by a
 *    `...` rest, and is none of its orphans. The book's packages are judged
 *    as ONE set, so the entry never stands in for the book's own doc,
 *    whatever order the groups come in; it appears in a book only where no
 *    package of the book ships a doc of that name. A pinned name keeps the
 *    per-scope order above. A book with no package scope resolves as before.
 *    This rule decides what the tree SHOWS, never which books claim the
 *    environment's package-less doc of the name for its audience: a gated
 *    book keeps that claim ({@link claimPasses}).
 *  - "Claimed" is judged against `books`, every registered book (#27091):
 *    a doc a SIBLING book places is placed, not "left unplaced" (§6.4), so
 *    it is not this book's orphan — two books splitting one package's docs
 *    (by audience, §6.7) no longer list each other's pages under
 *    *Uncategorized*. The judge is the one claim pass over each book
 *    ({@link claimsPerBook}), the very claim set `resolveDocAudiences` and
 *    {@link resolveDocAudienceReader} union audiences over, so the catch-all
 *    only ever SHRINKS: a sibling's docs leave it and appear nowhere new.
 *    That claim set excludes every group keyed `uncategorized`, so the §6.7
 *    audience union cannot move. Without `books` only this book's own groups
 *    judge, as before.
 */
export function resolveBookTree(
  book: Book,
  docs: ResolverDoc[],
  bookPackage?: string,
  books?: readonly AudienceBook[],
): ResolvedBook {
  return resolveBookPlacement(book, docs, bookPackage, books).tree;
}

/**
 * A book resolved over a doc corpus, with the doc each tree entry stands for
 * (ADR-0046 §6.7: a doc is the envelope a read serves, its owning package and
 * its name — an entry carries only the name).
 */
export interface BookPlacement {
  /** The rendered tree — {@link resolveBookTree}'s answer. */
  tree: ResolvedBook;
  /**
   * The doc of the corpus an entry of `tree` stands for; `undefined` for a
   * link, a separator, a page the corpus does not hold, or an object that is
   * not one of `tree`'s entries.
   */
  docOf(entry: ResolvedEntry): ResolverDoc | undefined;
  /**
   * The pages the book CLAIMS: each name {@link resolveBookClaimedDocs}
   * answers, in its order, with the docs of the corpus the tree's entries of
   * that name stand for (none for a page the corpus does not hold). Read off
   * `tree` itself — every entry outside each group keyed `uncategorized` —
   * so the claim and the tree are one set for every book.
   */
  pages: ReadonlyMap<string, readonly ResolverDoc[]>;
  /**
   * For a `'public'` book, the docs one of its rules or a doc's own `group`
   * placement names but that are not owned as the book is owned, so the book
   * does not claim them (ADR-0046 §6.7); empty for every other book. Such a
   * doc keeps the audience the other books that claim it give it, `'org'`
   * when none does. The tree read tells the book's author through it. Listed
   * on first read, so a caller that never asks pays nothing for it.
   */
  readonly unreached: readonly UnreachedBookDoc[];
}

/**
 * A doc a `'public'` book names by a rule or that names the book's group,
 * which the book does not reach because the doc is not owned as the book is
 * owned ({@link BookPlacement.unreached}).
 */
export interface UnreachedBookDoc {
  /** The doc of the corpus. */
  doc: ResolverDoc;
  /** The key of the first group that names it. */
  group: string;
  /** `include`: the group's rule matches it; `group`: its own `group` names the group. */
  by: 'include' | 'group';
}

/**
 * {@link resolveBookTree}'s one pass, with the doc each entry stands for and
 * the pages the book claims ({@link BookPlacement}). The claim is read off
 * the finished tree — the entries outside every group keyed `uncategorized`,
 * the synthetic one and an authored one alike — never recorded beside it, so
 * the docs a book claims are exactly the docs its tree places as claimed, for
 * every book `BookSchema` accepts (two groups sharing a key included).
 */
export function resolveBookPlacement(
  book: Book,
  docs: ResolverDoc[],
  bookPackage?: string,
  books?: readonly AudienceBook[],
): BookPlacement {
  return placeBook(book, docs, bookPackage, books, true);
}

/**
 * {@link resolveBookPlacement}'s pass. `yieldToOwnDocs` is the prefer-local
 * rule (ADR-0048 §3.3); the tree is never resolved with it off.
 */
function placeBook(
  book: Book,
  docs: ResolverDoc[],
  bookPackage: string | undefined,
  books: readonly AudienceBook[] | undefined,
  yieldToOwnDocs: boolean,
): BookPlacement {
  const groupsSorted = [...book.groups]
    .map((g, i) => ({ g, i }))
    .sort((a, b) => (a.g.order ?? 0) - (b.g.order ?? 0) || a.i - b.i)
    .map((x) => x.g);

  const claimed = new Set<string>();
  // Each entry the tree holds, with the doc it stands for.
  const placed = new Map<ResolvedEntry, ResolverDoc>();
  const place = (d: ResolverDoc, entry: ResolvedEntry = entryFromDoc(d)): ResolvedEntry => {
    placed.set(entry, d);
    return entry;
  };
  const byName = docsByName(docs);
  const pinnedDoc = (name: string, scope?: string): ResolverDoc | undefined =>
    docInScope(byName.get(name) ?? [], scope);

  const ownPackages = packagesOfBook(book, bookPackage);
  // A doc bound to no package yields, everywhere in this book, to the book's
  // own doc of its name (ADR-0048 §3.3; ruling 7511624561): the book's
  // packages are judged as one set, never one group's scope at a time.
  const stampedByBook = yieldToOwnDocs ? namesStampedBy(docs, ownPackages) : new Set<string>();
  const yieldsToBookDoc = (d: ResolverDoc): boolean => !d.packageId && stampedByBook.has(d.name);
  // How a doc matches a group by rule or explicit placement, before ownership.
  const matchedBy = (d: ResolverDoc, group: BookGroup, scope: string | undefined): UnreachedBookDoc['by'] | undefined => {
    if (yieldsToBookDoc(d)) return undefined;
    if (group.include != null && matchesInclude(d, group.include, scope)) return 'include';
    if (d.group != null && d.group === group.key) return 'group';
    return undefined;
  };
  // A public book's rules and placements reach only the docs owned as the
  // book is owned (`ownedAsBook`); a pinned name is not asked this.
  const reachesOwnedOnly = isPublicAudience(book.audience);
  const reaches = (d: ResolverDoc): boolean => !reachesOwnedOnly || ownedAsBook(d, bookPackage);
  // A group's members by rule or explicit placement, before one doc per name.
  const memberOf = (d: ResolverDoc, group: BookGroup, scope: string | undefined): boolean =>
    matchedBy(d, group, scope) !== undefined && reaches(d);

  // First pass: rule/explicit membership for groups WITHOUT an explicit `pages`
  // override, so a `...` in an override group can later draw from its own rest.
  const derivedMembers = new Map<string, ResolverDoc[]>();
  for (const group of groupsSorted) {
    if (group.pages) continue;
    const scope = group.package ?? bookPackage;
    const members = oneDocPerName(
      docs.filter((d) => !claimed.has(d.name) && memberOf(d, group, scope)),
      scope,
    );
    members.sort(byOrderThenLabel);
    members.forEach((d) => claimed.add(d.name));
    derivedMembers.set(group.key, members);
  }

  const resolvedGroups: ResolvedGroup[] = [];
  for (const group of groupsSorted) {
    let entries: ResolvedEntry[];
    if (group.pages) {
      const scope = group.package ?? bookPackage;
      entries = [];
      const pinned = new Set(
        group.pages.filter((n): n is string => typeof n === 'string' && n !== '...' && n !== '---'),
      );
      for (const node of group.pages) {
        if (node === '---') {
          entries.push({ separator: true });
        } else if (node === '...') {
          const rest = oneDocPerName(
            docs.filter((d) => !claimed.has(d.name) && !pinned.has(d.name) && memberOf(d, group, scope)),
            scope,
          );
          rest.sort(byOrderThenLabel);
          rest.forEach((d) => {
            claimed.add(d.name);
            entries.push(place(d));
          });
        } else if (typeof node === 'string') {
          const d = pinnedDoc(node, scope);
          claimed.add(node);
          entries.push(d ? place(d) : { doc: node }); // missing doc → renderer shows "not found"
        } else if (node.doc) {
          const d = pinnedDoc(node.doc, scope);
          claimed.add(node.doc);
          const entry: ResolvedEntry = {
            ...(d ? entryFromDoc(d) : { doc: node.doc }),
            label: node.label ?? d?.label,
            badge: node.badge,
            icon: node.icon,
          };
          entries.push(d ? place(d, entry) : entry);
        } else if (node.href) {
          entries.push({ href: node.href, label: node.label, badge: node.badge, icon: node.icon });
        }
      }
    } else {
      entries = (derivedMembers.get(group.key) ?? []).map((d) => place(d));
    }
    resolvedGroups.push({ key: group.key, label: group.label, entries });
  }

  // Orphans: docs of the book's own packages claimed by no group (ADR-0046
  // §6.4). "Of the book's packages" is asked through `matchesInclude` with
  // the catch-all rule `'*'` — the implicit package book's own rule
  // (`deriveImplicitPackageBook`) — so the orphan pass and `include` share
  // ONE reading of a doc's package: its stamped `packageId`, and a doc with
  // none is in every scope. No package declared ⇒ no scope, every
  // unclaimed doc is an orphan. A doc bound to no package whose name one of
  // the book's packages stamps is none of its orphans (`yieldsToBookDoc`),
  // so the name is listed once, as the book's own doc.
  const claimedByAnyBook = books ? claimedByBooks(books, docs) : undefined;
  const orphans = docs
    .filter((d) => !claimed.has(d.name) && !claimedByAnyBook?.has(d.name) && !yieldsToBookDoc(d))
    .filter((d) => ownPackages.length === 0 || ownPackages.some((p) => matchesInclude(d, '*', p)))
    .sort(byOrderThenLabel);
  if (orphans.length) {
    resolvedGroups.push({
      key: UNCATEGORIZED_KEY,
      label: 'Uncategorized',
      entries: orphans.map((d) => place(d)),
    });
  }

  // The claim, read off the tree: every entry outside each group keyed
  // `uncategorized`, authored or synthetic — the set
  // {@link resolveBookClaimedDocs} answers.
  const pages = new Map<string, ResolverDoc[]>();
  for (const group of resolvedGroups) {
    if (group.key === UNCATEGORIZED_KEY) continue;
    for (const entry of group.entries) {
      if (!entry.doc) continue;
      const list = pages.get(entry.doc) ?? [];
      pages.set(entry.doc, list);
      const d = placed.get(entry);
      if (d && !list.includes(d)) list.push(d);
    }
  }

  // The docs a public book's rule or a doc's own placement names but does not
  // reach, each once, under the first group that names it: what the book's
  // author is told instead of a page silently missing. A name the book
  // places anyway (pinned, or its own doc of the name) is not listed. Read
  // lazily, once: only the tree read asks for it, and nothing above changes
  // after the placement is returned.
  let unreached: readonly UnreachedBookDoc[] | undefined;
  const listUnreached = (): readonly UnreachedBookDoc[] => {
    const found: UnreachedBookDoc[] = [];
    if (!reachesOwnedOnly) return found;
    const listed = new Set<ResolverDoc>();
    for (const group of groupsSorted) {
      if (group.pages && !group.pages.includes('...')) continue;
      const scope = group.package ?? bookPackage;
      for (const d of docs) {
        if (listed.has(d) || claimed.has(d.name) || reaches(d)) continue;
        const by = matchedBy(d, group, scope);
        if (!by) continue;
        listed.add(d);
        found.push({ doc: d, group: group.key, by });
      }
    }
    return found;
  };

  return {
    tree: { name: book.name, label: book.label, groups: resolvedGroups },
    docOf: (entry) => placed.get(entry),
    pages,
    get unreached() {
      return (unreached ??= listUnreached());
    },
  };
}

/**
 * Synthesize the implicit per-package book (ADR-0046 §6.4): no authored book ⇒
 * one book keyed by the package id, a single group including every doc. The
 * model has no "flat vs book" fork — "flat" is just this synthetic book.
 */
export function deriveImplicitPackageBook(packageId: string, label?: string): Book {
  return {
    name: packageId,
    label: label ?? packageId,
    audience: 'org',
    groups: [{ key: 'all', label: label ?? 'Documentation', include: '*', package: packageId }],
  };
}

/** Whether a book is anonymously readable (ADR-0046 §6.7). */
export function isPublicAudience(audience?: BookAudience): boolean {
  return audience === 'public';
}

// ---------------------------------------------------------------------------
// Audience evaluation (ADR-0046 §6.7, vocabulary per ADR-0090) — pure helpers
// shared by the REST read layer so `/meta/book` and `/meta/doc` gate on ONE
// canonical semantics and can never drift from each other.
// ---------------------------------------------------------------------------

/** What the read layer knows about the caller when evaluating an audience. */
export interface AudienceCaller {
  /** True when the request carries an authenticated principal. */
  authenticated: boolean;
  /**
   * Names of the permission sets the caller effectively holds (positions
   * expanded, baseline included — the security plugin's resolution).
   * Absent/undefined means "unknown" and permission-set-gated audiences
   * DENY (fail closed, ADR-0049) — pass an empty array only when resolution
   * genuinely returned nothing.
   */
  permissionSets?: readonly string[];
  /**
   * The capabilities the caller effectively holds — the `systemPermissions`
   * list the `/meta` read gate's `requiredPermissions` arms read, so a
   * `{ systemPermission }` book opens, in a session, exactly for whoever can
   * open an app gated on that token. A transport acting for someone else (the
   * MCP door on a delegated OAuth grant) fills it with THAT person's
   * capabilities, not the token's. Absent/undefined means "unknown" and
   * `{ systemPermission }` audiences DENY (fail closed, ADR-0049).
   */
  systemPermissions?: readonly string[];
}

/**
 * Whether a caller may read content published under `audience`:
 * `'public'` → always; `'org'` (or unset — §3.6 default) → any authenticated
 * principal; `{ permissionSet }` → an authenticated principal that holds the
 * named set; `{ systemPermission }` → an authenticated principal that holds
 * the named capability. Unknown/unresolvable holdings deny (fail closed).
 */
export function audienceAllows(audience: BookAudience | undefined, caller: AudienceCaller): boolean {
  if (isPublicAudience(audience)) return true;
  if (!caller.authenticated) return false;
  if (audience === undefined || audience === 'org') return true;
  if (typeof audience === 'object' && typeof (audience as { permissionSet?: unknown }).permissionSet === 'string') {
    const set = (audience as { permissionSet: string }).permissionSet;
    return Array.isArray(caller.permissionSets) && caller.permissionSets.includes(set);
  }
  if (typeof audience === 'object' && typeof (audience as { systemPermission?: unknown }).systemPermission === 'string') {
    const capability = (audience as { systemPermission: string }).systemPermission;
    return Array.isArray(caller.systemPermissions) && caller.systemPermissions.includes(capability);
  }
  return false; // unknown future shape → fail closed
}

/**
 * Doc names a book CLAIMS — members placed by a group rule (`include`),
 * an explicit `doc.group`, or a pinned `pages` override: the names of its
 * tree's entries outside every group keyed `uncategorized`
 * ({@link BookPlacement.pages}). Deliberately EXCLUDES the synthetic
 * *Uncategorized* orphan group, and an authored group of that key: orphans are a
 * rendering convenience ("nothing is ever dropped" in the tree view), not
 * an authored membership claim, and letting them ride along would leak
 * every unclaimed doc of a package through any `public` book it ships.
 */
export function resolveBookClaimedDocs(book: Book, docs: ResolverDoc[], bookPackage?: string): Set<string> {
  // The names of the tree's entries outside every group keyed `uncategorized`
  // ({@link BookPlacement.pages}).
  return new Set(resolveBookPlacement(book, docs, bookPackage).pages.keys());
}

/** A book plus the provenance the audience resolver needs. */
export interface AudienceBook extends Book {
  /** Owning package id (stamped `_packageId` by the metadata layer). */
  packageId?: string;
}

/**
 * THE cross-book claim pass: each book with the docs it claims — the docs of
 * `docs` its tree's claimed entries stand for, over its own `packageId`
 * ({@link BookPlacement.pages}). `resolveDocAudiences` and
 * {@link resolveDocAudienceReader} union audiences over it (through
 * {@link claimPasses}, which adds a gated book's claim over the environment's
 * package-less doc of a name its packages also ship) and
 * `resolveBookTree`'s orphan pass reads its union ({@link claimedByBooks}),
 * so none of them judges "claimed" apart; its names are the names
 * {@link resolveBookClaimedDocs} answers for the docs `docs` holds, the same
 * pages read the same way.
 */
function* claimsPerBook(
  books: readonly AudienceBook[],
  docs: ResolverDoc[],
): Generator<[AudienceBook, Set<ResolverDoc>]> {
  for (const book of books) {
    yield [book, new Set([...resolveBookPlacement(book, docs, book.packageId).pages.values()].flat())];
  }
}

/** Whether a book's audience is a gate: neither `'org'` (or unset) nor `'public'`. */
function isGatedAudience(audience?: BookAudience): boolean {
  return audience !== undefined && audience !== 'org' && !isPublicAudience(audience);
}

/**
 * The claim passes the audience of a doc is read from (ADR-0046 §6.7), each
 * book with the docs it claims, in book order.
 *
 *  - `trees`: {@link claimsPerBook}, the docs each book's tree claims.
 *  - `restored`: `trees`, plus, for a gated book, each doc bound to no package
 *    that the book claims with the prefer-local rule (ADR-0048 §3.3) off. That
 *    rule decides which doc of a name a package's book SHOWS; it never takes a
 *    gated book's claim off the environment's own doc of the same name.
 *  - `kept`: `restored`, plus, for a gated book, the environment's own doc of
 *    each name one of the book's packages ships, wherever the book, placed
 *    over the docs without its packages' docs of that name, claims it
 *    ({@link namesakeClaims}): a group scoped to the package, by rule or by
 *    pin, and a package book's own scope reach that doc too.
 *
 * A verdict reads `restored` and `kept` and admits a caller only where both
 * do ({@link resolveDocAudienceReader}): a claim `kept` adds only narrows. A
 * claim `restored` adds is counted like any other claim, so a doc several
 * gated books claim reads as the union of their gates.
 */
function claimPasses(
  books: readonly AudienceBook[],
  docs: ResolverDoc[],
): { trees: ClaimPass; restored: ClaimPass; kept: ClaimPass } {
  const trees: ClaimPass = [...claimsPerBook(books, docs)];
  const restored: ClaimPass = trees.map(([book, claimed]) => {
    if (!isGatedAudience(book.audience)) return [book, claimed];
    const unbound = placedDocs(placeBook(book, docs, book.packageId, undefined, false)).filter((d) => !d.packageId);
    return [book, new Set([...claimed, ...unbound])];
  });
  const kept: ClaimPass = restored.map(([book, claimed]) =>
    isGatedAudience(book.audience) ? [book, new Set([...claimed, ...namesakeClaims(book, docs)])] : [book, claimed]);
  return { trees, restored, kept };
}

/** The docs a placement claims. */
function placedDocs(placement: BookPlacement): ResolverDoc[] {
  return [...placement.pages.values()].flat();
}

/** Each book with the docs it claims, in book order. */
type ClaimPass = Array<[AudienceBook, Set<ResolverDoc>]>;

/**
 * The environment's package-less docs a book claims where none of its
 * packages ships their name: the docs of the names both the environment and
 * one of the book's packages hold, placed with the book's packages' docs of
 * those names left out of the corpus.
 */
function namesakeClaims(book: AudienceBook, docs: ResolverDoc[]): ResolverDoc[] {
  const packages = packagesOfBook(book, book.packageId);
  const shipped = namesStampedBy(docs, packages);
  const namesakes = new Set(docs.filter((d) => !d.packageId && shipped.has(d.name)).map((d) => d.name));
  if (namesakes.size === 0) return [];
  const without = docs.filter((d) => !(d.packageId && packages.includes(d.packageId) && namesakes.has(d.name)));
  const pages = resolveBookPlacement(book, without, book.packageId).pages.values();
  return [...pages].flat().filter((d) => !d.packageId && namesakes.has(d.name));
}

/** Every doc NAME some book in `books` claims: the union of {@link claimsPerBook}. */
function claimedByBooks(books: readonly AudienceBook[], docs: ResolverDoc[]): Set<string> {
  const all = new Set<string>();
  for (const [, claimed] of claimsPerBook(books, docs)) for (const doc of claimed) all.add(doc.name);
  return all;
}

/**
 * Effective audience of every doc NAME = the union over the books that claim
 * a doc of that name (ADR-0046 §6.7), each doc judged by its governing books —
 * its package's and the environment's — wherever one claims it, any other
 * book never opening it wider ({@link audiencesOf}). A name claimed by no authored book
 * falls back to `'org'` — the §3.6 package-grant default (equivalently: the
 * implicit per-package book, §6.4, whose audience is `'org'`). Exposure is
 * therefore always an authored decision: nothing becomes `public` or
 * permission-set-gated except through a book that explicitly claims it.
 *
 * Keyed by name, so where several docs share a name it is the union over all
 * of them. Read like {@link DocAudienceReader.name}: over the `restored` and
 * the `kept` claim passes ({@link claimPasses}), admitting a caller only
 * where both do. Where one pass's list admits no caller the other's refuses,
 * that list is the answer; otherwise each pair of audiences, one from each
 * pass, enters as the narrower of the two, and a pair of two different gates,
 * which no single audience expresses, is left out (it can only narrow the
 * answer); where every pair is such a pair, no list expresses the answer and
 * the call throws rather than widen it. So `docAudienceAllows` over a name's
 * list never admits a caller `resolveDocAudienceReader(...).name()` refuses.
 * A door that serves or lists one doc — a read, a tree entry, a book's page —
 * judges that doc by its identity ({@link resolveDocAudienceReader}).
 */
export function resolveDocAudiences(
  books: readonly AudienceBook[],
  docs: ResolverDoc[],
): Map<string, BookAudience[]> {
  const { restored, kept } = claimPasses(books, docs);
  const [first, second] = [audiencesOf(restored, docs).byName, audiencesOf(kept, docs).byName];
  const key = (a: BookAudience): string => JSON.stringify(a);
  // Whether `list` admits every caller `a` admits.
  const within = (a: BookAudience, list: BookAudience[]): boolean =>
    list.some((b) => isPublicAudience(b) || key(b) === key(a) || (b === 'org' && !isPublicAudience(a)));
  const byName = new Map<string, BookAudience[]>();
  for (const [name, one] of first) {
    const other = second.get(name) ?? ['org'];
    if (one.every((a) => within(a, other))) { byName.set(name, one); continue; }
    if (other.every((b) => within(b, one))) { byName.set(name, other); continue; }
    const pairs = new Map<string, BookAudience>();
    for (const a of one) for (const b of other) {
      const narrower = within(a, [b]) ? a : within(b, [a]) ? b : undefined;
      if (narrower !== undefined) pairs.set(key(narrower), narrower);
    }
    // Every pair two different gates: no list expresses the answer, and an
    // empty one reads as `'org'`, so refuse to answer rather than widen.
    if (pairs.size === 0) {
      throw new Error(
        `resolveDocAudiences: doc '${name}' is claimed only by differently gated books whose combined verdict `
        + 'no single audience list expresses; read it with resolveDocAudienceReader',
      );
    }
    byName.set(name, [...pairs.values()]);
  }
  return byName;
}

/**
 * Whether `book` is one of `doc`'s GOVERNING books (ADR-0046 §6.7): a book of
 * the doc's own package, or one of the environment's own books (bound to no
 * package), which govern every doc of the environment. A governing book's
 * audience decides who reads the doc; any other book that lists the doc is a
 * pointer ({@link audiencesOf}). Distinct from {@link ownedAsBook}, which
 * answers what a public book's rules REACH.
 */
function governsDoc(book: AudienceBook, doc: ResolverDoc): boolean {
  const bookPackage = book.packageId || undefined;
  return bookPackage === undefined || (doc.packageId || undefined) === bookPackage;
}

/**
 * One claim pass ({@link claimPasses}) read two ways: each doc's effective
 * audience by the doc itself, and by its name (the union over the docs of
 * the name). Both §6.7 unions; unclaimed → `'org'`.
 *
 * A doc's audience is judged by its GOVERNING books ({@link governsDoc})
 * wherever one of them claims it. A book that does not govern the doc is a
 * pointer: it may still PLACE the doc in its tree (an ADR-0048 cross-package
 * group, an explicit `doc.group`, or a pinned page — an exact-name pin in a
 * `'public'` book included), but it never opens the doc wider than its
 * governing books do: where a governing book claims the doc, the pointer is
 * not counted, and where none does, the pointer may gate the doc but never
 * makes it `public` — its claim reads as `'org'`, the default the doc already
 * has. So a public book's pin of a doc it does not govern lists the doc there
 * and never publishes it, whichever doc of the name the pin resolves to
 * ({@link docInScope}'s namesake order included): anonymous readers are
 * refused it, and members read it as its governing books say.
 */
function audiencesOf(
  claims: ClaimPass,
  docs: ResolverDoc[],
): { byName: Map<string, BookAudience[]>; byDoc: Map<ResolverDoc, BookAudience[]> } {
  // Every claim of every book on every doc, in book order, split by owner.
  const own = new Map<ResolverDoc, number[]>(docs.map((d) => [d, []]));
  const foreign = new Map<ResolverDoc, number[]>(docs.map((d) => [d, []]));
  claims.forEach(([book, claimed], i) => {
    for (const doc of claimed) (governsDoc(book, doc) ? own : foreign).get(doc)?.push(i);
  });
  const audienceOf = (i: number, owned: boolean): BookAudience => {
    const audience: BookAudience = claims[i]![0].audience ?? 'org';
    return !owned && isPublicAudience(audience) ? 'org' : audience;
  };
  // The books whose claim counts for each doc, with the audience it reads as.
  const counted = new Map<ResolverDoc, Map<number, BookAudience>>();
  for (const doc of docs) {
    const owned = (own.get(doc) ?? []).length > 0;
    const indices = owned ? own.get(doc)! : foreign.get(doc) ?? [];
    counted.set(doc, new Map(indices.map((i) => [i, audienceOf(i, owned)])));
  }
  const byName = new Map<string, BookAudience[]>(docs.map((d) => [d.name, []]));
  const byDoc = new Map<ResolverDoc, BookAudience[]>(docs.map((d) => [d, []]));
  claims.forEach(([, claimed], i) => {
    // One book can read two docs of one name differently (its own doc as its
    // audience, another package's as `'org'`): every distinct reading enters
    // the name's list, so the name stays the union over its docs, whatever
    // order the book places them in.
    const names = new Map<string, Set<BookAudience>>();
    for (const doc of claimed) {
      const audience = counted.get(doc)?.get(i);
      if (audience === undefined) continue;
      byDoc.get(doc)?.push(audience);
      const readings = names.get(doc.name) ?? new Set<BookAudience>();
      names.set(doc.name, readings.add(audience));
    }
    for (const [name, readings] of names) byName.get(name)?.push(...readings);
  });
  for (const map of [byName, byDoc] as Map<unknown, BookAudience[]>[]) {
    for (const [key, list] of map) if (list.length === 0) map.set(key, ['org']);
  }
  return { byName, byDoc };
}

/** A doc's identity: its owning package (absent: bound to none) and its name. */
export interface DocIdentity {
  name: string;
  packageId?: string | null;
}

/**
 * THE per-doc audience verdicts of one caller over one doc corpus
 * (ADR-0046 §6.7). Every verdict is the union over the books that claim the
 * doc, judged by its governing books wherever one claims it ({@link audiencesOf}),
 * unclaimed → `'org'`, and none ever admits a caller the name's verdict
 * ({@link DocAudienceReader.name}) refuses. Each is read over the `restored` and
 * the `kept` claim passes ({@link claimPasses}) and admits a caller only where
 * both do. A gated book's claim over the environment's own doc of a name its
 * packages ship is counted as a claim: where the doc's other claims are gates
 * too, the verdict is the union of the gates, as it was in 19.0.0. Wherever a
 * verdict is wider than the one the books' trees alone give, it is the 19.0.0
 * verdict; a doc the corpus does not hold is never read wider than the trees
 * alone give, so no verdict is wider than both.
 */
export interface DocAudienceReader {
  /**
   * A name, by the union over the docs of that name, read over both claim
   * passes ({@link claimPasses}) and admitting a caller only where both do —
   * the cap on every other verdict. {@link resolveDocAudiences} lists it as
   * audiences, never wider. A name the corpus does not hold reads
   * `'org'`: what a page a book pins but the corpus lacks is asked. A doc
   * the book placed is asked by {@link DocAudienceReader.doc}.
   */
  name(name: string): boolean;
  /**
   * A doc a read serves, by its identity — its owning package and its name, the
   * envelope it is served under. A package book's claim reaches its own
   * package's doc, never a namesake: the environment's own doc of the name
   * keeps `'org'` unless a book claims IT, and no verdict admits a caller the
   * name's verdict refuses. A tree entry and a book's page are asked here, by
   * the doc the book resolved them to ({@link BookPlacement.docOf}). A doc absent from the corpus: a
   * name the corpus does not hold reads `'org'`; otherwise the doc is judged
   * as a doc of that package and name carrying no placement keys, listed
   * after the corpus — never wider than the name's verdict, and admitted only
   * where the books' trees alone admit both the name and that doc as well.
   */
  doc(doc: DocIdentity): boolean;
  /**
   * A name with no package — what a bare address serves: the environment's own
   * doc of the name where the corpus holds one, else the doc of the name the
   * corpus holds, else every one of them (fail closed); a name the corpus
   * does not hold reads `'org'`.
   */
  address(name: string): boolean;
}

/**
 * Build THE {@link DocAudienceReader} for `caller` over `books` and the doc
 * corpus `docs`. Every audience-gated docs answer asks it, so a doc's audience
 * is judged one way on every door.
 */
export function resolveDocAudienceReader(
  books: readonly AudienceBook[],
  docs: ResolverDoc[],
  caller: AudienceCaller,
): DocAudienceReader {
  // A caller is admitted only where the restored claims and the kept claims
  // both admit it ({@link claimPasses}).
  const read = (corpus: ResolverDoc[]) => {
    const { trees, restored, kept } = claimPasses(books, corpus);
    return { trees, both: [audiencesOf(restored, corpus), audiencesOf(kept, corpus)] };
  };
  type Read = ReturnType<typeof read>;
  const allows = <K>(audiences: Map<K, BookAudience[]>, key: K): boolean => docAudienceAllows(audiences.get(key), caller);
  const real = read(docs);
  const byName = docsByName(docs);
  const absent = new Map<string, boolean>();
  const name = (n: string): boolean => real.both.every((a) => allows(a.byName, n));
  // An identity the corpus does not hold, judged in `corpus` (the corpus plus
  // it as `added`): admitted only where both passes admit it AND the books'
  // trees alone admit the name, over `docs`, and the identity, over `corpus`.
  // No claim `restored` or `kept` adds ever lifts that cap.
  const absentVerdict = (target: string, corpus: ResolverDoc[], added: ResolverDoc, withAdded: Read): boolean =>
    withAdded.both.every((a) => allows(a.byDoc, added))
    && allows(audiencesOf(real.trees, docs).byName, target)
    && allows(audiencesOf(withAdded.trees, corpus).byDoc, added);
  const doc = (target: DocIdentity): boolean => {
    const packageId = target.packageId || undefined;
    if (!name(target.name)) return false;
    const found = (byName.get(target.name) ?? []).find((d) => (d.packageId || undefined) === packageId);
    if (found) return real.both.every((a) => allows(a.byDoc, found));
    const key = JSON.stringify([packageId ?? null, target.name]);
    let verdict = absent.get(key);
    if (verdict === undefined) {
      const added: ResolverDoc = { name: target.name, ...(packageId ? { packageId } : {}) };
      const corpus = [...docs, added];
      verdict = absentVerdict(target.name, corpus, added, read(corpus));
      absent.set(key, verdict);
    }
    return verdict;
  };
  const address = (n: string): boolean => {
    const candidates = byName.get(n) ?? [];
    if (candidates.length === 0) return name(n);
    const own = candidates.find((d) => !d.packageId);
    return own ? doc(own) : candidates.every((d) => doc(d));
  };
  return { name, doc, address };
}

/** Whether a caller may read a doc given its effective audiences (§6.7 union). */
export function docAudienceAllows(audiences: readonly BookAudience[] | undefined, caller: AudienceCaller): boolean {
  // A doc with no computed entry (not in the corpus handed to the resolver)
  // gets the same 'org' default as an unclaimed doc.
  if (!audiences || audiences.length === 0) return audienceAllows('org', caller);
  return audiences.some((a) => audienceAllows(a, caller));
}
