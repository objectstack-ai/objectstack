#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * changed-code -- which changed files change CODE that another package reads (#44100).
 *
 *   node scripts/ci/changed-code.mjs --turbo-head --base <sha> --packages <turbo-ls.json> --own <file>
 *   node scripts/ci/changed-code.mjs --add-own <file> --into <turbo-ls.json>
 *   node scripts/ci/changed-code.mjs --ui-consumers --base <sha> [--github-output <file>]
 *   node scripts/ci/changed-code.mjs --explain --base <sha>
 *   node scripts/ci/changed-code.mjs --self-test
 *
 * ## The rule
 *
 * A dependent reads a package's built output. Two kinds of change are not in it:
 *
 *   test      a `*.test.*` file, unless another package's code names it (a
 *             helper that another package imports is not a test file here);
 *   comment   a `.ts` / `.js` family source whose two versions are the same
 *             once ordinary comments are taken out.
 *
 * Such a file reaches its OWN package, whose tests may read their own sources,
 * and every scan that declares it (check-cross-package-test-inputs.mjs, which
 * is always handed the full changed-file list). It does not reach the
 * packages that depend on its package. Every other change is `code`.
 *
 * WHEN IN DOUBT, `code`. An added, deleted or re-moded source, a `.tsx` or
 * `.jsx` file (no parser here reads them), a version that does not parse, and
 * a comment some tool obeys are all code. So is every changed file when git
 * cannot answer: the command exits non-zero and its caller runs what it ran
 * before this rule.
 *
 * ## Who asks
 *
 *   select-shard-packages.sh           Test Core's package set (`OS_SHARD_NARROW`)
 *   ui/scripts/select-affected-tests.mjs   Test UI's files (`classifyDiff`)
 *   ci.yml's `filter` job              whether `ui_consumers` starts the ui jobs
 *
 * ⛔ Pull requests only, for Test Core and `ui_consumers`. The push run on `main`
 * and the scheduled full run are the net under this rule, the merge queue's own
 * selection is #43502's, and lint.yml's type check needs the whole affected set.
 *
 * Node builtins and dependency-free siblings only: the `filter` job installs nothing.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';
import { scanSource, stripComments } from '../js-comment-mask.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The two workflows the self-test reads the wiring from: who narrows, and who must not. */
const CI_WORKFLOW = '.github/workflows/ci.yml';
const LINT_WORKFLOW = '.github/workflows/lint.yml';

/** A test file, by the name vitest's projects include it under. */
export const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
/** A source whose comments this file can take out AND whose syntax it can check. */
const COMMENTED_SOURCE = /\.[cm]?[jt]s$/;

/**
 * JSDoc tags that only document. Any other `@word` in a comment may be an
 * instruction to a tool (`@ts-expect-error`, `@vitest-environment`, `@jsx`,
 * `@vite-ignore`, `@license`, `@internal`), so a comment holding one is code.
 */
const DOC_TAGS = new Set([
  'arg', 'author', 'callback', 'category', 'default', 'defaultValue', 'deprecated', 'description', 'enum', 'example',
  'file', 'fileoverview', 'fires', 'inheritDoc', 'link', 'linkcode', 'linkplain', 'module', 'note', 'packageDocumentation',
  'param', 'private', 'prop', 'property', 'protected', 'public', 'readonly', 'remarks', 'return', 'returns', 'see', 'since',
  'summary', 'template', 'throws', 'todo', 'type', 'typedef', 'typeParam', 'version',
]);

/** Instructions that carry no `@`: linters, coverage, bundlers, source maps, pure marks, `/// <reference`, `/*!`, `#!`. */
const TOOL_COMMENT = new RegExp(
  [
    String.raw`^#!`,
    String.raw`^\/\*!`,
    String.raw`^\/\/\/\s*<`,
    String.raw`^\/\*\s*(?:globals?|exported)\b`,
    String.raw`\b(?:eslint|oxlint|biome|tslint|jshint|prettier)\b`,
    String.raw`\b(?:istanbul|c8|v8)\s+ignore\b`,
    String.raw`\bnode:coverage\b`,
    String.raw`\b(?:webpack|turbopack)[A-Z]`,
    String.raw`\bsource(?:Mapping)?URL\b`,
    String.raw`[@#]__[A-Z_]+__`,
  ].join('|'),
);

/** Does some tool obey this comment? `text` is one comment span, delimiters included. */
export function isObeyedComment(text) {
  if (TOOL_COMMENT.test(text)) return true;
  // `@scope/name` is a package and `someone@host` an address; neither is a tag.
  for (const m of text.matchAll(/(?<![\w.-])@([A-Za-z][\w-]*)(?!\/|[\w-])/g)) if (!DOC_TAGS.has(m[1])) return true;
  return false;
}

/**
 * `source` with every ordinary comment taken out. A run of white space and
 * comments outside a literal becomes one space, or one newline when it holds
 * a line break (a line break can end a statement). Comments a tool obeys and
 * everything inside a string, template or regex stay byte for byte.
 */
export function codeText(source) {
  const { comment, literal } = scanSource(source);
  let out = '';
  let gap = '';
  const widen = (text) => {
    gap = gap === '\n' || /[\n\r\u2028\u2029]/.test(text) ? '\n' : ' ';
  };
  const emit = (text) => {
    if (out) out += gap;
    gap = '';
    out += text;
  };
  for (let k = 0; k < source.length; ) {
    if (comment[k]) {
      let end = k;
      while (end < source.length && comment[end]) end += 1;
      const text = source.slice(k, end);
      if (isObeyedComment(text)) emit(text);
      else widen(text);
      k = end;
      continue;
    }
    if (!literal[k] && /\s/.test(source[k])) widen(source[k]);
    else emit(source[k]);
    k += 1;
  }
  return out;
}

/** Does `source` parse as TypeScript? Node's own parser; a node without one answers no, which is "code". */
export function parses(source) {
  if (typeof nodeModule.stripTypeScriptTypes !== 'function') return false;
  const warn = process.emitWarning;
  process.emitWarning = () => {}; // its "experimental" notice, once per process
  try {
    nodeModule.stripTypeScriptTypes(source.replace(/^#!.*/, ''), { mode: 'transform' });
    return true;
  } catch {
    return false;
  } finally {
    process.emitWarning = warn;
  }
}

/**
 * Are the two versions the same code? Both must parse, and so must what is
 * left without the comments: a comment scan that took code for a comment would
 * have to leave a valid program behind to be believed.
 */
export function sameCode(before, after) {
  const code = codeText(after);
  return codeText(before) === code && parses(before) && parses(after) && parses(code);
}

const git = (root, args, options = {}) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], ...options });

/** `git grep -l` over the working tree: the tracked files that hold `text`. */
function filesNaming(root, text, pathspecs) {
  try {
    return git(root, ['grep', '-lzF', '-e', text, '--', ...pathspecs]).split('\0').filter(Boolean);
  } catch (error) {
    if (error?.status === 1) return []; // no match; anything else is a failure
    throw error;
  }
}

const CODE_FILE = /\.[cm]?[jt]sx?$/;

/** Those of `files` whose code, comments apart, holds `text`. */
const namedInCode = (root, files, text) =>
  files.filter((f) => CODE_FILE.test(f) && stripComments(readFileSync(path.join(root, f), 'utf8')).includes(text));

/** What every stem of a `TEST_FILE` ends with. */
const STEM_END = '.test';

/**
 * For every stem of `stems` (`TEST_FILE` names without their extension): the
 * files whose code, comments apart, holds it, in `git grep`'s order. One grep
 * and one read of each file for the whole diff: a grep per test file made a
 * change to every `ui/` file header cost 15 minutes in each job that asks.
 */
function stemsNamedInCode(root, stems) {
  const users = new Map(stems.map((stem) => [stem, []]));
  if (users.size === 0) return users;
  const longest = Math.max(...stems.map((stem) => stem.length));
  for (const file of filesNaming(root, STEM_END, ['packages', 'apps', 'examples', 'ui'])) {
    if (!CODE_FILE.test(file)) continue;
    const code = stripComments(readFileSync(path.join(root, file), 'utf8'));
    const held = new Set();
    for (let at = code.indexOf(STEM_END); at >= 0; at = code.indexOf(STEM_END, at + 1)) {
      const end = at + STEM_END.length;
      for (let start = at; start >= 0 && end - start <= longest; start -= 1) {
        const text = code.slice(start, end);
        if (users.has(text)) held.add(text);
      }
    }
    for (const stem of held) users.get(stem).push(file);
  }
  return users;
}

/** The text of every blob of `shas`, read through one `git cat-file --batch`. */
function blobTexts(root, shas) {
  const texts = new Map();
  if (shas.length === 0) return texts;
  const out = git(root, ['cat-file', '--batch'], { input: `${shas.join('\n')}\n`, encoding: null, maxBuffer: 1024 * 1024 * 1024 });
  let at = 0;
  for (const sha of shas) {
    const lineEnd = out.indexOf(10, at);
    const header = out.toString('utf8', at, lineEnd);
    const size = / blob (\d+)$/.exec(header)?.[1];
    if (size === undefined) throw new Error(`git cat-file could not read ${sha}: ${header}`);
    at = lineEnd + 1 + Number(size);
    texts.set(sha, out.toString('utf8', lineEnd + 1, at));
    at += 1;
  }
  return texts;
}

/**
 * In a CI clone (`scripts/ci/fetch-history.sh`, `--filter=blob:none`) the base
 * side of a diff is not there, and `cat-file` fetches each blob it misses in a
 * request of its own. `git diff` asks for all it misses in one, so it goes
 * first; its output is not read. In a complete clone it only costs the diff.
 */
function fetchDiffBlobs(root, base, head) {
  git(root, ['diff', '--numstat', '--no-renames', base, head]);
}

/** The nearest directory above `file` that holds a tracked manifest, or null for a file only the root owns. */
function manifestDir(file, manifests) {
  for (let dir = path.posix.dirname(file); dir !== '.'; dir = path.posix.dirname(dir)) if (manifests.has(`${dir}/package.json`)) return dir;
  return null;
}

/**
 * Every file changed between `base` and `head`, with what it changes.
 *
 * @param {{ root?: string, base: string, head?: string }} input  `head` is the checked-out commit
 * @returns {Array<{ path: string, kind: 'code' | 'comment' | 'test', why: string, mode: string, sha: string }>}
 *   repository-relative; `mode` and `sha` are the head side's (zeroes when deleted)
 */
export function classifyDiff({ root = REPO_ROOT, base, head = 'HEAD' }) {
  const fields = git(root, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', base, head]).split('\0');
  const manifests = new Set(git(root, ['ls-files', '-z', '--', '*package.json']).split('\0'));
  const changes = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [oldMode, mode, oldSha, sha, status] = fields[i].replace(/^:/, '').split(' ');
    const file = fields[i + 1];
    changes.push({ file, dir: manifestDir(file, manifests), oldMode, mode, oldSha, sha, status });
  }
  const stemOf = (file) => path.posix.basename(file).replace(CODE_FILE, '');
  const comparable = ({ file, dir, oldMode, mode, status }) =>
    dir !== null && !TEST_FILE.test(file) && COMMENTED_SOURCE.test(file) && status === 'M' && oldMode === mode && mode.startsWith('100');
  const naming = stemsNamedInCode(root, [...new Set(changes.filter((c) => c.dir && TEST_FILE.test(c.file)).map((c) => stemOf(c.file)))]);
  if (changes.some(comparable)) fetchDiffBlobs(root, base, head);
  const texts = blobTexts(root, [...new Set(changes.filter(comparable).flatMap((c) => [c.oldSha, c.sha]))]);
  const files = [];
  for (const change of changes) {
    const { file, dir, mode, sha } = change;
    const judge = () => {
      if (!dir) return ['code', 'outside every package'];
      if (TEST_FILE.test(file)) {
        const users = naming.get(stemOf(file)).filter((f) => !f.startsWith(`${dir}/`));
        return users.length > 0 ? ['code', `a test file, but ${users[0]} names it`] : ['test', 'a test file'];
      }
      if (!COMMENTED_SOURCE.test(file)) return ['code', 'not a source whose comments can be told apart'];
      if (!comparable(change)) return ['code', 'added, deleted or its mode changed'];
      return sameCode(texts.get(change.oldSha), texts.get(sha)) ? ['comment', 'only comments changed'] : ['code', 'its code changed'];
    };
    const [kind, why] = judge();
    files.push({ path: file, kind, why, mode, sha });
  }
  return files;
}

/** The package of a `turbo ls` list that holds `file`: the longest directory above it. */
const packageOf = (file, items) =>
  items.filter((item) => file.startsWith(`${item.path}/`)).sort((a, b) => b.path.length - a.path.length)[0] ?? null;

const packageItems = (file) => {
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(doc?.packages?.items)) throw new Error(`${file} is not a \`turbo ls --output=json\` payload`);
  return doc;
};

const report = (files) => files.map((f) => `  ${f.kind.padEnd(7)} ${f.path}  (${f.why})`).join('\n');

/**
 * Test Core, first half. turbo stays the one reader of the package graph: this
 * writes a commit that holds the base plus the CODE changes alone, and
 * `turbo ls --affected` diffs base to that commit. The packages holding the
 * other files are left in `own`, for `addOwn` to add after turbo answered.
 *
 * @returns {string} the commit, or `''` when every file is code and there is nothing to narrow
 */
export function turboHead({ root = REPO_ROOT, base, packages, own, log = console.error }) {
  const { items } = packageItems(packages).packages;
  const files = classifyDiff({ root, base }).map((f) => ({ ...f, owner: packageOf(f.path, items) }));
  const narrow = files.filter((f) => f.kind !== 'code' && f.owner);
  if (narrow.length === 0) {
    log(`Every one of the ${files.length} changed file(s) counts for the packages that depend on it (#44100).`);
    return '';
  }
  log(`${narrow.length} of ${files.length} changed file(s) reach only their own package and the scans that declare them (#44100):\n${report(narrow)}`);
  const scratch = mkdtempSync(path.join(tmpdir(), 'os-changed-code-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(scratch, 'index') };
    git(root, ['read-tree', base], { env });
    const rows = files.filter((f) => !narrow.includes(f)).map((f) => `${f.mode} ${f.sha}\t${f.path}\0`);
    git(root, ['update-index', '-z', '--index-info'], { env, input: rows.join('') });
    const tree = git(root, ['write-tree'], { env }).trim();
    const identity = ['-c', 'user.name=changed-code', '-c', 'user.email=changed-code@example.invalid', '-c', 'commit.gpgsign=false'];
    const commit = git(root, [...identity, 'commit-tree', tree, '-p', base, '-m', 'the code changes alone']).trim();
    const owners = new Map(narrow.map((f) => [f.owner.name, { name: f.owner.name, path: f.owner.path }]));
    writeFileSync(own, JSON.stringify([...owners.values()]));
    return commit;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Test Core, second half: the packages `turboHead` left, added to turbo's answer. */
export function addOwn({ own, into, log = console.log }) {
  const doc = packageItems(into);
  const present = new Set(doc.packages.items.map((item) => item.name));
  const added = JSON.parse(readFileSync(own, 'utf8')).filter((item) => !present.has(item.name));
  doc.packages.items.push(...added);
  doc.packages.count = doc.packages.items.length;
  writeFileSync(into, JSON.stringify(doc));
  log(`Packages whose own tests or comments changed, added without their dependents: ${added.map((i) => i.name).join(', ') || '(all selected already)'}.`);
}

/**
 * Does something under `ui/` read `file` as TEXT? A ui module whose code names
 * it, or a ui test that lists or walks a directory above it. Importing it is no such
 * read: a comment changes nothing an import sees.
 */
async function uiReader(root, file, listings) {
  const name = path.posix.basename(file);
  const byName = namedInCode(root, filesNaming(root, name, ['ui']), name)[0];
  if (byName) return byName;
  return (await listings()).find(({ dirs }) => dirs.some((dir) => file.startsWith(`${dir}/`)))?.test ?? null;
}

/** `*.spec.*` too: vitest's projects take only `*.test.*`, and a reader under either name is a reader. */
const UI_READER = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/**
 * Every ui test that lists or walks a directory outside `ui/`, read by the
 * walker the cross-package gate uses, in all three places it puts one: named in
 * the listing call (`dirs`), bound to a name first (`files`, and only the disk
 * says it is a directory), or handed to a function that descends
 * (`walkRoots`, which the walker fills for a path that leaves the PACKAGE, so
 * the depth is counted from `ui/`).
 */
async function uiListings(root) {
  const { scanPathExpressions } = await import('../check-cross-package-test-inputs.mjs');
  const outside = (dir) => dir && !dir.startsWith('.') && !dir.startsWith('/') && dir !== 'ui' && !dir.startsWith('ui/');
  const isDirectory = (dir) => statSync(path.join(root, dir), { throwIfNoEntry: false })?.isDirectory() ?? false;
  return git(root, ['ls-files', '-z', '--', 'ui'])
    .split('\0')
    .filter((f) => UI_READER.test(f))
    .map((test) => {
      const segs = test.split('/');
      const scan = scanPathExpressions(readFileSync(path.join(root, test), 'utf8'), segs.length - 2, segs, null);
      const named = new Set([...scan.dirs, ...scan.files, ...scan.walkRoots]);
      return { test, dirs: [...named].filter((dir) => outside(dir) && isDirectory(dir)) };
    })
    .filter(({ dirs }) => dirs.length > 0);
}

/**
 * Do the changed files among `matched` -- the ones the `ui_consumers` filter
 * matched -- change anything the ui tree reads? `false` only when every one is
 * a comment or test change that nothing under `ui/` reads.
 */
export async function uiConsumersChanged({ root = REPO_ROOT, base, matched, log = console.log }) {
  if (!Array.isArray(matched) || matched.length === 0) throw new Error('no file list from the `ui_consumers` filter');
  const files = new Map(classifyDiff({ root, base }).map((f) => [f.path, f]));
  let listings = null;
  const rows = [];
  for (const file of matched) {
    const row = files.get(file) ?? { path: file, kind: 'code', why: 'the filter matched it and this diff does not hold it' };
    const reader = row.kind === 'code' ? null : await uiReader(root, file, () => (listings ??= uiListings(root)));
    rows.push(reader ? { ...row, kind: 'code', why: `${row.why}, and ${reader} reads it` } : row);
  }
  log(report(rows));
  return rows.some((row) => row.kind === 'code');
}

function flag(argv, name) {
  const at = argv.indexOf(name);
  return at === -1 ? '' : (argv[at + 1] ?? '');
}

async function main(argv) {
  const base = flag(argv, '--base');
  if (argv.includes('--self-test')) return selfTest();
  if (argv.includes('--turbo-head') && base && flag(argv, '--packages') && flag(argv, '--own')) {
    console.log(turboHead({ base, packages: flag(argv, '--packages'), own: flag(argv, '--own') }));
    return 0;
  }
  if (argv.includes('--add-own') && flag(argv, '--into')) {
    addOwn({ own: flag(argv, '--add-own'), into: flag(argv, '--into') });
    return 0;
  }
  if (argv.includes('--ui-consumers') && base) {
    const changed = await uiConsumersChanged({ base, matched: JSON.parse(process.env.OS_UI_CONSUMER_FILES || 'null') });
    console.log(
      changed
        ? 'The ui jobs start: a package the Console installs changed code.'
        : 'ui_consumers=false: the packages the Console installs changed only in comments and test files, and nothing under ui/ reads those (#44100).',
    );
    if (!changed && flag(argv, '--github-output')) appendFileSync(flag(argv, '--github-output'), 'ui_consumers=false\n');
    return 0;
  }
  if (argv.includes('--explain') && base) {
    console.log(report(classifyDiff({ base })));
    return 0;
  }
  console.error('usage: changed-code.mjs --turbo-head --base <sha> --packages <file> --own <file> | --add-own <file> --into <file> | --ui-consumers --base <sha> [--github-output <file>] | --explain --base <sha> | --self-test');
  return 2;
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

async function selfTest() {
  let failed = 0;
  let checks = 0;
  const check = (label, got, want) => {
    checks += 1;
    if (JSON.stringify(got) === JSON.stringify(want)) return;
    failed += 1;
    console.error(`  FAIL ${label}\n       got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  };

  // ── two versions, the same code or not ──
  const SAME = [
    ['a header comment added', 'export const a = 1;\n', '/**\n * What a is.\n * @param x nothing\n */\nexport const a = 1;\n'],
    ['a comment reworded', '// one\nconst a = 1;\n', '// two\n// three\nconst a = 1;\n'],
    ['a trailing comment', 'const a = 1;\nconst b = 2;\n', 'const a = 1; // the first\nconst b = 2;\n'],
    ['a comment that names a package', '// x\nlet a: number;\n', '// see @objectstack/spec\nlet a: number;\n'],
    ['prose beside a directive that did not move', '// x\n// @ts-expect-error y\nf(1);\n', '// z\n// @ts-expect-error y\nf(1);\n'],
    ['a comment inside `${}`', 'const a = `${ /* x */ b}`;\n', 'const a = `${ /* y */ b}`;\n'],
    ['TypeScript that emits code', 'enum E { A } // x\n', 'enum E { A } // y\n'],
  ];
  for (const [label, before, after] of SAME) check(`same code: ${label}`, sameCode(before, after), true);
  const DIFFERENT = [
    ['a value', 'const a = 1; // x\n', 'const a = 2; // x\n'],
    ['code commented out', 'f();\ng();\n', 'f();\n// g();\n'],
    ['a `//` inside a string', "const a = 'http://x';\n", "const a = 'http://y';\n"],
    ['a comment opener inside a template', 'const a = `/* x */`;\n', 'const a = `/* y */`;\n'],
    ['white space inside a template', 'const a = `x y`;\n', 'const a = `x  y`;\n'],
    ['a line break that ends a statement', 'function f() { return /* x */ 1; }\n', 'function f() { return /* x\n */ 1; }\n'],
    ['a version that does not parse', 'const a = ; // x\n', 'const a = ; // y\n'],
    ['an unterminated comment', 'const a = 1; /* x\n', 'const a = 1; /* y\n'],
    ['a directive moved to another line', '// @ts-ignore\nf(1);\ng(1);\n', 'f(1);\n// @ts-ignore\ng(1);\n'],
  ];
  for (const [label, before, after] of DIFFERENT) check(`different code: ${label}`, sameCode(before, after), false);
  const OBEYED = [
    '// @ts-expect-error wrong on purpose', '// @ts-ignore', '// @ts-nocheck', '/* eslint-disable no-console */', '// eslint-disable-next-line',
    '/** @vitest-environment jsdom */', '/* @__PURE__ */', '/*#__PURE__*/', '/// <reference types="node" />', '/** @jsxImportSource x */',
    '/* @vite-ignore */', '/* webpackChunkName: "x" */', '/* istanbul ignore next */', '/* v8 ignore start */', '//# sourceMappingURL=x.map',
    '/*! kept */', '/* global window */', '/** @internal */', '/** @license MIT */',
  ];
  for (const text of OBEYED) {
    check(`obeyed: ${text}`, isObeyedComment(text), true);
    check(`added, it is code: ${text}`, sameCode('f(1);\n', `${text}\nf(1);\n`), false);
  }
  for (const text of ['// plain', '/** @param a the {@link B} */', '// @objectstack/lint reads it', '// mail someone@example.com', '//// ruler']) {
    check(`not obeyed: ${text}`, isObeyedComment(text), false);
  }

  // ── a repository: the kinds, the commit turbo is given, the ui answer ──
  const root = mkdtempSync(path.join(tmpdir(), 'os-changed-code-selftest-'));
  try {
    const put = (files) => {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
      }
    };
    const fixtureGit = (...args) => git(root, ['-c', 'user.name=selftest', '-c', 'user.email=selftest@example.invalid', '-c', 'commit.gpgsign=false', ...args]).trim();
    const commit = () => {
      fixtureGit('add', '-A');
      fixtureGit('commit', '-q', '-m', 'x');
      return fixtureGit('rev-parse', 'HEAD');
    };
    fixtureGit('init', '-q');
    put({
      'package.json': '{}', 'tool.mjs': '// x\nf();\n',
      'packages/a/package.json': '{"name":"a"}', 'packages/a/src/i.ts': '// x\nexport const a = 1;\n', 'packages/a/src/read.ts': '// x\nexport const r = 1;\n',
      'packages/a/src/i.test.ts': 'f(1);\n', 'packages/a/src/kit.test.ts': 'export const kit = 1;\n', 'packages/a/src/v.tsx': '// x\nexport const v = 1;\n',
      'packages/a/src/gone.ts': 'f();\n',
      'packages/b/package.json': '{"name":"b"}', 'packages/b/src/b.test.ts': "import { kit } from '../../a/src/kit.test.js';\n// i.test is only prose here\n",
      'ui/package.json': '{"name":"ui"}', 'ui/t.test.ts': "readFileSync('../packages/a/src/read.ts');\n// i.ts is only prose here\n",
    });
    const base = commit();
    put({
      'tool.mjs': '// y\nf();\n',
      'packages/a/src/i.ts': '// y\nexport const a = 1;\n', 'packages/a/src/read.ts': '// y\nexport const r = 1;\n',
      // `it.test` is part of the `kit.test` that b names, so both are named; `new.test` is named in its own package alone.
      'packages/a/src/it.test.ts': 'it(1);\n',
      'packages/a/src/i.test.ts': "f('./new.test');\n", 'packages/a/src/kit.test.ts': 'export const kit = 2;\n', 'packages/a/src/v.tsx': '// y\nexport const v = 1;\n',
      'packages/a/src/new.test.ts': 'f();\n', 'packages/a/README.md': 'x\n',
    });
    rmSync(path.join(root, 'packages/a/src/gone.ts'));
    commit();
    const kinds = Object.fromEntries(classifyDiff({ root, base }).map((f) => [f.path, f.kind]));
    check('the kind of every changed file', kinds, {
      'packages/a/README.md': 'code', 'packages/a/src/gone.ts': 'code', 'packages/a/src/i.test.ts': 'test', 'packages/a/src/i.ts': 'comment',
      'packages/a/src/it.test.ts': 'code',
      'packages/a/src/kit.test.ts': 'code', 'packages/a/src/new.test.ts': 'test', 'packages/a/src/read.ts': 'comment', 'packages/a/src/v.tsx': 'code',
      'tool.mjs': 'code',
    });

    const list = path.join(root, '.git', 'list.json');
    const own = path.join(root, '.git', 'own.json');
    const quiet = () => {};
    writeFileSync(list, JSON.stringify({ packages: { count: 2, items: [{ name: 'a', path: 'packages/a' }, { name: 'b', path: 'packages/b' }] } }));
    const head = turboHead({ root, base, packages: list, own, log: quiet });
    check('the commit turbo is given holds the code changes alone', fixtureGit('diff', '--name-status', `${base}...${head}`).split('\n'), [
      'A\tpackages/a/README.md', 'D\tpackages/a/src/gone.ts', 'A\tpackages/a/src/it.test.ts', 'M\tpackages/a/src/kit.test.ts', 'M\tpackages/a/src/v.tsx', 'M\ttool.mjs',
    ]);
    check('the package of the other files is left to add', JSON.parse(readFileSync(own, 'utf8')), [{ name: 'a', path: 'packages/a' }]);
    writeFileSync(list, JSON.stringify({ packages: { count: 1, items: [{ name: 'b', path: 'packages/b' }] } }));
    addOwn({ own, into: list, log: quiet });
    addOwn({ own, into: list, log: quiet });
    check('added once, and the count moves with it', JSON.parse(readFileSync(list, 'utf8')).packages, {
      count: 2, items: [{ name: 'b', path: 'packages/b' }, { name: 'a', path: 'packages/a' }],
    });

    const ui = (...matched) => uiConsumersChanged({ root, base, matched, log: quiet });
    check('ui: comments and tests alone do not start it', await ui('packages/a/src/i.ts', 'packages/a/src/i.test.ts'), false);
    check('ui: a comment in a file a ui test reads does', await ui('packages/a/src/i.ts', 'packages/a/src/read.ts'), true);
    check('ui: one code change beside them does', await ui('packages/a/src/i.ts', 'packages/a/src/gone.ts'), true);
    check('ui: a file this diff does not hold does', await ui('packages/a/src/other.ts'), true);
    for (const [label, run] of [
      ['a base git does not know', () => classifyDiff({ root, base: 'f'.repeat(40) })],
      ['no file list from the filter', () => ui()],
    ]) {
      let threw = false;
      try { await run(); } catch { threw = true; }
      check(`${label} is a refusal, never an answer`, threw, true);
    }

    // Each way a ui test reaches a directory, and a `*.spec.*` reader; the last is the control.
    const HEAD_LINES = "import { readdirSync } from 'node:fs';\nimport { join } from 'node:path';\nconst ROOT = join(import.meta.dirname, '..');\n";
    const WALK = 'const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [e.name]));\n';
    for (const [label, file, text, want] of [
      ['lists', 'ui/t.test.ts', "readdirSync(join(ROOT, 'packages', 'a', 'src'));\n", true],
      ['binds to a name, then lists', 'ui/t.test.ts', "const SRC = join(ROOT, 'packages', 'a', 'src');\nreaddirSync(SRC);\n", true],
      ['binds to a name, then walks', 'ui/t.test.ts', `${WALK}const SRC = join(ROOT, 'packages', 'a', 'src');\nwalk(SRC);\n`, true],
      ['walks', 'ui/t.test.ts', `${WALK}walk(join(ROOT, 'packages', 'a', 'src'));\n`, true],
      ['walks, two levels down', 'ui/p/q/t.test.ts', `${WALK}walk(join(ROOT, '..', '..', 'packages', 'a'));\n`, true],
      ['lists in a spec file', 'ui/t.spec.ts', "readdirSync(join(ROOT, 'packages', 'a', 'src'));\n", true],
      ['does not list: another package is', 'ui/t.test.ts', `${WALK}walk(join(ROOT, 'packages', 'b'));\n`, false],
    ]) {
      fixtureGit('rm', '-rq', '--ignore-unmatch', '--', 'ui');
      put({ 'ui/package.json': '{"name":"ui"}', [file]: HEAD_LINES + text });
      commit();
      check(`ui: a file in a directory a ui test ${label}`, await ui('packages/a/src/i.ts'), want);
    }
    const now = fixtureGit('rev-parse', 'HEAD');
    put({ 'packages/a/src/i.ts': 'export const a = 3;\n' });
    commit();
    check('only code changed: nothing to narrow', turboHead({ root, base: now, packages: list, own, log: quiet }), '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  // ── the wiring: both Test Core jobs narrow, on a pull request only; the type check never does ──
  const [ci, lint] = [CI_WORKFLOW, LINT_WORKFLOW].map((file) => readFileSync(path.join(REPO_ROOT, file), 'utf8'));
  const NARROW_ENV = "\n          OS_SHARD_NARROW: ${{ github.event_name == 'pull_request' && 'true' || '' }}\n";
  check('ci.yml hands OS_SHARD_NARROW to `test-plan` and `test`', ci.split(NARROW_ENV).length - 1, 2);
  check('ci.yml sets it nowhere else', ci.match(/^\s*OS_SHARD_NARROW:/gm)?.length, 2);
  check('lint.yml does not', lint.includes('OS_SHARD_NARROW'), false);
  const uiStep = /\n        id: ui-consumers-code\n        if: (.*)\n/.exec(ci)?.[1] ?? '';
  check('ci.yml asks about `ui_consumers` on a pull request only', uiStep.split(' && ')[0], "github.event_name == 'pull_request'");

  console.log(failed ? `changed-code self-test: ${failed} of ${checks} checks FAILED` : `changed-code self-test: ${checks} checks passed`);
  return failed ? 1 : 0;
}

if (isEntrypoint(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(`changed-code could not decide: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
