/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Book-driven documentation navigation (ADR-0046 §6).
 *
 * A `book` is the *spine* of a table of contents: an ordered set of groups
 * (sections) plus identity and access. It deliberately does NOT store its
 * members — membership is **derived** at render time from a rule on each
 * group (`include` glob/tag) plus an optional per-doc `order`/`group`.
 *
 * The portal resolves that spine against the docs that exist *now*. This is
 * a faithful local port of the framework's `resolveBookTree` (book.zod.ts)
 * so the portal works the moment the backend serves `book` + `doc` through
 * the ordinary metadata API — without depending on a particular published
 * `@objectstack/spec` version or the `/meta/book/:name/tree` endpoint.
 *
 * The portal renders this resolver's answer over every doc it read: nothing
 * narrows the doc set before it (objectui#11340), so book membership has one
 * authority — the resolver — as ADR-0046 §6.4 asks.
 */

// ── Authored spine (a subset of the framework `Book` shape) ────────────────

export type BookInclude = string | { tag: string };

export type BookNode =
  | string // a doc name, or the literals '---' (separator) / '...' (rest)
  | { doc?: string; href?: string; label?: string; badge?: string; icon?: string };

export interface BookGroup {
  key: string;
  label: string;
  order?: number;
  include?: BookInclude;
  /** Scope the rule to a package id (default: the book's package). */
  package?: string;
  /** Explicit override — a hand-pinned curated order; wins over `include`. */
  pages?: BookNode[];
}

export type BookAudience = 'org' | 'public' | { profile: string };

export interface Book {
  name: string;
  label?: string;
  description?: string;
  slug?: string;
  icon?: string;
  order?: number;
  audience?: BookAudience;
  groups?: BookGroup[];
  /** Owning package id (`_packageId`), stamped by the metadata API. */
  packageId?: string;
  /** True for a synthetic implicit per-package book (ADR-0046 §6.4). */
  implicit?: boolean;
}

/** Minimal doc header the resolver needs. */
export interface ResolverDoc {
  name: string;
  label?: string;
  description?: string;
  order?: number;
  /** Explicit placement: the `key` of the group this doc belongs to. */
  group?: string;
  /** Tags for `include: { tag }` matching. */
  tags?: string[];
  /** Owning package id (`_packageId`); used to scope `include`. */
  packageId?: string;
}

// ── Resolved tree (what the UI renders) ────────────────────────────────────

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
  /**
   * True for the synthetic "Uncategorized" catch-all. It can appear in any
   * book's resolution (it absorbs the book's own packages' docs that no group
   * claimed), so it must be excluded from authored-membership questions like
   * "how many docs does this book organize?" or "which book owns this doc?".
   */
  synthetic?: boolean;
}

export interface ResolvedBook {
  name: string;
  label?: string;
  description?: string;
  groups: ResolvedGroup[];
}

/**
 * The key of the synthetic Uncategorized group. Its `label` is the framework's
 * English default (the spec's `resolveBookTree` answers the same); a reader
 * names the group in the session language by this key, never by the label
 * (see {@link labelUncategorized}).
 */
const UNCATEGORIZED_KEY = 'uncategorized';

/**
 * The resolved book with its synthetic Uncategorized group titled `label` —
 * the reader's own word for it. Authored groups keep their served labels,
 * which the server already answers in the request locale; an authored group
 * that happens to use the key `uncategorized` is not synthetic and is left
 * as authored.
 */
export function labelUncategorized(book: ResolvedBook, label: string): ResolvedBook {
  if (!book.groups.some((g) => g.synthetic && g.key === UNCATEGORIZED_KEY)) return book;
  return {
    ...book,
    groups: book.groups.map((g) => (g.synthetic && g.key === UNCATEGORIZED_KEY ? { ...g, label } : g)),
  };
}

/** The namespace prefix of a metadata name (everything before the first `_`). */
export function namePrefix(name: string): string {
  const i = name.indexOf('_');
  return i > 0 ? name.slice(0, i) : name;
}

/**
 * The package a doc belongs to. Prefer the server-stamped `_packageId`; fall
 * back to the name's namespace prefix (ADR-0046 names are prefix-scoped by
 * build convention), so package scoping still works before the backend stamps
 * provenance.
 */
export function pkgOf(doc: ResolverDoc): string {
  return doc.packageId ?? namePrefix(doc.name);
}

/** The package a book belongs to — same precedence as {@link pkgOf}. */
export function pkgOfBook(book: Book): string {
  return book.packageId ?? namePrefix(book.name);
}

/** The portal URL segment for a book (ADR-0046 §6: `slug`, default the name). */
export function bookSlug(book: Book): string {
  return book.slug ?? book.name;
}

/**
 * The book a portal segment names by its NAME where that name is not also some
 * book's slug (objectui#11197) — or `null`.
 *
 * A `{ type: 'doc', book }` navigation entry names its book by NAME (the spec's
 * `DocNavItemSchema.book`, the name the CLI's docs lint checks), while the portal
 * addresses a book by {@link bookSlug}. The two differ exactly when the book
 * authors a `slug`, so the entry's link would otherwise dead-end. Callers
 * redirect a hit to the canonical `bookSlug(book)` URL, the one-canonical-URL
 * rule (ADR-0046 §6.7) the flat-doc permalink redirect already follows.
 *
 * ⛔ A LAST-RESORT lookup: callers consult it only after every lookup that
 * answers today (a book's slug, then an installed doc's name), so no URL that
 * resolves today changes its answer. The slug guard here holds that even for a
 * caller that forgets: a segment that is one book's slug and another's name is
 * the slug's.
 */
export function bookNamedBy(segment: string, books: Book[]): Book | null {
  if (books.some((b) => bookSlug(b) === segment)) return null;
  return books.find((b) => b.name === segment) ?? null;
}

/**
 * Compile a `*`-glob over doc names to a RegExp anchored on the whole name.
 * `*` is the only wildcard: every other character, each RegExp metacharacter
 * included, is matched literally, so a pattern matches only what its `*`
 * wildcards spell and no spelling fails to compile (the framework's reading).
 */
function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function matchesInclude(doc: ResolverDoc, include: BookInclude, scopePackage?: string): boolean {
  if (scopePackage && pkgOf(doc) !== scopePackage) return false;
  if (typeof include === 'string') return globToRegExp(include).test(doc.name);
  return Array.isArray(doc.tags) && doc.tags.includes(include.tag);
}

/**
 * Of the docs that share one name, the one a book scoped to `scope` means —
 * the framework resolver's per-name reading (`docInScope`, ADR-0046 §6.7: a
 * doc is its owning package and its name). The scope's own doc first; else
 * the doc with no stamped package; else the last listed. Judged on the stamp,
 * never on {@link pkgOf}'s name-prefix fallback.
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
 * Judged on the stamp, never on {@link pkgOf}'s name-prefix fallback.
 */
function namesStampedBy(docs: readonly ResolverDoc[], packages: readonly string[]): Set<string> {
  const names = new Set<string>();
  if (packages.length === 0) return names;
  for (const d of docs) {
    if (d.packageId && packages.includes(d.packageId)) names.add(d.name);
  }
  return names;
}

/**
 * Whether a doc is owned as a book is owned (ADR-0046 §6.7, the framework's
 * `ownedAsBook`): stamped with the book's own package, or, for a book bound to
 * no package, bound to none either. Judged on the stamp, never on
 * {@link pkgOf}'s name-prefix fallback.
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
 * Resolve a book spine against the current doc set into a rendered tree.
 * Faithful port of ADR-0046 §6.2.1 — see book-nav.ts header.
 *
 * A name stands for ONE doc of the book, as the framework resolver reads it
 * (ADR-0046 §6.7): a pinned page, a rule and a `...` rest each resolve a name
 * several docs share to the doc of the group's scope, else the doc with no
 * stamped package, else the last listed ({@link docInScope}).
 *
 * A book of a package is a package-addressed surface (ADR-0048 §3.3,
 * prefer-local; objectstack ruling 7511624561): a doc with no stamped package
 * — the environment's own entry — of a name one of the book's packages stamps
 * joins none of the book's groups by rule, by explicit placement or by a `...`
 * rest, and is none of its orphans. The book's packages are judged as ONE set,
 * so the entry never stands in for the book's own doc, whatever order the
 * groups come in. A pinned name keeps the per-scope order. A book with no
 * package scope has nothing to yield to.
 *
 * `books` is every authored book: a doc one of them claims is placed, not
 * "left unplaced" (§6.4), so it never lands in this book's Uncategorized
 * group (the framework's resolver answers the same since objectstack#27091).
 * Pass the AUTHORED books, never the portal set: its synthetic implicit
 * per-package books (§6.4) are a reading fallback, not an authored claim.
 */
export function resolveBookTree(
  book: Book,
  docs: ResolverDoc[],
  bookPackage?: string,
  books?: readonly Book[],
): ResolvedBook {
  const scopeDefault = bookPackage ?? book.packageId;
  const groupsSorted = [...(book.groups ?? [])]
    .map((g, i) => ({ g, i }))
    .sort((a, b) => (a.g.order ?? 0) - (b.g.order ?? 0) || a.i - b.i)
    .map((x) => x.g);

  const claimed = new Set<string>();
  const byName = docsByName(docs);
  // A pinned name: the scope's own doc, then the one with no stamped package,
  // then the last listed, so a cross-package pin still resolves.
  const pinnedDoc = (name: string, scope: string | undefined): ResolverDoc | undefined =>
    docInScope(byName.get(name) ?? [], scope);

  // The book's packages: the book's own plus every group's `package`.
  const ownPackages = [scopeDefault, ...groupsSorted.map((g) => g.package)].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  );
  // A doc with no stamped package yields, everywhere in this book, to the
  // book's own doc of its name: the book's packages are judged as one set,
  // never one group's scope at a time.
  const stampedByBook = namesStampedBy(docs, ownPackages);
  const yieldsToBookDoc = (d: ResolverDoc): boolean => !d.packageId && stampedByBook.has(d.name);
  // A public book reaches only the docs it owns, or names (ADR-0046 §6.7, as
  // the framework resolver reads it): its rules, its `...` rest and a doc's
  // own `group` placement reach only the docs owned as the book is owned
  // ({@link ownedAsBook}); a pinned name is not asked this.
  const reachesOwnedOnly = book.audience === 'public';
  const reaches = (d: ResolverDoc): boolean => !reachesOwnedOnly || ownedAsBook(d, scopeDefault);
  // A group's members by rule or explicit placement, before one doc per name.
  const memberOf = (d: ResolverDoc, group: BookGroup, scope: string | undefined): boolean =>
    !yieldsToBookDoc(d) &&
    reaches(d) &&
    ((group.include != null && matchesInclude(d, group.include, scope)) ||
      (d.group != null && d.group === group.key));

  // First pass: rule/explicit membership for groups WITHOUT an explicit
  // `pages` override, so a `...` in an override group can later draw from rest.
  const derivedMembers = new Map<string, ResolverDoc[]>();
  for (const group of groupsSorted) {
    if (group.pages) continue;
    const scope = group.package ?? scopeDefault;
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
      const scope = group.package ?? scopeDefault;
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

  // Orphans: docs claimed by no group fall into a synthetic Uncategorized
  // group appended last — but only the docs of the book's own packages: the
  // book's (`bookPackage`, else `book.packageId`) and each group's `package`,
  // asked through `include`'s own scope test (ADR-0046 §6.4; the framework's
  // resolver answers the same since objectstack#20980). Another package's
  // unplaced doc is that package's own book's orphan, not this one's. A book
  // that declares no package keeps every unclaimed doc. A doc another book in
  // `books` claims is not an orphan either. A doc with no stamped package
  // whose name one of the book's packages stamps is none of its orphans
  // (`yieldsToBookDoc`): the name is listed once, as the book's own doc.
  const claimedByAnyBook = books ? claimedByBooks(books, docs) : undefined;
  const orphans = docs
    .filter((d) => !claimed.has(d.name) && !claimedByAnyBook?.has(d.name) && !yieldsToBookDoc(d))
    .filter((d) => ownPackages.length === 0 || ownPackages.some((p) => matchesInclude(d, '*', p)))
    .sort(byOrderThenLabel);
  if (orphans.length) {
    resolvedGroups.push({
      key: UNCATEGORIZED_KEY,
      label: 'Uncategorized',
      entries: orphans.map(entryFromDoc),
      synthetic: true,
    });
  }

  return { name: book.name, label: book.label, description: book.description, groups: resolvedGroups };
}

/**
 * Every doc some book in `books` claims: the docs its authored groups place,
 * never its synthetic Uncategorized group (the framework's
 * `resolveBookClaimedDocs`, unioned over the books).
 */
function claimedByBooks(books: readonly Book[], docs: ResolverDoc[]): Set<string> {
  const all = new Set<string>();
  for (const book of books) {
    for (const g of resolveBookTree(book, docs).groups) {
      if (g.synthetic) continue;
      for (const e of g.entries) if (e.doc) all.add(e.doc);
    }
  }
  return all;
}

/**
 * Synthesize the implicit per-package book (ADR-0046 §6.4): no authored book ⇒
 * one book keyed by the package id, a single group including every doc.
 */
export function deriveImplicitPackageBook(packageId: string, label?: string): Book {
  return {
    name: packageId,
    label: label ?? packageId,
    audience: 'org',
    groups: [{ key: 'all', label: label ?? 'Documentation', include: '*', package: packageId }],
  };
}

// ── Portal helpers (multi-book) ────────────────────────────────────────────

export interface BookCard {
  name: string;
  /** Portal URL segment (`/docs/<slug>`). */
  slug: string;
  label: string;
  description?: string;
  /** Context line for cards without a description — the owning package id. */
  subtitle?: string;
  icon?: string;
  packageId?: string;
  /** Number of docs the book currently resolves to (excludes separators/links). */
  docCount: number;
}

/** Sort books for the index: by `order`, then label, then name (stable). */
export function sortBooks(books: Book[]): Book[] {
  return [...books]
    .map((b, i) => ({ b, i }))
    .sort(
      (a, b) =>
        (a.b.order ?? 0) - (b.b.order ?? 0) ||
        (a.b.label ?? a.b.name).localeCompare(b.b.label ?? b.b.name) ||
        a.i - b.i,
    )
    .map((x) => x.b);
}

/**
 * Count the docs a book *organizes* — i.e. those landing in an authored group,
 * excluding the synthetic Uncategorized catch-all (see {@link ResolvedGroup}).
 */
export function countBookDocs(book: Book, docs: ResolverDoc[]): number {
  const resolved = resolveBookTree(book, docs);
  const seen = new Set<string>();
  for (const g of resolved.groups) {
    if (g.synthetic) continue;
    for (const e of g.entries) {
      if (e.doc && !e.separator) seen.add(e.doc);
    }
  }
  return seen.size;
}

/**
 * Build the index cards for the portal landing. Input order is preserved —
 * callers pass {@link buildPortalBooks} output, which already orders authored
 * books (by `order`) ahead of the synthetic per-package ones; re-sorting here
 * would undo that.
 */
export function buildBookCards(books: Book[], docs: ResolverDoc[]): BookCard[] {
  return books.map((b) => ({
    name: b.name,
    slug: bookSlug(b),
    label: b.label ?? b.name,
    description: b.description,
    // Implicit per-package books have no authored description; surface the
    // package id so the card still says where the docs come from.
    subtitle: b.implicit && !b.description ? b.packageId : undefined,
    icon: b.icon,
    packageId: b.packageId,
    docCount: countBookDocs(b, docs),
  }));
}

/**
 * The portal's full book set (ADR-0046 §6.4): every authored book, plus a
 * synthetic implicit book for any package that has docs but no authored book
 * of its own. There is no "flat vs book" fork — a package without an authored
 * book is still browsed as its implicit per-package book (keyed by packageId,
 * one group including every doc). Returned in display order.
 */
export function buildPortalBooks(authored: Book[], docs: ResolverDoc[]): Book[] {
  const ownPkgs = new Set(authored.map(pkgOfBook));
  const docPkgs = new Set(docs.map(pkgOf));
  const implicit: Book[] = [...docPkgs]
    .filter((p) => !ownPkgs.has(p))
    // Humanize the package id for the visible label (the slug/name stays the
    // full id so it remains unique and reversible); keep the group as the
    // generic "Documentation".
    .map((p) => ({ ...deriveImplicitPackageBook(p), label: humanizePackageId(p), packageId: p, implicit: true }));
  // Authored books lead (curated, primary) in their own order; the synthetic
  // per-package books follow, alphabetically — so an authored book with an
  // explicit `order` is never pushed below a fallback.
  return [...sortBooks(authored), ...sortBooks(implicit)];
}

/** "com.objectstack.setup" → "Setup" — a readable label for an implicit book. */
function humanizePackageId(pkg: string): string {
  const seg = pkg.split('.').pop() || pkg;
  return seg.charAt(0).toUpperCase() + seg.slice(1);
}

/**
 * The canonical ("home") book for a doc — the authored or implicit book of the
 * doc's own package. Used for the legacy `/docs/:name` permalink redirect and
 * as the default reading context. A doc curated into a cross-package authored
 * book is still reachable there, but its canonical URL is its home book.
 *
 * When the package ships several books, the home book is the one that CLAIMS
 * the doc (authored membership, {@link findBookContainingDoc}), so a `{ doc }`
 * navigation entry opens the page in its book's context (objectui#10188, the
 * card's addendum). Only a doc no book of its package claims falls back to the
 * package's first book in display order, as before.
 *
 * Two packages may ship one doc name (objectstack#34070). `packageId` then
 * names whose copy is meant, so the home book is that package's; without it
 * the package is the first listed doc of the name's, as before.
 */
export function homeBook(docName: string, portalBooks: Book[], docs: ResolverDoc[], packageId?: string): Book | null {
  const doc = docs.find((d) => d.name === docName);
  const pkg = packageId ?? (doc ? pkgOf(doc) : namePrefix(docName));
  const ownBooks = sortBooks(portalBooks).filter((b) => pkgOfBook(b) === pkg);
  return findBookContainingDoc(ownBooks, docs, docName)?.book ?? ownBooks[0] ?? null;
}

/**
 * Find the first book (in display order) whose resolved tree contains `docName`
 * — used by the single-doc reader to show the surrounding book's nav. Returns
 * the resolved book and the matching book record, or null when the doc belongs
 * to no authored book.
 */
export function findBookContainingDoc(
  books: Book[],
  docs: ResolverDoc[],
  docName: string,
): { book: Book; resolved: ResolvedBook } | null {
  for (const book of sortBooks(books)) {
    const resolved = resolveBookTree(book, docs);
    // Authored membership only — a doc that merely lands in this book's
    // synthetic Uncategorized group is not "owned" by it (every book has one).
    const has = resolved.groups.some(
      (g) => !g.synthetic && g.entries.some((e) => e.doc === docName && !e.separator),
    );
    if (has) return { book, resolved };
  }
  return null;
}

/**
 * The doc a book opens to — its overview. Prefers an `*_index` doc, else the
 * first doc in reading order. Returns undefined for a book with no readable
 * docs (only external links / separators).
 */
export function firstDoc(resolved: ResolvedBook): string | undefined {
  const names: string[] = [];
  for (const g of resolved.groups) {
    for (const e of g.entries) if (e.doc && !e.separator) names.push(e.doc);
  }
  return names.find((n) => /(^|_)index$/.test(n)) ?? names[0];
}

/** Total docs an entry list covers — handy for "N articles" labels. */
export function countEntries(groups: ResolvedGroup[]): number {
  let n = 0;
  for (const g of groups) for (const e of g.entries) if ((e.doc || e.href) && !e.separator) n += 1;
  return n;
}
