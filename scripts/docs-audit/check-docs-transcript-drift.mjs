#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-docs-transcript-drift — no CLI transcript in `content/docs/**` prints
 * how many author-time rules there are.
 *
 *   node scripts/docs-audit/check-docs-transcript-drift.mjs
 *   node scripts/docs-audit/check-docs-transcript-drift.mjs --self-test  # prove the battery can go red
 *
 * The rule count moves with every rule that lands, and no reader acts on it, so
 * the CLI does not print it (`Running author-time rules...`) and no page quotes
 * it: AGENTS.md, "Volatile counts are deleted, not synced". A page that writes
 * one shows output the CLI does not produce, and every rule after it has to
 * edit the page. This gate used to hold the quoted number equal to the
 * registry; it now refuses the number, so a new rule edits no page.
 *
 * It reads the pages and nothing else: no build, no registry.
 *
 * Out of scope on purpose:
 *
 * - `Running author-time rules per package (N)` counts the app's own packages.
 * - `Author-time rules failed (N issues)` counts findings, which a reader acts on.
 * - `docs/audits/**` is dated: "correcting" a transcript there would falsify it.
 *
 * {@link fencedBlocks} is imported by `scripts/check-cli-examples-parity.mjs`.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const REPO_ROOT = resolve(HERE, '..', '..');

/**
 * The page population, as the repo-relative subtree this gate really reads.
 *
 * Spelled as a subtree WITH a separator on purpose: `scripts/pm/dispatch-gates.mjs`
 * derives a dispatch's gate list from the path literals a gate's module body
 * carries, and refuses a separator-less literal as a WORD rather than a path.
 * Same reasoning, same spelling, as `check-docs-single-h1.mjs`.
 */
const PAGE_GLOB = 'content/docs/**';

/** The tree `PAGE_GLOB` names, derived from it so the two cannot drift apart. */
const PAGE_ROOT = PAGE_GLOB.slice(0, PAGE_GLOB.lastIndexOf('/'));

/** `.mdx` only — `defineDocs` compiles these, and `content/docs` holds nothing else. */
const PAGE_EXTENSION = '.mdx';

const EXIT_OK = 0;
const EXIT_FINDINGS = 1;

/**
 * The author-time rule count, in the shapes the CLI has printed it: the step
 * line of `os validate`, `os build` and `os verify`, the pass line of
 * `os verify`, and the pass line of `os init`.
 */
const RULE_COUNT = /author-time rules (?:passed )?\(\d+(?: rules)?\)|\b\d+ author-time rules\b/i;

/* ------------------------------------------------------------------ scanning */

/** Every `.mdx` page under `root`, in a stable order. */
export function listPages(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith(PAGE_EXTENSION)) out.push(p);
    }
  };
  if (existsSync(root)) walk(root);
  return out;
}

/**
 * Every fenced code block in `src`, with 1-based line numbers.
 *
 * CommonMark rules this deliberately honours, because getting any of them wrong
 * turns a finding into a miss: up to three leading spaces; a run of three or
 * more backticks or tildes; a closing run of the SAME character, at least as
 * long, with nothing after it; a backtick info string may not contain a
 * backtick. An unclosed fence runs to end of file.
 */
export function fencedBlocks(src) {
  const lines = src.split('\n');
  const blocks = [];
  let open = null;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const m = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(raw);
    if (!open) {
      if (!m) continue;
      const info = m[3];
      if (m[2][0] === '`' && info.includes('`')) continue; // not a fence per CommonMark
      open = { line: i + 1, indent: m[1].length, marker: m[2][0], length: m[2].length, info: info.trim(), body: [] };
      continue;
    }
    if (m && m[2][0] === open.marker && m[2].length >= open.length && m[3].trim() === '') {
      blocks.push({ ...open, closeLine: i + 1 });
      open = null;
      continue;
    }
    open.body.push({ line: i + 1, text: raw });
  }
  if (open) blocks.push({ ...open, closeLine: null });
  return blocks;
}

/** Judge one tree: every fenced line that prints the rule count, with its page and line. */
export function scanTree(root, repoRoot = REPO_ROOT) {
  const findings = [];
  let scanned = 0;
  let blocks = 0;
  for (const abs of listPages(root)) {
    const rel = relative(repoRoot, abs).split('\\').join('/');
    scanned += 1;
    for (const block of fencedBlocks(readFileSync(abs, 'utf8'))) {
      blocks += 1;
      for (const entry of block.body) {
        const m = RULE_COUNT.exec(entry.text);
        if (m) findings.push({ rel, line: entry.line, text: m[0] });
      }
    }
  }
  return { findings, scanned, blocks };
}

/* ---------------------------------------------------------------------- main */

function main() {
  const { findings, scanned, blocks } = scanTree(join(REPO_ROOT, PAGE_ROOT));

  // Anti-vacuity: a tree that moved, or a fence parser that stopped seeing
  // fences, finds nothing and must not read as a clean corpus.
  if (scanned === 0 || blocks === 0) {
    console.error(
      `✗ check-docs-transcript-drift read ${scanned} page(s) and ${blocks} fenced block(s) under ${PAGE_ROOT}/.\n`
      + '  Nothing was measured, so this exit code says nothing about the corpus: the tree moved, or the fence\n'
      + '  parser stopped seeing fences.',
    );
    return EXIT_FINDINGS;
  }

  if (findings.length) {
    console.error(
      `✗ check-docs-transcript-drift: ${findings.length} CLI transcript line(s) under ${PAGE_ROOT}/ print the `
      + 'author-time rule count:\n',
    );
    for (const f of findings) console.error(`  ${f.rel}:${f.line}  ${f.text}`);
    console.error(
      '\n  The CLI prints no count there. Quote the line as it prints it, for example `Running author-time rules...`.',
    );
    return EXIT_FINDINGS;
  }

  console.log(
    `✓ check-docs-transcript-drift: no fenced block in ${scanned} page(s) under ${PAGE_ROOT}/ prints the `
    + 'author-time rule count.',
  );
  return EXIT_OK;
}

/* ----------------------------------------------------------------- self-test */

// Set by `selfTest()` only after its verdict is printed, and read at the
// dispatch: a `return` that leaves the function above that line prints nothing
// and still exits 0 — a self-test that never finished, reported as one that
// passed. The self-test's own exit code stays load-bearing, so the handshake is
// a flag rather than a returned sentinel.
let selfTestReachedVerdict = false;

// ── The self-test's own battery roster and floor ───────────────────────────
//
// `cases.filter((c) => !c.ok)` alone makes "every case held" and "the cases
// never ran" print the same line. The floor requires the OPENED set to equal
// the DECLARED set with each battery at or above its own count. A pinned TOTAL
// is not the repair: one battery dropping to zero keeps a total "right" the
// moment a sibling grows. The counts are FLOORS — adding cases is ordinary work.
const SELF_TEST_BATTERIES = Object.freeze({
  'The fence parser': 10,
  'The gate over a real tree': 9,
  'At the PROGRAM level (real exit codes, real trees)': 5,
});
// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 3;

function selfTest() {
  const cases = [];
  const batterySeen = new Map();
  let openBattery = '(no battery open)';
  const battery = (name) => {
    openBattery = name;
    if (!batterySeen.has(name)) batterySeen.set(name, 0);
  };
  const t = (name, ok, detail) => {
    batterySeen.set(openBattery, (batterySeen.get(openBattery) ?? 0) + 1);
    cases.push({ name: `${openBattery} · ${name}`, ok: Boolean(ok), detail });
  };

  const TRANSCRIPT = ['◆ Validate', '  → Running author-time rules...', '  ✓ Validation passed (64ms)'].join('\n');

  // ── 1. The parser ───────────────────────────────────────────────────────
  battery('The fence parser');

  const simple = fencedBlocks('intro\n\n```text title=x\n' + TRANSCRIPT + '\n```\n\nafter\n');
  t('one fenced block is found', simple.length === 1, String(simple.length));
  t('its opening fence line is 1-based', simple[0]?.line === 3, String(simple[0]?.line));
  t('its info string is captured', simple[0]?.info === 'text title=x', simple[0]?.info);
  t('its closing fence is recorded', simple[0]?.closeLine === 7, String(simple[0]?.closeLine));
  t('body line numbers are absolute in the file', simple[0]?.body?.[1]?.line === 5, String(simple[0]?.body?.[1]?.line));

  t('a tilde fence is a fence', fencedBlocks('~~~text\nx\n~~~\n').length === 1);
  t('a longer closing run closes a shorter opening one',
    fencedBlocks('```text\na\n`````\n').length === 1);
  t('a shorter run does NOT close a longer opening fence',
    fencedBlocks('````text\na\n```\nb\n````\n')[0]?.body?.length === 3);
  t('a backtick info string containing a backtick is not a fence (CommonMark)',
    fencedBlocks('``` `js`\na\n').length === 0);
  t('an unclosed fence still yields a block (its closeLine is null)',
    fencedBlocks('```text\n' + TRANSCRIPT + '\n')[0]?.closeLine === null);

  // ── 2. The gate over a real tree ────────────────────────────────────────
  battery('The gate over a real tree');

  const tree = mkdtempSync(join(tmpdir(), 'check-docs-transcript-drift-'));
  try {
    const pageRoot = join(tree, PAGE_ROOT);
    const page = (rel, line) => {
      const abs = join(pageRoot, rel);
      mkdirSync(resolve(abs, '..'), { recursive: true });
      writeFileSync(abs, '---\ntitle: t\n---\n\n```text\n◆ Validate\n' + line + '\n```\n');
    };
    page('ok.mdx', '  → Running author-time rules...');
    page('step.mdx', '  → Running author-time rules (42)...');
    page('nested/verify.mdx', '  ✓ Author-time rules passed (42 rules)');
    page('init.mdx', '  ✓ Scaffold validated (namespace: crm; 42 author-time rules passed)');
    page('per-package.mdx', '  → Running author-time rules per package (2)...');
    page('failed.mdx', '  ✗ Author-time rules failed (1 issue)');
    writeFileSync(join(pageRoot, 'prose.mdx'), '---\ntitle: p\n---\n\nThe CLI ran author-time rules (42) once.\n');

    const { findings, scanned, blocks } = scanTree(pageRoot, tree);
    const on = (rel) => findings.filter((f) => f.rel === `${PAGE_ROOT}/${rel}`);
    t('every page and every fence was read', scanned === 7 && blocks === 6, `${scanned} / ${blocks}`);
    t('the line the CLI prints is clean', on('ok.mdx').length === 0);
    t('a step line with the count reds', on('step.mdx').length === 1);
    t('and the finding names the LINE of the number', on('step.mdx')[0]?.line === 7, String(on('step.mdx')[0]?.line));
    t('a pass line with the count reds', on('nested/verify.mdx').length === 1);
    t('the scaffold line with the count reds', on('init.mdx').length === 1);
    t('the count of the app\'s own packages is clean', on('per-package.mdx').length === 0);
    t('the count of findings is clean', on('failed.mdx').length === 0);
    t('a mention outside any fence is not a transcript', on('prose.mdx').length === 0);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }

  // ── 3. Program level ────────────────────────────────────────────────────
  //
  // Everything above drives exported predicates. A predicate the PROGRAM never
  // consults would satisfy all of it, so this battery builds real trees, runs
  // the real file in them as a child process, and reads a real exit status —
  // never a pipe's. The script copy is written INTO the scratch tree's own
  // `scripts/` so its `REPO_ROOT` resolves there and nothing reaches back here.
  battery('At the PROGRAM level (real exit codes, real trees)');

  const sandbox = mkdtempSync(join(tmpdir(), 'check-docs-transcript-drift-prog-'));
  try {
    mkdirSync(join(sandbox, 'scripts', 'docs-audit'), { recursive: true });
    const SELF = fileURLToPath(import.meta.url);
    writeFileSync(join(sandbox, 'scripts', 'docs-audit', 'gate.mjs'), readFileSync(SELF, 'utf8'));
    writeFileSync(join(sandbox, 'scripts', 'invoked-as.mjs'), readFileSync(join(HERE, '..', 'invoked-as.mjs'), 'utf8'));
    mkdirSync(join(sandbox, PAGE_ROOT), { recursive: true });
    const writePage = (body) => writeFileSync(join(sandbox, PAGE_ROOT, 'page.mdx'), '---\ntitle: t\n---\n\n' + body);
    const run = () => {
      const r = spawnSync(process.execPath, [join(sandbox, 'scripts', 'docs-audit', 'gate.mjs')], { encoding: 'utf8' });
      return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
    };

    const empty = run();
    t('a tree with no page exits 1, not 0', empty.status === EXIT_FINDINGS, String(empty.status));

    writePage('No fence here.\n');
    const unfenced = run();
    t('a tree with no fence exits 1, not 0', unfenced.status === EXIT_FINDINGS, String(unfenced.status));

    writePage('```text\n  → Running author-time rules...\n```\n');
    const clean = run();
    t('a page that quotes the line as printed exits 0', clean.status === EXIT_OK, clean.out.slice(0, 300));

    writePage('```text\n  → Running author-time rules (42)...\n```\n');
    const counted = run();
    t('the same page with a count exits 1', counted.status === EXIT_FINDINGS, String(counted.status));
    t('and the failure names the page and line', counted.out.includes('content/docs/page.mdx:6'), counted.out.slice(0, 400));
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }

  // ── The floor: every declared battery RAN, and ran its cases ─────────────
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered assertions EQUALS the set declared.
  const floorFailure = (message) => { cases.push({ name: message, ok: false }); };
  const declaredBatteries = Object.keys(SELF_TEST_BATTERIES);
  let floorBreached = false;
  if (declaredBatteries.length < SELF_TEST_BATTERY_FLOOR) {
    floorBreached = true;
    floorFailure(
      `SELF_TEST_BATTERIES declares ${declaredBatteries.length} batteries, below the pinned `
      + `${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`,
    );
  }
  for (const [name, count] of batterySeen) {
    if (declaredBatteries.includes(name)) continue;
    floorBreached = true;
    floorFailure(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES `
      + '— an assertion attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declaredBatteries) {
    const count = batterySeen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorBreached = true;
    floorFailure(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. `
          + 'The verdict below would have claimed those cases hold.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of `
          + `${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  if (floorBreached) {
    floorFailure(
      'A battery at or below its floor means cases STOPPED RUNNING — the battery is the bug, not the number.',
    );
  }

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) console.error(`  ✗ ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  if (failed.length) {
    console.error(`✗ check-docs-transcript-drift self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    return EXIT_FINDINGS;
  }
  console.log(
    `✓ check-docs-transcript-drift self-test: ${cases.length} cases pass (fence parsing in both marker `
    + 'spellings, every shape of the count over a real tree, and the real exit codes from a child process).',
  );
  selfTestReachedVerdict = true;
  return EXIT_OK;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    const selfTestCode = selfTest();
    if (!selfTestReachedVerdict) {
      console.error(
        '\n✗ check-docs-transcript-drift self-test: selfTest() returned without reaching its verdict,\n'
        + 'so no success line was printed. Exiting 0 here would report a self-test\n'
        + 'that never finished as a self-test that passed.\n',
      );
      process.exit(EXIT_FINDINGS);
    }
    process.exit(selfTestCode);
  }
  process.exit(main());
}
