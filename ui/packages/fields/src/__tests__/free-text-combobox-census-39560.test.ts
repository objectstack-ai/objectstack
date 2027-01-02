/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Census: every combobox that offers a FREE-TEXT ROW, and where that row sits
 * (objectstack#39560).
 *
 * A free-text row is a row of a search-as-you-type list that commits, or
 * shows, the text the person typed: "Use «text»", "Add «text»", "Create
 * «text» as …". Drawn FIRST, it is the row the list highlights, so typing part
 * of a listed option and pressing Enter commits the typed text instead of the
 * option it matched — a name nothing declares. Drawn LAST, Enter commits the
 * real match whenever there is one, and the typed text whenever there is
 * none. objectstack#39413 and objectstack#39560 measured the defect in two
 * pickers; this census makes the next one visible.
 *
 * ## What it reads
 *
 * Every `.tsx` source under `ui/packages/<pkg>/src` and `ui/apps/<app>/src`,
 * tests and stories left out, comments blanked (`ui/scripts/js-comment-mask.mjs`). In each file:
 *
 *  1. the SEARCH STATE — the identifier a `<CommandInput>` or an
 *     `<input role="combobox">` takes as its `value={…}`, plus every `const`
 *     whose initialiser reads it (`trimmed = search.trim()`, `addText = …`);
 *  2. the ROWS — each `<CommandItem>` element, and each element whose opening
 *     tag says `role="option"`;
 *  3. a row is a FREE-TEXT ROW when it names the search state (it commits or
 *     shows the typed text), except where a `.map` callback rebinds that name
 *     just above the row;
 *  4. what FOLLOWS each free-text row: how many other row elements of the
 *     same list (`<CommandList>`, or the element that says `role="listbox"`)
 *     start after it in the source. A free-text row is LAST when none does.
 *     A row element drawn by a `.map` counts once, however many rows it
 *     draws.
 *
 * ## What it holds
 *
 *  - The set of files with a free-text row equals {@link SITES}, both ways: a
 *    new site fails until it is listed here, and a listed site that no longer
 *    offers the row fails until its entry goes.
 *  - A site listed `last` keeps its free-text row last. A site listed
 *    `{ trailing }` keeps exactly that many row elements after it, each named
 *    in `why`: a fixed action row, never a listed option.
 *  - A site listed `{ exception }` leads with its free-text row by a recorded
 *    ruling. It must still lead (an exception nobody needs fails, so it is
 *    deleted rather than left behind), and its source must still carry the
 *    reason the ruling gave, word for word: dropping the comment from the
 *    code fails the census, and so does dropping the entry from this table
 *    (the site would then lead with no exception). There is no other kind of
 *    tolerated free-text-first site.
 *
 * It reads source, not behaviour: a row drawn by another shape (a hand-rolled
 * list of `<div>`s with no `role="option"`) is outside what it can see, and
 * the detector cases at the bottom pin what it does see. The behaviour of the
 * fillable `RegistryRefField` arm is pinned by
 * `RegistryRefField.freeTextLast-39560.test.tsx`.
 */
import { describe, it, expect } from 'vitest';
// @ts-expect-error — plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { maskComments } from '../../../../scripts/js-comment-mask.mjs';

/** Local annotation, since the import above is untyped — the call site stays checked. */
const mask: (source: string) => string = maskComments;

/*
 * The sources are read through Vite's `import.meta.glob`, not `node:fs`: this
 * package's test program carries no Node typings on purpose (its
 * `tsconfig.test.json`), and the glob is what Vitest resolves at transform
 * time. Typed here, for this one call shape, rather than by pulling in all of
 * `vite/client`.
 */
declare global {
  interface ImportMeta {
    glob(
      patterns: string[],
      options: { query: '?raw'; import: 'default'; eager: true },
    ): Record<string, string>;
  }
}

/** For each free-text row, how many other row elements of its list follow it. */
type Trailing = number[];
/** A ruled free-text-first site: the ruling's record, and the reason its source must carry verbatim. */
interface Exception {
  ruling: string;
  reason: string;
}
type Site = 'last' | { trailing: number; why: string } | { exception: Exception };

/**
 * Every file under `ui/` that offers a free-text row, by its `ui/`-relative
 * path. ⛔ Never add a new site as an `exception` to turn this file green: rank
 * the real matches first and draw the free-text row last instead. An
 * exception is only ever written down from a recorded ruling.
 */
const SITES: Record<string, Site> = {
  // The fillable `notification-topic` / `notification-channel` arm: "Use «text»".
  'packages/fields/src/widgets/RegistryRefField.tsx': 'last',
  // The `locale-tag` language picker: "Use «text»" for a typed tag (objectstack#39660).
  'packages/fields/src/widgets/LocaleTagField.tsx': 'last',
  // The country of an address: "Use «text»" for one the list does not have (objectstack#47108).
  'packages/fields/src/widgets/CountryField.tsx': 'last',
  // The command palette's "Create «text» as OBJECT" rows, below every result.
  'packages/app-shell/src/chrome/CommandPalette.tsx': {
    trailing: 1,
    why: 'the "full search" action row, which reads no result and closes the list',
  },
  // The metadata inspectors' combobox: "Use «text»", last since objectstack#39413.
  'packages/app-shell/src/views/metadata-admin/inspectors/InspectorComboField.tsx': 'last',
  // The in-cell option list's "Add «text»" row LEADS, by ruling: the tags
  // cell keeps the Add row first (Enter adds the typed tag as a new tag).
  'packages/fields/src/widgets/InCellOptionList.tsx': {
    exception: {
      ruling:
        'objectstack#39626, ruling record 7409740998 (option A): "the tags cell keeps the Add row first (Enter adds the typed tag as a new tag); recorded as a named exception to the in-cell pick-first rule, with its reason: rows are the record\'s own tags and a pick unchecks."',
      reason: "rows are the record's own tags; a pick unchecks",
    },
  },
};

/* ─── the detector ─── */

/** The end (exclusive) of the JSX opening tag that starts at `start`, braces respected. */
function openingTagEnd(text: string, start: number): number {
  let depth = 0;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return i + 1;
  }
  return text.length;
}

interface Span {
  start: number;
  end: number;
}

/** Every element whose tag is `tag` (or any tag, when `tag` is null) and whose opening tag passes `when`. */
function elements(text: string, tag: string | null, when: (open: string) => boolean): Span[] {
  const spans: Span[] = [];
  const opener = new RegExp(`<(${tag ?? '[A-Za-z][\\w.]*'})\\b`, 'g');
  for (const m of text.matchAll(opener)) {
    const start = m.index!;
    const openEnd = openingTagEnd(text, start);
    const open = text.slice(start, openEnd);
    if (!when(open)) continue;
    if (open.endsWith('/>')) {
      spans.push({ start, end: openEnd });
      continue;
    }
    const close = text.indexOf(`</${m[1]}>`, openEnd);
    spans.push({ start, end: close < 0 ? openEnd : close + m[1].length + 3 });
  }
  return spans;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** `name` used as an identifier: not a member (`x.name`), a key (`name:`), or part of a string or a dashed word. */
const usesName = (name: string) => new RegExp(`(?<![\\w.$'"\`-])${escapeRe(name)}\\b(?!\\s*:)`);

function searchState(text: string): Set<string> {
  const names = new Set<string>();
  const value = /\bvalue=\{(\w+)\}/;
  for (const span of elements(text, 'CommandInput', () => true)) {
    const m = value.exec(text.slice(span.start, openingTagEnd(text, span.start)));
    if (m) names.add(m[1]);
  }
  for (const span of elements(text, 'input', (open) => /\brole="combobox"/.test(open))) {
    const m = value.exec(text.slice(span.start, openingTagEnd(text, span.start)));
    if (m) names.add(m[1]);
  }
  if (names.size === 0) return names;
  const direct = [...names];
  for (const m of text.matchAll(/\bconst (\w+)\s*=\s*([^;]*);/g)) {
    if (direct.some((name) => usesName(name).test(m[2]))) names.add(m[1]);
  }
  return names;
}

/** Whether a `.map` (or any arrow) callback just above `at` rebinds `name` as a parameter. */
function shadowed(text: string, at: number, name: string): boolean {
  const before = text.slice(Math.max(0, at - 300), at);
  return new RegExp(`\\(\\s*\\(?\\s*\\{?[^()=]*\\b${escapeRe(name)}\\b[^()=]*\\}?\\s*\\)?\\s*=>`).test(before);
}

/** What follows each free-text row a source offers, in source order; `[]` when it offers none. */
function freeTextRows(source: string): Trailing {
  const text = mask(source);
  const names = searchState(text);
  if (names.size === 0) return [];
  const rows = [
    ...elements(text, 'CommandItem', () => true),
    ...elements(text, null, (open) => /\brole="option"/.test(open) && !open.startsWith('<CommandItem')),
  ].sort((a, b) => a.start - b.start);
  const lists = [
    ...elements(text, 'CommandList', () => true),
    ...elements(text, null, (open) => /\brole="listbox"/.test(open)),
  ];
  const isFree = (row: Span) =>
    [...names].some((name) => usesName(name).test(text.slice(row.start, row.end)) && !shadowed(text, row.start, name));
  const trailing: Trailing = [];
  for (const row of rows) {
    if (!isFree(row)) continue;
    const list = lists
      .filter((l) => l.start < row.start && l.end >= row.end)
      .sort((a, b) => b.start - a.start)[0] ?? { start: 0, end: text.length };
    trailing.push(rows.filter((other) => other.start >= row.end && other.end <= list.end && !isFree(other)).length);
  }
  return trailing;
}

/* ─── the census ─── */

// Keys are relative to this file, which Vite shortens to the nearest form
// (`../widgets/…` for this package's own sources).
const SOURCES = import.meta.glob(
  [
    '../../../*/src/**/*.tsx',
    '../../../../apps/*/src/**/*.tsx',
    '!**/node_modules/**',
    '!**/dist/**',
    '!**/__tests__/**',
    '!**/*.test.tsx',
    '!**/*.spec.tsx',
    '!**/*.stories.tsx',
  ],
  { query: '?raw', import: 'default', eager: true },
);

/** This file's directory, relative to `ui/`. */
const HERE_IN_UI = ['packages', 'fields', 'src', '__tests__'];

/** A glob key as its `ui/`-relative path. */
function uiPath(key: string): string {
  const segments = [...HERE_IN_UI];
  for (const part of key.split('/')) {
    if (part === '..') {
      if (segments.length === 0) throw new Error(`glob key leaves the ui tree: ${key}`);
      segments.pop();
    } else if (part !== '.') segments.push(part);
  }
  return segments.join('/');
}

/** The raw source of a `ui/`-relative path the glob read. */
function sourceAt(path: string): string {
  const key = Object.keys(SOURCES).find((k) => uiPath(k) === path);
  if (key === undefined) throw new Error(`not read: ${path}`);
  return SOURCES[key];
}

const census = new Map<string, Trailing>();
for (const [key, source] of Object.entries(SOURCES)) {
  const trailing = freeTextRows(source);
  if (trailing.length > 0) census.set(uiPath(key), trailing);
}

describe('free-text rows: the census (objectstack#39560)', () => {
  it('reads the tree: both roots, hundreds of sources', () => {
    const paths = Object.keys(SOURCES).map(uiPath);
    expect(paths.length).toBeGreaterThan(500);
    expect(paths).toContain('packages/fields/src/widgets/RegistryRefField.tsx');
    expect(paths.some((path) => path.startsWith('apps/'))).toBe(true);
  });

  it('every combobox that offers a free-text row is listed, and every listed one still offers it', () => {
    expect([...census.keys()].sort()).toEqual(Object.keys(SITES).sort());
  });

  it.each(Object.entries(SITES).filter(([, site]) => site === 'last'))(
    '%s draws its free-text row after every listed option',
    (path) => {
      expect(census.get(path)).toBeDefined();
      expect(census.get(path)!.every((after) => after === 0)).toBe(true);
    },
  );

  it.each(
    Object.entries(SITES).flatMap(([path, site]) =>
      typeof site === 'object' && 'exception' in site ? [[path, site.exception] as const] : [],
    ),
  )('%s leads with its free-text row by a named exception, and its source states the ruled reason', (path, exception) => {
    expect(exception.ruling).toMatch(/ruling record \d+/);
    expect(census.get(path)).toBeDefined();
    expect(census.get(path)!.every((after) => after > 0)).toBe(true);
    expect(sourceAt(path)).toContain(exception.reason);
  });

  it.each(
    Object.entries(SITES).flatMap(([path, site]) =>
      typeof site === 'object' && 'trailing' in site ? [[path, site.trailing, site.why] as const] : [],
    ),
  )('%s keeps exactly %i fixed row(s) after its free-text rows: %s', (path, trailing) => {
    expect(census.get(path)).toBeDefined();
    expect(census.get(path)!.every((after) => after === trailing)).toBe(true);
  });
});

/* ─── the detector's own cases ─── */

describe('free-text rows: what the detector sees', () => {
  const picker = (rowsJsx: string) => `
    const [search, setSearch] = React.useState('');
    const trimmed = search.trim();
    return (
      <Command>
        <CommandInput value={search} onValueChange={(next) => setSearch(next)} />
        <CommandList>
          ${rowsJsx}
        </CommandList>
      </Command>
    );`;
  const listed = `{options.map((option) => (
            <CommandItem key={option.value} onSelect={() => commit(option.value)}>{option.label}</CommandItem>
          ))}`;
  const typed = `<CommandItem value={\`typed:\${trimmed}\`} onSelect={() => commit(trimmed)}>Use {trimmed}</CommandItem>`;

  it('a free-text row before the listed options has them after it', () => {
    expect(freeTextRows(picker(`${typed}\n${listed}`))).toEqual([1]);
  });

  it('a free-text row after the listed options is LAST', () => {
    expect(freeTextRows(picker(`${listed}\n${typed}`))).toEqual([0]);
  });

  it('a list with no free-text row offers none, and a commented-out one does not count', () => {
    expect(freeTextRows(picker(listed))).toEqual([]);
    expect(freeTextRows(picker(`{/* ${typed} */}\n${listed}`))).toEqual([]);
  });

  it('a row whose `.map` callback rebinds the name is not a free-text row', () => {
    const rebinding = `{hits.map((search) => (
            <CommandItem key={search.id} onSelect={() => open(search)}>{search.title}</CommandItem>
          ))}`;
    expect(freeTextRows(picker(rebinding))).toEqual([]);
  });

  it('an `<input role="combobox">` list with a leading "Add" `<li role="option">` has the options after it', () => {
    const source = `
      const addText = query.trim() ? query.trim() : null;
      return (
        <>
          <input role="combobox" value={query} onChange={(e) => setQuery(e.target.value)} />
          <ul role="listbox">
            {addText !== null ? <li role="option" onClick={() => onAdd(addText)}>Add {addText}</li> : null}
            {shown.map((o) => <li key={o.value} role="option" onClick={() => onPick(o.value)}>{o.label}</li>)}
          </ul>
        </>
      );`;
    expect(freeTextRows(source)).toEqual([1]);
  });
});
