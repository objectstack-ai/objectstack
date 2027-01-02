#!/usr/bin/env tsx
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * build-migration-registry — write `src/migrations/registry.ts` from two
 * committed sources: the hand-written skeleton `src/migrations/registry.ts.template`
 * and the per-entry files under `src/migrations/entries/`, which it concatenates
 * into the skeleton's marked regions (#7297, the registry half of #6957's ruling).
 * A third committed source, `src/migrations/first-shipped.census.json`, fills the
 * `first-shipped` region: the release each semantic entry first shipped in, read
 * off the published tarballs by `scripts/build-first-shipped-census.ts` (see
 * `deriveFirstShipped` below).
 *
 * `registry.ts` itself is GENERATED WHOLE and git-ignored (#22554). It is never
 * committed, never merged and never compared against a committed copy: this
 * generator writes it on `pnpm install` (the package's `prepare`), as the first
 * step of `build`, and as the turbo prerequisite of `typecheck` and `test`
 * (`turbo.json`, which declares the file as the task's output so the cache
 * restores it). Its `--self-test` runs inside every one of those generations.
 *

 * ## The failure this exists for
 *
 * `registry.ts` carried three hand-authored APPEND tables — each protocol
 * step's `semantic` list, `RETIRED_KEYS_BY_MAJOR` and `RETIRED_DEFS_BY_MAJOR`.
 * Every retirement card appended to the SAME tail line of the same two of them,
 * so two cards in one window were a textual conflict by construction: measured
 * on #6957 across 2026-08-06..10, `step17`'s semantic list and
 * `RETIRED_KEYS_BY_MAJOR[17]` conflicted in **6 of 11** contended re-merge laps,
 * for 613 hand-resolved lines of conflict markers in four days.
 *
 * Wall-clock was never the reason to fix it. **Both tables are consumed as
 * SETS** — `registeredRetiredKeys()` (`scripts/build-schemas.ts`) folds them
 * into a `Map`, and the chain walks the semantic list — so a conflict
 * resolution that drops a sibling's entry produces **no error anywhere**. The
 * retirement simply stops being declared: check (b) never sees the tombstone it
 * was meant to answer, and the D3 prescription silently leaves the upgrade
 * guide. Conflict-free-by-construction beats "resolve carefully" precisely when
 * careless is undetectable.
 *
 * Maintainer ruling, 2026-08-10 (#6957), verbatim and untranslated:
 *
 * > **hybrid — batch now, split the append surface as the durable fix.**
 * > Now: the PM landing relay batches same-window retirement cards into one PR …
 * > Queued: implement per-card registry entry files concatenated by a generator,
 * > the `.changeset/*.md` shape that already de-conflicted this repo's other
 * > hottest file; `scripts/adr-anchors.json` is in the same fix space and may
 * > ride the same mechanism. Option B (uncommitted build-time artifacts) is
 * > rejected — the review diff of `spec-changes.json` / the upgrade guide is
 * > worth the laps it costs.
 *
 * Its Option-B clause is SUPERSEDED, on the maintainer's own re-opening, by two
 * later rulings: #22449 B′ (comment 6078203801, 2026-10-09: the two publish-time
 * projections, `spec-changes.json` and the upgrade guide, leave git and are
 * generated at publish) and #22554 B (comment 6092692730, 2026-10-10: this
 * registry is generated at build and leaves git, its path unchanged). The rule
 * the second one completes, verbatim: "a generated aggregate is never committed;
 * one that source code imports is generated at build inside its package (as
 * `gen:schema` already is), one that only ships is generated at publish (B′,
 * #22449); CI checks that generation succeeds and no longer compares a committed
 * copy." The review diff #6957 paid for survives for this registry as the entry
 * file itself: one reviewed file per entry, the only source of each region.
 *
 * `scripts/adr-anchors/` (#7301) is the pilot this mirrors. It differs in one
 * forced way, and the difference is worth naming because it bounds what this
 * generator can promise:
 *
 * ## Why the concatenation is a FILE here and was in-memory there
 *
 * `scripts/adr-anchors.mjs` assembles its shards with `readdirSync` at read
 * time, so no aggregate is checked in at all. That option does not exist for
 * this registry: `MIGRATIONS_BY_MAJOR` / `RETIRED_*_BY_MAJOR` are exported by
 * the published `@objectstack/spec/migrations` entry (the ROOT barrel re-exported
 * them until the #20646 entry split), so a consumer that bundles that entry
 * bundles this module graph. A `node:fs` read anywhere in it breaks every such
 * consumer — spec's `src/` is deliberately free of node builtins today. A
 * bundled library needs a STATIC module graph, and a static graph over N
 * entries needs one file that names all N.
 *
 * So the concatenation is a real module file, `registry.ts`, written between
 * the template's markers — at build time, never committed. The path is the one
 * the file always had, so every importer (the `./migrations` entry, the scripts,
 * the tests) is unchanged, `composeSpecChanges` folds the same objects, and the
 * public API is byte-identical. `check-adr-0087-registration.mjs` reads the ids
 * of a rev from the template and the entry files that rev's generation reads.
 *
 * ⚠️ **What this therefore does NOT claim.** The AUTHORED surface is
 * conflict-free by construction: two cards retiring different things write
 * different files and merge clean; two cards editing the SAME entry write the
 * same filename and git reports an add/add conflict, which is correct and must
 * stay true. The generated regions no longer merge at all — git never sees
 * `registry.ts` — so two entries whose ids sort adjacently no longer meet at one
 * anchor, and a resolution can no longer drop an entry from a region (the defect
 * #6957 measured). What still merges as TEXT is the template: the hand-written
 * skeleton outside the markers (this file's header, each step's `rationale` and
 * `conversionIds`, the tables' doc comments). Step 18's rationale is shaped for
 * that merge (#20535): fragments kept sorted by key, so two retirements insert
 * at different lines. That half is a human's to resolve, as it always was.
 *
 * ## Two structural properties, both enforced below
 *
 * **1. The filename is a pure function of the entry id** (`shardNameFor`), the
 * pilot's rule verbatim: it is what makes two cards touching different entries
 * merge clean while two cards touching one entry collide in git rather than
 * landing as two entries. {@link loadEntries} verifies the correspondence, so a
 * hand-renamed file cannot quietly opt out of the second half.
 *
 * **2. Order is DERIVED, never declared.** Entries are concatenated sorted by
 * id. There is deliberately **no index file** listing them: an index is itself
 * a single append-only file every card must edit, which reintroduces the exact
 * conflict being removed (PM decision on #6957). The directory listing is the
 * index.
 *
 * Usage:
 *   pnpm --filter @objectstack/spec gen:migration-registry   # self-test, then write registry.ts
 *   tsx scripts/build-migration-registry.ts --self-test       # the self-test alone
 */

import { existsSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/** `src/migrations/registry.ts`, the generated (git-ignored) file this writes whole. */
export const REGISTRY_PATH = 'src/migrations/registry.ts';

/**
 * The committed, hand-written skeleton `registry.ts` is rendered from: every line
 * outside the `<os-generated …>` markers, with each region left empty. Not a `.ts`
 * file on purpose: no tsc program compiles it, and nothing can import it and
 * receive empty tables in place of the real ones.
 */
export const TEMPLATE_PATH = 'src/migrations/registry.ts.template';

/** The per-entry source root. Repo-relative to the package. */
export const ENTRIES_DIR = 'src/migrations/entries';

/**
 * Non-entry files an entry directory is allowed to carry. Explicit for the same
 * reason the pilot's `NON_ENTRY_FILES` is: the directory IS the registry, so
 * anything in it that is not an entry has to say so once, here, rather than be
 * skipped by a pattern that also skips a typo.
 */
const NON_ENTRY_FILES = new Set(['README.md']);

/** The three append surfaces, each a directory and a marked region per major. */
export const KINDS = [
  { kind: 'semantic', dir: 'semantic' },
  { kind: 'retired-key', dir: 'retired-keys' },
  { kind: 'retired-def', dir: 'retired-defs' },
] as const;

export type Kind = (typeof KINDS)[number]['kind'];

/** One parsed entry file. */
export interface Entry {
  /** The entry's id — the semantic migration's `id`, or the retired key/def string. */
  id: string;
  /** The protocol major whose region it belongs to. */
  major: number;
  /** Leading `//` comment lines, verbatim and un-indented. */
  comment: string[];
  /** The literal the region carries: an object literal, or a quoted string. */
  literal: string[];
  /** Its filename, for error messages. */
  file: string;
}

/**
 * The shard filename for an entry — the whole naming rule, in one place.
 *
 * `17` + `data/AggregationNode:distinct` → `17.data__AggregationNode__distinct.ts`
 *
 * The major leads so a directory listing groups by region and sorts, within a
 * region, exactly as the emitted order does. `/` and `:` both become `__`
 * because neither is portable in a filename; the mapping only has to be a
 * FUNCTION (one id → one name), never reversible — the id is written inside the
 * file, and two ids that collided on a name would collide as an add/add
 * conflict, which is the behaviour duplicates should get anyway.
 *
 * `build-schemas.ts` names the file each of its registration remedies asks for
 * through this same function, so a gate never prints a name this generator
 * would refuse.
 */
export function shardNameFor(major: number, id: string): string {
  return `${major}.${id.replaceAll('/', '__').replaceAll(':', '__')}.ts`;
}

/**
 * Parse one entry file — pure, so `--self-test` can drive every red path with
 * synthetic text instead of an imitation of it.
 *
 * @param name the filename, used to derive the major and to report errors
 * @param text the file contents
 */
export function parseEntry(
  kind: Kind,
  name: string,
  text: string,
): { entry?: Entry; error?: string } {
  const where = `${ENTRIES_DIR}/${KINDS.find((k) => k.kind === kind)!.dir}/${name}`;

  const majorMatch = /^(\d+)\./.exec(name);
  if (!majorMatch) {
    return {
      error: `${where}: filename must start with the protocol major it registers under, e.g. \`17.<id>.ts\`.`,
    };
  }
  const major = Number(majorMatch[1]);

  const lines = text.split('\n');
  const declAt = lines.findIndex((l) => l.startsWith('export const entry'));
  if (declAt < 0) {
    return { error: `${where}: no \`export const entry\` — every entry file declares exactly one.` };
  }

  // The leading comment is the unbroken run of `//` lines immediately above the
  // declaration. Anything higher up (the copyright header, the type import) is
  // file scaffolding and is deliberately NOT carried into the registry.
  const comment: string[] = [];
  for (let i = declAt - 1; i >= 0 && lines[i].startsWith('//'); i--) comment.unshift(lines[i]);

  const eq = lines[declAt].indexOf('= ');
  if (eq < 0) return { error: `${where}: \`export const entry\` has no initializer.` };
  const literal = [lines[declAt].slice(eq + 2), ...lines.slice(declAt + 1)];
  while (literal.length && literal[literal.length - 1].trim() === '') literal.pop();
  const last = literal[literal.length - 1];
  if (last === undefined || !last.endsWith(';')) {
    return { error: `${where}: the entry initializer must end with \`;\` on its own last line.` };
  }
  literal[literal.length - 1] = last.slice(0, -1);

  let id: string;
  if (kind === 'semantic') {
    const m = /^ {2}id: '([^']+)',$/m.exec(literal.join('\n'));
    if (!m) return { error: `${where}: no \`id: '…'\` property — the id is the entry's identity.` };
    id = m[1];
  } else {
    const m = /^'([^']+)'$/.exec(literal.join('\n'));
    if (!m) {
      return { error: `${where}: a ${kind} entry is a single quoted string, e.g. \`export const entry = 'ui/PageCardProps:body';\`.` };
    }
    id = m[1];
  }

  // The correspondence is what makes two cards touching the SAME entry collide
  // on one filename while two cards touching different entries never share a
  // file. Unenforced, a rename re-opens the losing half of that.
  const expected = shardNameFor(major, id);
  if (name !== expected) {
    return {
      error:
        `${where}: filename does not match its entry id (${id}) — expected \`${expected}\`.\n` +
        '      The name is derived from the id on purpose: it is what makes two cards editing the same\n' +
        '      entry conflict in git instead of landing as two entries, and two cards editing different\n' +
        '      entries never share a file at all (#7297).',
    };
  }

  return { entry: { id, major, comment, literal, file: where } };
}

/** Every entry of one kind, sorted by id within each major. */
export function loadEntries(kind: Kind, root = pkgRoot): { entries: Entry[]; errors: string[] } {
  const dir = join(root, ENTRIES_DIR, KINDS.find((k) => k.kind === kind)!.dir);
  const errors: string[] = [];
  const entries: Entry[] = [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (e) {
    return { entries: [], errors: [`cannot read ${ENTRIES_DIR}/${kind} — ${(e as Error).message}`] };
  }
  for (const name of [...names].sort()) {
    if (NON_ENTRY_FILES.has(name)) continue;
    if (!name.endsWith('.ts')) {
      errors.push(
        `${ENTRIES_DIR}/${kind}/${name}: not an entry. Entries are one TypeScript file per entry, named ` +
          '`<major>.<id with / and : replaced by __>.ts`. Documentation must be named in NON_ENTRY_FILES ' +
          'in scripts/build-migration-registry.ts — the directory is the registry, so a non-entry says so once.',
      );
      continue;
    }
    const { entry, error } = parseEntry(kind, name, readFileSync(join(dir, name), 'utf8'));
    if (error) errors.push(error);
    else entries.push(entry!);
  }
  // Sorted by id. Duplicates cannot occur — the name is a function of the id and
  // a directory cannot hold two files with one name — which is why nothing here
  // checks for them.
  entries.sort(compareEntries);
  return { entries, errors };
}

/**
 * The emitted order: by major, then by id in code-unit order — never by locale,
 * so two machines can never disagree on it. Exported so `--self-test` drives the
 * same comparator the generator sorts with.
 */
export function compareEntries(a: Pick<Entry, 'major' | 'id'>, b: Pick<Entry, 'major' | 'id'>): number {
  return (a.major - b.major) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The emitted body of one marked region, indented for its site (4 spaces). */
export function renderRegion(entries: Entry[]): string[] {
  const out: string[] = [];
  for (const e of entries) {
    for (const c of e.comment) out.push(`    ${c}`);
    const lit = e.literal.map((l) => (l === '' ? '' : `    ${l}`));
    lit[lit.length - 1] += ',';
    out.push(...lit);
  }
  return out;
}

const closeMarker = (kind: Kind, major: number) => `    // </os-generated ${kind}:${major}>`;

/**
 * Splice every marked region of the template, giving the text of `registry.ts`.
 * Pure over the text, so the self-test drives it without touching the tree.
 *
 * A region present in the file with no entries on disk is emitted EMPTY rather
 * than removed — an empty region is a real state (a freshly opened step, or
 * protocol 14's, whose step carried no D3 entry before every retirement family
 * was required to carry one), and the marker is where its first entry will land.
 */
export function renderRegistry(source: string, byKind: Record<Kind, Entry[]>): { text: string; errors: string[] } {
  const errors: string[] = [];
  const lines = source.split('\n');
  const out: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const m = /^ {4}\/\/ <os-generated ([a-z-]+):(\d+)>$/.exec(lines[i]);
    if (!m) {
      out.push(lines[i]);
      continue;
    }
    const kind = m[1] as Kind;
    const major = Number(m[2]);
    if (!KINDS.some((k) => k.kind === kind)) {
      errors.push(`${TEMPLATE_PATH}:${i + 1}: unknown generated region kind \`${kind}\`.`);
      out.push(lines[i]);
      continue;
    }
    const close = lines.indexOf(closeMarker(kind, major), i + 1);
    if (close < 0) {
      errors.push(`${TEMPLATE_PATH}:${i + 1}: region \`${kind}:${major}\` is never closed.`);
      out.push(lines[i]);
      continue;
    }
    seen.add(`${kind}:${major}`);
    out.push(lines[i], ...renderRegion(byKind[kind].filter((e) => e.major === major)), lines[close]);
    i = close;
  }

  // An entry whose major has no region would be silently dropped — the exact
  // class of failure this whole change exists to end, so it is a hard error.
  for (const { kind } of KINDS) {
    for (const e of byKind[kind]) {
      if (!seen.has(`${kind}:${e.major}`)) {
        errors.push(
          `${e.file}: registers under protocol major ${e.major}, but ${TEMPLATE_PATH} has no ` +
            `\`<os-generated ${kind}:${e.major}>\` region. Add the region (and, for a semantic entry, ` +
            'the migration step that owns it) before the entry can be concatenated.',
        );
      }
    }
  }

  return { text: out.join('\n'), errors };
}

// ---------------------------------------------------------------------------
// SEMANTIC_FIRST_SHIPPED — the release each semantic entry first shipped in
// ---------------------------------------------------------------------------
//
// Given a from-version `N.m`, the chain replays, of step N, only the semantic
// entries first shipped after `N.m`. That fact is read off the published
// tarballs by `scripts/build-first-shipped-census.ts` into a committed census
// (raw facts, delta-encoded per release); this derives the id → release map from
// it and writes it into the template's `first-shipped` region, for the ids the
// entry directories hold. "First shipped" is the start of the id's current run
// (`deriveFirstShipped`). An id the census never saw, or one the newest
// censused release no longer carries, is left out of the map: the chain reads
// it as unreleased and replays it for every minor.

/** The committed census `scripts/build-first-shipped-census.ts` writes. */
export const FIRST_SHIPPED_CENSUS_PATH = 'src/migrations/first-shipped.census.json';

const FIRST_SHIPPED_OPEN = '  // <os-generated first-shipped>';
const FIRST_SHIPPED_CLOSE = '  // </os-generated first-shipped>';

/** The census shape this reads: per release, its version and its semantic-id delta. */
export interface FirstShippedCensusInput {
  releases: Array<{
    version: string;
    semantic: { count: number; added: string[]; removed: string[] };
  }>;
}

/**
 * Decode the census into id → the release that STARTS the id's current run:
 * the first release of the unbroken stretch, up to the newest censused
 * release, whose sets all carry the id. An id no longer carried by the newest
 * censused release is not in the map (it is unreleased again); an id that left
 * and came back maps to the release that re-added it, never to its earlier
 * run, because a release in the gap never carried it and an app on that
 * release still owes it. Either way the chain replays more, never less.
 *
 * Pure. Each release's delta is applied to the set the releases before it
 * built, and must agree with it: an id added that is already present, an id
 * removed that is absent, or a size other than the recorded `count` is an error,
 * so a census whose deltas do not compose is never read as a map.
 */
export function deriveFirstShipped(census: FirstShippedCensusInput): { map: Map<string, string>; errors: string[] } {
  const map = new Map<string, string>();
  const errors: string[] = [];
  const set = new Set<string>();
  let last: [number, number, number] | null = null;
  for (const { version, semantic } of census.releases) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    if (!m) {
      errors.push(`${FIRST_SHIPPED_CENSUS_PATH}: release '${version}' is not a stable x.y.z version.`);
      continue;
    }
    const t: [number, number, number] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (last && !(t[0] > last[0] || (t[0] === last[0] && (t[1] > last[1] || (t[1] === last[1] && t[2] > last[2]))))) {
      errors.push(`${FIRST_SHIPPED_CENSUS_PATH}: release '${version}' is not above the release before it.`);
    }
    last = t;
    for (const id of semantic.removed) {
      if (!set.delete(id)) errors.push(`${FIRST_SHIPPED_CENSUS_PATH}: ${version} removes '${id}', which no earlier release added.`);
      // A removal ends the run: the id reads as unreleased until a release re-adds it.
      map.delete(id);
    }
    for (const id of semantic.added) {
      if (set.has(id)) errors.push(`${FIRST_SHIPPED_CENSUS_PATH}: ${version} adds '${id}', which is already present.`);
      set.add(id);
      // Every add starts a run, a re-add included.
      map.set(id, version);
    }
    if (set.size !== semantic.count) {
      errors.push(`${FIRST_SHIPPED_CENSUS_PATH}: ${version}'s deltas build ${set.size} ids, but it records ${semantic.count}.`);
    }
  }
  return { map, errors };
}

/**
 * Splice the `first-shipped` region: one `'id': 'x.y.z',` line per id of
 * `ids` the map holds, sorted by id. Pure over the text.
 */
export function renderFirstShipped(
  source: string,
  firstShipped: ReadonlyMap<string, string>,
  ids: readonly string[],
): { text: string; errors: string[] } {
  const lines = source.split('\n');
  const open = lines.indexOf(FIRST_SHIPPED_OPEN);
  const close = open < 0 ? -1 : lines.indexOf(FIRST_SHIPPED_CLOSE, open + 1);
  if (open < 0 || close < 0) {
    return { text: source, errors: [`${TEMPLATE_PATH}: no closed \`<os-generated first-shipped>\` region.`] };
  }
  const errors: string[] = [];
  const body: string[] = [];
  for (const id of [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const version = firstShipped.get(id);
    if (version === undefined) continue;
    if (!/^[A-Za-z0-9._-]+$/.test(id)) {
      errors.push(`semantic entry id '${id}' cannot be written as a plain quoted key.`);
      continue;
    }
    body.push(`  '${id}': '${version}',`);
  }
  return { text: [...lines.slice(0, open + 1), ...body, ...lines.slice(close)].join('\n'), errors };
}

// ---------------------------------------------------------------------------
// self-test — every red path above, driven with synthetic input
// ---------------------------------------------------------------------------

function selfTest(): string[] {
  const failures: string[] = [];
  const eq = (what: string, actual: unknown, expected: unknown) => {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) failures.push(`${what}: got ${a}, expected ${b}`);
  };
  const red = (what: string, r: { error?: string }, needle: string) => {
    if (!r.error) failures.push(`${what}: expected an error, got none`);
    else if (!r.error.includes(needle)) failures.push(`${what}: error did not mention "${needle}" — ${r.error}`);
  };

  eq('shardNameFor slashes+colons', shardNameFor(17, 'data/AggregationNode:distinct'), '17.data__AggregationNode__distinct.ts');
  eq('shardNameFor plain id', shardNameFor(11, 'rls-sql-predicate-to-cel'), '11.rls-sql-predicate-to-cel.ts');

  const key = "export const entry = 'ui/PageCardProps:body';\n";
  const okKey = parseEntry('retired-key', '17.ui__PageCardProps__body.ts', `// note\n${key}`);
  eq('retired-key id', okKey.entry?.id, 'ui/PageCardProps:body');
  eq('retired-key comment', okKey.entry?.comment, ['// note']);
  eq('retired-key literal', okKey.entry?.literal, ["'ui/PageCardProps:body'"]);

  // The correspondence rule, in both directions.
  red('renamed file', parseEntry('retired-key', '17.wrong-name.ts', key), 'filename does not match');
  red('no major prefix', parseEntry('retired-key', 'ui__PageCardProps__body.ts', key), 'must start with the protocol major');
  red('no declaration', parseEntry('retired-key', '17.x.ts', '// just a comment\n'), 'no `export const entry`');
  red('unterminated', parseEntry('retired-key', '17.x.ts', "export const entry = 'x'\n"), 'must end with `;`');
  red('not a string', parseEntry('retired-key', '17.x.ts', 'export const entry = { id: 1 };\n'), 'a single quoted string');
  red('semantic without id', parseEntry('semantic', '17.x.ts', 'export const entry = {\n  surface: 1,\n};\n'), "no `id: '…'`");

  const sem = parseEntry(
    'semantic',
    '17.a-b.ts',
    "// lead\nexport const entry: SemanticMigration = {\n  id: 'a-b',\n  surface: 'x',\n};\n",
  );
  eq('semantic id', sem.entry?.id, 'a-b');
  eq('semantic render', renderRegion([sem.entry!]), [
    '    // lead',
    '    {',
    "      id: 'a-b',",
    "      surface: 'x',",
    '    },',
  ]);

  // Region splicing replaces only what is between the markers, and leaves a
  // region with no entries empty rather than dropping the markers.
  const doc = [
    'before',
    '    // <os-generated retired-key:17>',
    '    // stale content that must be replaced',
    '    // </os-generated retired-key:17>',
    '    // <os-generated retired-key:16>',
    '    // </os-generated retired-key:16>',
    'after',
  ].join('\n');
  const rendered = renderRegistry(doc, {
    semantic: [],
    'retired-key': [okKey.entry!],
    'retired-def': [],
  });
  eq('spliced', rendered.text.split('\n'), [
    'before',
    '    // <os-generated retired-key:17>',
    '    // note',
    "    'ui/PageCardProps:body',",
    '    // </os-generated retired-key:17>',
    '    // <os-generated retired-key:16>',
    '    // </os-generated retired-key:16>',
    'after',
  ]);
  eq('splice errors', rendered.errors, []);

  // An entry with no region is a hard error, never a silent drop.
  const orphan = renderRegistry('    // <os-generated retired-key:16>\n    // </os-generated retired-key:16>', {
    semantic: [],
    'retired-key': [okKey.entry!],
    'retired-def': [],
  });
  if (!orphan.errors.some((e) => e.includes('has no'))) {
    failures.push('orphan entry: expected a "no region" error, got ' + JSON.stringify(orphan.errors));
  }

  const unclosed = renderRegistry('    // <os-generated retired-key:17>', {
    semantic: [],
    'retired-key': [],
    'retired-def': [],
  });
  if (!unclosed.errors.some((e) => e.includes('never closed'))) {
    failures.push('unclosed region: expected an error, got ' + JSON.stringify(unclosed.errors));
  }

  // Ordering: by major first, then by id in code-unit order. `B` < `a` and
  // `Z` < `_` in code units, and a locale compare would answer both the other
  // way, so these two pairs are the cases a machine-dependent sort gets wrong.
  const ordered = [
    { major: 18, id: 'a' },
    { major: 17, id: 'z' },
    { major: 17, id: 'a' },
    { major: 17, id: 'B' },
    { major: 17, id: '_x' },
    { major: 17, id: 'Zz' },
  ].sort(compareEntries);
  eq('ordering', ordered.map((e) => `${e.major}.${e.id}`), ['17.B', '17.Zz', '17._x', '17.a', '17.z', '18.a']);

  // Determinism: the same template and entries render the same bytes, and the
  // output is a fixed point — rendering it again changes nothing. Generation is
  // the only way `registry.ts` comes to exist, on every machine and in every CI
  // job, so two runs that disagreed would be two different registries.
  const byKind = { semantic: [], 'retired-key': [okKey.entry!], 'retired-def': [] };
  const once = renderRegistry(doc, byKind).text;
  eq('deterministic', renderRegistry(doc, byKind).text, once);
  eq('fixed point', renderRegistry(once, byKind).text, once);

  // The first-shipped map: the release that starts an id's current run. `a`
  // leaves in 18.1.0 and is back in 18.2.0, so an app on 18.1 still owes it:
  // it maps to 18.2.0, not 18.0.0. `d` leaves in 18.2.0 and is not back, so it
  // is not in the map (unreleased). Deltas that do not compose are errors.
  const census = {
    releases: [
      { version: '18.0.0', semantic: { count: 3, added: ['a', 'b', 'd'], removed: [] } },
      { version: '18.1.0', semantic: { count: 3, added: ['c'], removed: ['a'] } },
      { version: '18.2.0', semantic: { count: 3, added: ['a'], removed: ['d'] } },
    ],
  };
  const derived = deriveFirstShipped(census);
  eq('first-shipped map', [...derived.map].sort(), [['a', '18.2.0'], ['b', '18.0.0'], ['c', '18.1.0']]);
  eq('first-shipped errors', derived.errors, []);
  const broken = deriveFirstShipped({
    releases: [
      { version: '18.1.0', semantic: { count: 1, added: ['a'], removed: ['z'] } },
      { version: '18.0.0', semantic: { count: 5, added: ['a'], removed: [] } },
    ],
  });
  for (const needle of ['no earlier release added', 'not above', 'already present', 'records 5']) {
    if (!broken.errors.some((e) => e.includes(needle))) failures.push(`first-shipped census: no error naming "${needle}"`);
  }
  const fsDoc = ['x = {', FIRST_SHIPPED_OPEN, "  'stale': '1.0.0',", FIRST_SHIPPED_CLOSE, '};'].join('\n');
  const fsOnce = renderFirstShipped(fsDoc, derived.map, ['c', 'unreleased', 'a', 'd']);
  eq('first-shipped render', fsOnce.text.split('\n'), [
    'x = {',
    FIRST_SHIPPED_OPEN,
    "  'a': '18.2.0',",
    "  'c': '18.1.0',",
    FIRST_SHIPPED_CLOSE,
    '};',
  ]);
  eq('first-shipped fixed point', renderFirstShipped(fsOnce.text, derived.map, ['c', 'unreleased', 'a', 'd']).text, fsOnce.text);
  if (!renderFirstShipped('x', derived.map, []).errors.some((e) => e.includes('first-shipped'))) {
    failures.push('first-shipped render: a template without the region must be an error');
  }

  return failures;
}

// ---------------------------------------------------------------------------
// main — only when node RAN this file, never when something imported it
// ---------------------------------------------------------------------------
//
// `build-schemas.ts` imports `shardNameFor`, `KINDS` and `ENTRIES_DIR`, so every
// remedy it prints names the entry file THIS rule accepts — the one naming rule
// `entries/README.md` documents, read rather than restated beside it. An import
// must therefore run nothing: write mode rewrites `registry.ts`. Spelled as
// `check-generated.ts` spells it, realpath on BOTH sides — node resolves
// symlinks for the module graph but leaves `argv[1]` as typed, and a guard that
// compared the two raw would turn `gen:migration-registry` into exit 0 with no
// output and no file. `build-migration-registry-entry.test.ts` pins both directions.
//
// Every generation runs the self-test first: a run that wrote `registry.ts` is a
// run whose splicing, ordering and determinism were just proven, so no separate
// gate has to remember to. `--self-test` alone stops after it.

function main(argv: readonly string[]): void {
  const failures = selfTest();
  if (failures.length) {
    console.error('build-migration-registry --self-test FAILED:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
  console.log('build-migration-registry --self-test: ok');
  // No `process.exit(0)`: in Node 24 it can wait for ever (nodejs/node#64274).
  if (argv.includes('--self-test')) return;

  const templatePath = join(pkgRoot, TEMPLATE_PATH);
  const registryPath = join(pkgRoot, REGISTRY_PATH);
  let template: string;
  try {
    template = readFileSync(templatePath, 'utf8');
  } catch (e) {
    console.error(`build-migration-registry: cannot read ${TEMPLATE_PATH} — ${(e as Error).message}`);
    process.exit(1);
  }

  const byKind = {} as Record<Kind, Entry[]>;
  const errors: string[] = [];
  for (const { kind } of KINDS) {
    const loaded = loadEntries(kind);
    byKind[kind] = loaded.entries;
    errors.push(...loaded.errors);
  }

  const { text: spliced, errors: spliceErrors } = renderRegistry(template, byKind);
  errors.push(...spliceErrors);

  // The census is read only for a template that carries the `first-shipped`
  // region, and is then required. A template without the region (a fixture that
  // exercises the entry regions alone) renders no map, and the chain's import of
  // `SEMANTIC_FIRST_SHIPPED` refuses that registry at compile time, so the
  // absence cannot pass silently into a build.
  let text = spliced;
  if (spliced.split('\n').includes(FIRST_SHIPPED_OPEN)) {
    let census: FirstShippedCensusInput = { releases: [] };
    try {
      census = JSON.parse(readFileSync(join(pkgRoot, FIRST_SHIPPED_CENSUS_PATH), 'utf8')) as FirstShippedCensusInput;
    } catch (e) {
      errors.push(`cannot read ${FIRST_SHIPPED_CENSUS_PATH} — ${(e as Error).message}`);
    }
    const firstShipped = deriveFirstShipped(census);
    errors.push(...firstShipped.errors);
    const rendered = renderFirstShipped(spliced, firstShipped.map, byKind.semantic.map((e) => e.id));
    errors.push(...rendered.errors);
    text = rendered.text;
  }

  if (errors.length) {
    console.error('build-migration-registry: the entry directories are not readable as a registry.\n');
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }

  const counts = KINDS.map(({ kind }) => `${byKind[kind].length} ${kind}`).join(', ');
  // Written only when the bytes differ, so an unchanged registry keeps its mtime
  // and a watcher or an incremental tsc does not see a change that is not one.
  // Written by RENAME, never in place: every tsc, vitest worker and generator that
  // imports this module may be reading it while a parallel task regenerates it,
  // and a truncate-then-write would hand one of them half a file.
  const current = existsSync(registryPath) ? readFileSync(registryPath, 'utf8') : null;
  if (current === text) {
    console.log(`✓ ${REGISTRY_PATH} is current (${counts})`);
  } else {
    const staged = `${registryPath}.${process.pid}.tmp`;
    writeFileSync(staged, text);
    renameSync(staged, registryPath);
    console.log(`✓ wrote ${REGISTRY_PATH} (${counts})`);
  }
}

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (invokedDirectly) main(process.argv.slice(2));
