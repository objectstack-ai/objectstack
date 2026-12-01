// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `view` is lists only since protocol 19 (ADR-0159 D7): the container's `form`
 * and `formViews` slots and the `viewKind: 'form'` item are tombstones, and a
 * form is a `form` item (`defineForm`). The refusals, the prescriptions and the
 * conversion have their own pins beside this file (`retired-view-form-doors.testkit.ts`
 * and the suites that read it). This one is the tree-scoped absence leg: nothing
 * an author copies from still writes a form into a `view`.
 *
 * What is judged is the AUTHORING SHAPE, three arms:
 *
 *   A. `formViews` in key position (TS / JS / JSON / YAML);
 *   B. the item kind, `viewKind: 'form'` (and YAML's bare `viewKind: form`);
 *   C. a `defineView({ … })` container whose own braces hold a `form` member,
 *      written `form: …` or shorthand.
 *
 * Inline code spans are prose and are not judged, so a page may still SAY that
 * `formViews` was removed; a fenced block, a comment inside one and a file of
 * metadata are judged.
 *
 * The population is every place an author copies from, inside the radius
 * `scripts/cross-package-test-inputs.mjs` declares for this package:
 *
 *   - `skills/`, `content/` and `scripts/`, whole;
 *   - `examples/`: the non-code files and each app's `src/` tree;
 *   - `packages/`: what a package TEACHES — its Markdown and YAML.
 *
 * A package's code and JSON are not judged, and that is the bound, stated:
 * typed authoring there is refused by `tsc` at the tombstone (the input type of
 * each retired slot is `never`), and what names the shapes untyped is the
 * reader of rows stored before protocol 19 (ADR-0159 D6 rule 10, D7's
 * conversion and ceremony) with the tests and fixtures that feed it. Spelling
 * the shapes is that code's job for as long as such a row can exist, so its
 * presence is no resurrection and this walk does not ask for its absence.
 *
 * Also outside what the walk sees: a container literal that is not wrapped in
 * `defineView(` (a bare `views: [{ object, form }]`), a member assembled by
 * spread or a computed key, and a container in JSON or YAML that holds `form`
 * alone (the key is too common to judge without the wrapper; `formViews` and
 * the item kind are judged there).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { listRepoWalkFiles } from '../../scripts/lib/repo-walk-testkit';

const SPEC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(SPEC_ROOT, '../..');

const WALK_ROOTS = ['packages', 'examples', 'skills', 'content', 'scripts'];
const SCANNED_EXT = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json', '.md', '.mdx', '.yaml', '.yml']);
const EXAMPLES_EXT = new Set(['.json', '.md', '.mdx', '.yaml', '.yml']);
const EXAMPLE_APP_SRC_TS = /^examples\/[^/]+\/src\/.+\.ts$/;
/** What a package teaches. Its code and JSON are the bound the header states. */
const PACKAGES_EXT = new Set(['.md', '.mdx', '.yaml', '.yml']);
/** Where a bare YAML scalar can be the item kind. */
const YAML_BEARING_EXT = new Set(['.yaml', '.yml', '.md', '.mdx']);
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.turbo', '.cache', '.objectstack', 'coverage', '.next', '.source']);

type Arm = 'formViews' | "viewKind: 'form'" | 'defineView({ form })';

/** A. `formViews` as a key. The lookbehind keeps a member READ (`x.formViews ? a : b`) out. */
const FORM_VIEWS_KEY = /(?<![.\w$])["']?formViews["']?\s*:/;
/** B. The item kind, quoted. */
const VIEW_KIND_FORM = /(?<![.\w$])["']?viewKind["']?\s*:\s*["']form["']/;
/** B, YAML: the bare scalar, alone to the end of its line. */
const VIEW_KIND_FORM_YAML = /^[ \t-]*viewKind:[ \t]*form[ \t]*(?:#.*)?$/m;

/** The index of the quote that closes the string opened at `open`; a `'` / `"` string ends with its line. */
function closeQuote(text: string, open: number): number {
  const quote = text[open]!;
  for (let i = open + 1; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === '\\') i += 1;
    else if (c === quote) return i;
    else if (c === '\n' && quote !== '`') return i;
  }
  return text.length;
}

/**
 * C. Does any `defineView({ … })` hold a `form` member in its OWN braces?
 * A small scanner, not a parser: it tracks bracket depth, skips strings and
 * comments, and reads a word only where a key of the container itself can
 * stand: `keyPosition` is true after the container's opening brace and after a
 * comma at depth 1, and nowhere else. A `form` nested deeper belongs to
 * something else.
 */
function containerAuthorsForm(text: string): boolean {
  const call = /\bdefineView\s*\(\s*\{/g;
  const word = /[A-Za-z_$][\w$]*/y;
  for (let m = call.exec(text); m; m = call.exec(text)) {
    let depth = 1;
    let keyPosition = true;
    for (let i = call.lastIndex; i < text.length && depth > 0; i += 1) {
      const c = text[i]!;
      if (/\s/.test(c)) continue;
      if (c === '/' && text[i + 1] === '/') {
        const eol = text.indexOf('\n', i);
        i = eol === -1 ? text.length : eol;
        continue;
      }
      if (c === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        i = end === -1 ? text.length : end + 1;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        const end = closeQuote(text, i);
        const quotedKey = keyPosition && text.slice(i + 1, end) === 'form';
        if (quotedKey && /^\s*:/.test(text.slice(end + 1, end + 40))) return true;
        i = end;
        keyPosition = false;
        continue;
      }
      if (c === '{' || c === '[' || c === '(') {
        depth += 1;
        keyPosition = false;
        continue;
      }
      if (c === '}' || c === ']' || c === ')') {
        depth -= 1;
        keyPosition = false;
        continue;
      }
      if (c === ',') {
        keyPosition = depth === 1;
        continue;
      }
      if (keyPosition) {
        word.lastIndex = i;
        const key = word.exec(text)?.[0];
        if (key !== undefined) {
          if (key === 'form' && /^\s*[:,}]/.test(text.slice(i + key.length, i + key.length + 40))) return true;
          i += key.length - 1;
        }
      }
      keyPosition = false;
    }
  }
  return false;
}

/** Inline code spans are prose; newline-bounded, so a fenced example is still judged. */
const stripInlineCode = (text: string): string => text.replace(/`[^`\n]*`/g, '');

/** The arms a file's text authors. `ext` decides whether a bare YAML scalar can be the kind. */
function judge(text: string, ext: string): Arm[] {
  const judged = stripInlineCode(text);
  const arms: Arm[] = [];
  if (FORM_VIEWS_KEY.test(judged)) arms.push('formViews');
  if (VIEW_KIND_FORM.test(judged) || (YAML_BEARING_EXT.has(ext) && VIEW_KIND_FORM_YAML.test(judged))) {
    arms.push("viewKind: 'form'");
  }
  if (containerAuthorsForm(judged)) arms.push('defineView({ form })');
  return arms;
}

/** Whether the walk judges this file at all: the population the header states. */
function inPopulation(rel: string, ext: string): boolean {
  if (rel.startsWith('examples/')) return EXAMPLES_EXT.has(ext) || EXAMPLE_APP_SRC_TS.test(rel);
  if (rel.startsWith('packages/')) return PACKAGES_EXT.has(ext);
  return SCANNED_EXT.has(ext);
}

/**
 * Structural exclusions, each with its reason. ⛔ NOT an allowlist file
 * (`spec-property-retirement` §4): an entry is here because spelling the
 * retired shape is its JOB, never because it has not been cleaned up yet.
 */
const EXCLUDED_PREFIXES = [
  // Release-owned prose records the removal; never edited by a code PR.
  'content/docs/releases/',
];
/**
 * Excused from arms A and C only, and still judged on the item kind. Each
 * entry READS the pre-19 container as its input, so it has to spell the slots
 * it looks for; nothing has the job of teaching a `form` view item.
 */
const READS_THE_OLD_CONTAINER = new Set([
  // ADR-0017's reporter: scans `defineView` containers and looks for their `formViews` block.
  'scripts/codemod/view-to-viewitem.mjs',
]);
const TSUP_BUNDLED_CONFIG = /\.bundled_[^./]+\.mjs$/;

const readIfPresent = (full: string): string | undefined => {
  try {
    return fs.readFileSync(full, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    return undefined;
  }
};

describe('view is lists only — the retired form slots are authored nowhere an author copies from', () => {
  it('the matcher recognises each authoring arm and ignores its neighbours (anti-vacuity)', () => {
    // A — `formViews` as a key.
    expect(judge("defineView({ object: 'task', listViews: {}, formViews: { edit: {} } })", '.ts')).toEqual(['formViews']);
    expect(judge('{ "object": "task", "formViews": { "edit": {} } }', '.json')).toEqual(['formViews']);
    expect(judge('object: task\nformViews:\n  edit:\n    type: simple\n', '.yaml')).toEqual(['formViews']);
    // B — the item kind, in each spelling.
    expect(judge("defineViewItem({ name: 'task.edit', object: 'task', viewKind: 'form', config: {} })", '.ts')).toEqual(["viewKind: 'form'"]);
    expect(judge('{ "name": "task.edit", "viewKind": "form" }', '.json')).toEqual(["viewKind: 'form'"]);
    expect(judge('- name: task.edit\n  viewKind: form\n  config: {}\n', '.yaml')).toEqual(["viewKind: 'form'"]);
    expect(judge('Prose.\n\n```yaml\nviewKind: form  # the record form\n```\n', '.mdx')).toEqual(["viewKind: 'form'"]);
    // C — a container's own `form` member: keyed, quoted, shorthand, and inside a fenced comment.
    expect(judge("defineView({\n  object: 'task',\n  list: { type: 'grid' },\n  form: { sections: [] },\n})", '.ts')).toEqual(['defineView({ form })']);
    expect(judge('defineView({ "object": "task", "form": {} })', '.ts')).toEqual(['defineView({ form })']);
    expect(judge('const v = defineView({ object, list, form });', '.ts')).toEqual(['defineView({ form })']);
    expect(judge('```ts\n// A view is authored with defineView({ list, form }); both are nested.\n```\n', '.mdx')).toEqual(['defineView({ form })']);

    // Neighbours that must NOT match.
    expect(judge("defineView({ object: 'task', list: { type: 'grid' }, listViews: { mine: { type: 'grid' } } })", '.ts')).toEqual([]);
    expect(judge("defineViewItem({ name: 'task.all', object: 'task', viewKind: 'list', config: {} })", '.ts')).toEqual([]);
    expect(judge("defineForm({ name: 'task.edit', object: 'task', sections: [] })", '.ts')).toEqual([]);
    // Prose: an inline span says what was removed.
    expect(judge('`formViews: { … }` and `viewKind: \'form\'` were removed in protocol 19; `defineView({ list, form })` is refused.', '.mdx')).toEqual([]);
    // A `form` that is not the container's own member: nested deeper, or a value.
    expect(judge("defineView({ object: 'task', list: { rowActions: [{ form: 'task.edit' }] } })", '.ts')).toEqual([]);
    expect(judge("defineView({ object: 'task', list: { type: form } })", '.ts')).toEqual([]);
    expect(judge("defineView({ object: 'task', list: { type: 'grid', form: 'task.edit' } })", '.ts')).toEqual([]);
    expect(judge("defineView({ object: 'task', list: {} }); const form = defineForm({ form: 1 });", '.ts')).toEqual([]);
    // A line comment, a block comment and a string inside a container are not members.
    expect(judge("defineView({\n  object: 'task', // was: list, form, listViews\n  list: {},\n})", '.ts')).toEqual([]);
    expect(judge("defineView({\n  object: 'task', /* gone, form: a form item now */\n  list: {},\n})", '.ts')).toEqual([]);
    expect(judge("defineView({ object: 'task', description: 'list, form: both once', list: {} })", '.ts')).toEqual([]);
    // A member READ is not an authoring; neither is a bare scalar in code.
    expect(judge('const forms = view.formViews ? view.formViews : {};', '.ts')).toEqual([]);
    expect(judge('const item = { viewKind: form };', '.ts')).toEqual([]);
    // The kit's own spellings of the tombstones.
    expect(judge("'ui/View:formViews [RETIRED]',", '.json')).toEqual([]);
    expect(judge("export const entry = 'ui/View:formViews';", '.ts')).toEqual([]);
  });

  it('the population is the authoring surfaces, and a package contributes what it teaches', () => {
    expect(inPopulation('skills/objectstack-ui/rules/list-views.md', '.md')).toBe(true);
    expect(inPopulation('content/docs/concepts/architecture.mdx', '.mdx')).toBe(true);
    expect(inPopulation('scripts/codemod/view-to-viewitem.mjs', '.mjs')).toBe(true);
    expect(inPopulation('examples/app-crm/src/views/lead.view.ts', '.ts')).toBe(true);
    expect(inPopulation('examples/app-crm/README.md', '.md')).toBe(true);
    expect(inPopulation('packages/cli/README.md', '.md')).toBe(true);
    // An example's code outside its `src/` tree is judged by its own `tsc`, as the radius declares.
    // Joined, never one quoted path: the radius gate reads a quoted repo path as a file this suite
    // reads, and no declared glob covers an example's test (the declaration says why).
    expect(inPopulation(['examples', 'app-crm', 'test', 'smoke.test.ts'].join('/'), '.ts')).toBe(false);
    // A package's code and JSON: the bound the header states.
    expect(inPopulation('packages/metadata/src/plugin.ts', '.ts')).toBe(false);
    expect(inPopulation('packages/rest/src/form-old-shape-before.json', '.json')).toBe(false);
  });

  it('no file inside the population still authors a form into a `view`', () => {
    const offenders: string[] = [];
    let visited = 0;
    let mentioning = 0;
    const skipDir = (name: string) => SKIPPED_DIRS.has(name) || name.startsWith('.');
    for (const root of WALK_ROOTS) {
      for (const full of listRepoWalkFiles(path.join(REPO_ROOT, root), { skipDir })) {
        const rel = path.relative(REPO_ROOT, full).split(path.sep).join('/');
        const name = path.basename(full);
        const ext = path.extname(name);
        if (!inPopulation(rel, ext)) continue;
        if (name === 'CHANGELOG.md') continue; // release prose records the removal
        if (EXCLUDED_PREFIXES.some((p) => rel.startsWith(p))) continue;
        if (TSUP_BUNDLED_CONFIG.test(name)) continue;
        visited += 1;
        const text = readIfPresent(full);
        if (text === undefined) continue;
        if (text.includes('formViews') || text.includes('viewKind')) mentioning += 1;
        let arms = judge(text, ext);
        if (READS_THE_OLD_CONTAINER.has(rel)) arms = arms.filter((arm) => arm === "viewKind: 'form'");
        if (arms.length > 0) offenders.push(`${rel} [${arms.join(' + ')}]`);
      }
    }
    // Anti-vacuity: the walk covered the population, and files that name the
    // shapes at all (in prose, mostly) were really judged.
    expect(visited).toBeGreaterThan(1000);
    expect(mentioning).toBeGreaterThan(5);
    expect(
      offenders,
      'a form authored into a `view` is refused since protocol 19 (ADR-0159 D7) — write a `form` item (`defineForm`), and say so wherever this teaches',
    ).toEqual([]);
  });
});
