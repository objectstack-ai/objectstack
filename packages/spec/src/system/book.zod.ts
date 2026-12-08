// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { retiredKey } from '../shared/retired-key';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';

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

/** Rule that derives a group's membership without storing it. */
export const BookIncludeSchema = lazySchema(() =>
  z.union([
    z.string().describe('Glob over doc names, e.g. "crm_guide_*"'),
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
      .describe('Stable group key (used by overrides, deep links, explicit `doc.group`)'),
    label: z.string().describe('Section title — first-class, i18n-homed: translated by `books.<book>.groups.<key>.label` in the translation bundle'),
    // TOMBSTONE, not a deletion: `BookGroupSchema` is a plain `z.object` with
    // no `.strict()`, so a bare delete would have zod silently STRIP the key —
    // replacing one silent no-op with another. `retiredKey` types it `never`
    // (a tsc error at the authoring site) and raises the prescription on parse.
    // Its liveness row therefore STAYS: the key is still in the walked shape.
    translations: retiredKey(BOOK_TRANSLATIONS_RETIRED),
    order: z.number().optional().describe('Order of THIS group within the book'),
    include: BookIncludeSchema.optional().describe('Rule that derives membership (glob or tag)'),
    package: z
      .string()
      .optional()
      .describe('Scope the rule to a package id (default: the book package; cross-package via ADR-0048)'),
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
      .describe('OPTIONAL explicit override — hand-pin a curated order; wins over `include`'),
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
      permissionSet: z.string(), // gated on one named set, e.g. { permissionSet: 'crm_admin' }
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

/** Compile a `*`-glob over doc names to a RegExp anchored on the whole name. */
function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

/** Doc name → the packages that stamp a doc of that name (`packageId`). */
type NameHolders = ReadonlyMap<string, ReadonlySet<string>>;

function holdersByName(docs: readonly ResolverDoc[]): NameHolders {
  const holders = new Map<string, Set<string>>();
  for (const d of docs) {
    if (!d.packageId) continue;
    const set = holders.get(d.name) ?? new Set<string>();
    set.add(d.packageId);
    holders.set(d.name, set);
  }
  return holders;
}

/**
 * Whether a package-less doc (the environment's own entry) yields, inside
 * `scopePackage`, to that package's own doc of the same name. Under ADR-0048
 * §3.3 (prefer-local) a package-scoped book is a package-addressed surface:
 * it shows its own package's doc of a name, and the environment's entry of
 * that name only where the package ships none (ruling 7511624561, ADR-0046
 * §6.2.1). The bare by-name read, where the environment's entry answers
 * first, is a different door and keeps its own rule.
 */
function yieldsToOwnDoc(doc: ResolverDoc, scopePackage: string | undefined, holders: NameHolders): boolean {
  return !!scopePackage && !doc.packageId && !!holders.get(doc.name)?.has(scopePackage);
}

function matchesInclude(
  doc: ResolverDoc,
  include: BookInclude,
  scopePackage: string | undefined,
  holders: NameHolders,
): boolean {
  if (scopePackage && doc.packageId && doc.packageId !== scopePackage) return false;
  if (yieldsToOwnDoc(doc, scopePackage, holders)) return false;
  if (typeof include === 'string') return globToRegExp(include).test(doc.name);
  return Array.isArray(doc.tags) && doc.tags.includes(include.tag);
}

function byOrderThenLabel(a: ResolverDoc, b: ResolverDoc): number {
  return (a.order ?? 0) - (b.order ?? 0) || (a.label ?? a.name).localeCompare(b.label ?? b.name);
}

function entryFromDoc(doc: ResolverDoc): ResolvedEntry {
  return { doc: doc.name, label: doc.label, description: doc.description };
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
 *    Explicit placement is NOT scoped: a doc of another package whose
 *    `group` names one of this book's groups still joins that group.
 *  - Inside a package scope a name means that package's doc (ADR-0048 §3.3,
 *    prefer-local; ruling 7511624561): a package-less doc — the
 *    environment's own entry — of a name the scope's package also stamps
 *    joins no group of that scope, is no orphan of a book whose packages
 *    stamp it, and a pinned name (string or `{ doc }`) resolves to the
 *    scope's own doc, then the package-less one, then any holder. A book
 *    with no package scope resolves exactly as before.
 *  - "Claimed" is judged against `books`, every registered book (#27091):
 *    a doc a SIBLING book places is placed, not "left unplaced" (§6.4), so
 *    it is not this book's orphan — two books splitting one package's docs
 *    (by audience, §6.7) no longer list each other's pages under
 *    *Uncategorized*. The judge is `resolveBookClaimedDocs` over each book,
 *    the very claim set `resolveDocAudiences` unions audiences over, so the
 *    catch-all only ever SHRINKS: a sibling's docs leave it and appear
 *    nowhere new. That claim set excludes the *Uncategorized* group, so the
 *    §6.7 audience union cannot move. Without `books` only this book's own
 *    groups judge, as before.
 */
export function resolveBookTree(
  book: Book,
  docs: ResolverDoc[],
  bookPackage?: string,
  books?: readonly AudienceBook[],
): ResolvedBook {
  const groupsSorted = [...book.groups]
    .map((g, i) => ({ g, i }))
    .sort((a, b) => (a.g.order ?? 0) - (b.g.order ?? 0) || a.i - b.i)
    .map((x) => x.g);

  const claimed = new Set<string>();
  const byName = new Map(docs.map((d) => [d.name, d] as const));
  const holders = holdersByName(docs);
  // A pinned name inside a package scope (ADR-0048 §3.3, prefer-local): the
  // scope's own doc of the name, then the environment's package-less entry,
  // then any holder (last listed, as an unscoped pin), so a cross-package pin
  // still resolves. No scope ⇒ the unscoped lookup, unchanged.
  const pinnedDoc = (name: string, scope: string | undefined): ResolverDoc | undefined => {
    if (scope) {
      const own = docs.find((d) => d.name === name && d.packageId === scope);
      if (own) return own;
      const bare = docs.find((d) => d.name === name && !d.packageId);
      if (bare) return bare;
    }
    return byName.get(name);
  };
  // Explicit `doc.group` placement is not scoped, but a package-less doc that
  // yields to the scope's own doc of its name joins no group of that scope.
  const placedIn = (d: ResolverDoc, group: BookGroup, scope: string | undefined): boolean =>
    d.group != null && d.group === group.key && !yieldsToOwnDoc(d, scope, holders);

  // First pass: rule/explicit membership for groups WITHOUT an explicit `pages`
  // override, so a `...` in an override group can later draw from its own rest.
  const derivedMembers = new Map<string, ResolverDoc[]>();
  for (const group of groupsSorted) {
    if (group.pages) continue;
    const scope = group.package ?? bookPackage;
    const members = docs.filter((d) => {
      if (claimed.has(d.name)) return false;
      return (
        (group.include != null && matchesInclude(d, group.include, scope, holders)) ||
        placedIn(d, group, scope)
      );
    });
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
          const rest = docs.filter(
            (d) =>
              !claimed.has(d.name) &&
              !pinned.has(d.name) &&
              ((group.include != null && matchesInclude(d, group.include, scope, holders)) ||
                placedIn(d, group, scope)),
          );
          rest.sort(byOrderThenLabel);
          rest.forEach((d) => {
            claimed.add(d.name);
            entries.push(entryFromDoc(d));
          });
        } else if (typeof node === 'string') {
          const d = pinnedDoc(node, scope);
          claimed.add(node);
          entries.push(d ? entryFromDoc(d) : { doc: node }); // missing doc → renderer shows "not found"
        } else if (node.doc) {
          const d = pinnedDoc(node.doc, scope);
          claimed.add(node.doc);
          entries.push({
            ...(d ? entryFromDoc(d) : { doc: node.doc }),
            label: node.label ?? d?.label,
            badge: node.badge,
            icon: node.icon,
          });
        } else if (node.href) {
          entries.push({ href: node.href, label: node.label, badge: node.badge, icon: node.icon });
        }
      }
    } else {
      entries = (derivedMembers.get(group.key) ?? []).map(entryFromDoc);
    }
    resolvedGroups.push({ key: group.key, label: group.label, entries });
  }

  // Orphans: docs of the book's own packages claimed by no group (ADR-0046
  // §6.4). "Of the book's packages" is asked through `matchesInclude` with
  // the catch-all rule `'*'` — the implicit package book's own rule
  // (`deriveImplicitPackageBook`) — so the orphan pass and `include` share
  // ONE reading of a doc's package: its stamped `packageId`, and a doc with
  // none is in every scope. No package declared ⇒ no scope, every
  // unclaimed doc is an orphan. A package-less doc whose name one of the
  // book's packages stamps is not an orphan of this book (ruling 7511624561):
  // the orphan pass asks about the book's packages as one set, so the name is
  // listed once, as that package's doc.
  const ownPackages = [bookPackage, ...book.groups.map((g) => g.package)].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  );
  const claimedByAnyBook = books ? claimedByBooks(books, docs) : undefined;
  const orphans = docs
    .filter((d) => !claimed.has(d.name) && !claimedByAnyBook?.has(d.name))
    .filter(
      (d) =>
        ownPackages.length === 0 ||
        (ownPackages.some((p) => matchesInclude(d, '*', p, holders)) &&
          !ownPackages.some((p) => yieldsToOwnDoc(d, p, holders))),
    )
    .sort(byOrderThenLabel);
  if (orphans.length) {
    resolvedGroups.push({
      key: UNCATEGORIZED_KEY,
      label: 'Uncategorized',
      entries: orphans.map(entryFromDoc),
    });
  }

  return { name: book.name, label: book.label, groups: resolvedGroups };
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
 * an explicit `doc.group`, or a pinned `pages` override. Deliberately
 * EXCLUDES the synthetic *Uncategorized* orphan group: orphans are a
 * rendering convenience ("nothing is ever dropped" in the tree view), not
 * an authored membership claim, and letting them ride along would leak
 * every unclaimed doc of a package through any `public` book it ships.
 */
export function resolveBookClaimedDocs(book: Book, docs: ResolverDoc[], bookPackage?: string): Set<string> {
  const claimed = new Set<string>();
  for (const group of resolveBookTree(book, docs, bookPackage).groups) {
    if (group.key === UNCATEGORIZED_KEY) continue;
    for (const entry of group.entries) {
      if (entry.doc) claimed.add(entry.doc);
    }
  }
  return claimed;
}

/** A book plus the provenance the audience resolver needs. */
export interface AudienceBook extends Book {
  /** Owning package id (stamped `_packageId` by the metadata layer). */
  packageId?: string;
}

/**
 * THE cross-book claim pass: each book with the docs it claims
 * (`resolveBookClaimedDocs` over its own `packageId`). `resolveDocAudiences`
 * unions audiences over it and `resolveBookTree`'s orphan pass reads its
 * union ({@link claimedByBooks}), so the two never judge "claimed" apart.
 */
function* claimsPerBook(
  books: readonly AudienceBook[],
  docs: ResolverDoc[],
): Generator<[AudienceBook, Set<string>]> {
  for (const book of books) yield [book, resolveBookClaimedDocs(book, docs, book.packageId)];
}

/** Every doc some book in `books` claims: the union of {@link claimsPerBook}. */
function claimedByBooks(books: readonly AudienceBook[], docs: ResolverDoc[]): Set<string> {
  const all = new Set<string>();
  for (const [, claimed] of claimsPerBook(books, docs)) for (const name of claimed) all.add(name);
  return all;
}

/**
 * Effective audience of every doc = the union over the books that claim it
 * (ADR-0046 §6.7). A doc claimed by no authored book falls back to `'org'` —
 * the §3.6 package-grant default (equivalently: the implicit per-package
 * book, §6.4, whose audience is `'org'`). Exposure is therefore always an
 * authored decision: nothing becomes `public` or permission-set-gated except
 * through a book that explicitly claims it.
 */
export function resolveDocAudiences(
  books: readonly AudienceBook[],
  docs: ResolverDoc[],
): Map<string, BookAudience[]> {
  const audiences = new Map<string, BookAudience[]>();
  for (const doc of docs) audiences.set(doc.name, []);
  for (const [book, claimed] of claimsPerBook(books, docs)) {
    const audience: BookAudience = book.audience ?? 'org';
    for (const name of claimed) {
      audiences.get(name)?.push(audience);
    }
  }
  for (const [name, list] of audiences) {
    if (list.length === 0) audiences.set(name, ['org']);
  }
  return audiences;
}

/** Whether a caller may read a doc given its effective audiences (§6.7 union). */
export function docAudienceAllows(audiences: readonly BookAudience[] | undefined, caller: AudienceCaller): boolean {
  // A doc with no computed entry (not in the corpus handed to the resolver)
  // gets the same 'org' default as an unclaimed doc.
  if (!audiences || audiences.length === 0) return audienceAllows('org', caller);
  return audiences.some((a) => audienceAllows(a, caller));
}
