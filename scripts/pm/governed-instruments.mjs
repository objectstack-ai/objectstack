// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * governed-instruments — WHICH COPY of the governed-surface instruments judges a change.
 *
 * The rule (maintainer ruling 2026-11-21, option A): the judge never comes from the judged change.
 *
 *   - The merge-queue leg of `check-governed-queue-guard.mjs` judges a change with the BASE's instruments: the
 *     guard script, the register and its recognisers, the approver set. `governed-surface-guard.yml` materialises
 *     them from the merge group's base sha into `$RUNNER_TEMP/QUEUE_INSTRUMENTS_DIR` and runs that copy, handing it
 *     the queued checkout through `JUDGED_TREE_FLAG`. `queueInstrumentReasons` is that copy's precondition: on the
 *     queue leg it refuses to judge unless it IS the base's copy.
 *   - The post-merge audit (`check-governed-merges.mjs`, the sweep) judges each merge with the register its first
 *     parent carried — the register the merge landed under — as well as the one it runs with
 *     (`makeParentRegisterReader`).
 *
 * So an edit to an instrument governs the changes judged after it lands, and never its own landing. The pull_request
 * leg is an early warning that decides nothing, and keeps running the copy it checked out.
 *
 * This module is an instrument helper: both scripts import it, and on the queue leg it is loaded from the base like
 * the rest. It reads git through a reader the caller hands in, so the self-tests drive it on fixture repositories.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { gitFreeEnv } from '../git-env.mjs';

/** The guard's argument naming the queued checkout it judges; absent, the guard judges the checkout it runs from. */
export const JUDGED_TREE_FLAG = '--judged-tree';

/** The directory under `$RUNNER_TEMP` the queue leg materialises the base's instruments into. */
export const QUEUE_INSTRUMENTS_DIR = 'governed-guard-base';

/** The trees the queue leg materialises from the base: the instruments and every helper they import, and `.github`. */
export const QUEUE_INSTRUMENT_TREES = Object.freeze(['scripts', '.github']);

/** The register file, repository-relative: the audit reads its `GOVERNED_SURFACES` at each merge's parent. */
export const REGISTER_PATH = 'scripts/pm/check-governed-merges.mjs';

/**
 * The `JUDGED_TREE_FLAG` value in an argv, or null when the flag is absent. Both spellings are read
 * (`--judged-tree=DIR`, `--judged-tree DIR`); a flag with no value THROWS, because a guard that silently judged its
 * own checkout instead would be the one outcome the flag exists to prevent.
 */
export function judgedTreeFrom(argv) {
  const list = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < list.length; i += 1) {
    const arg = String(list[i]);
    if (arg.startsWith(`${JUDGED_TREE_FLAG}=`)) {
      const value = arg.slice(JUDGED_TREE_FLAG.length + 1);
      if (value === '') throw new Error(`${JUDGED_TREE_FLAG}= names no directory`);
      return value;
    }
    if (arg === JUDGED_TREE_FLAG) {
      const value = list[i + 1];
      if (typeof value !== 'string' || value === '' || value.startsWith('--')) throw new Error(`${JUDGED_TREE_FLAG} names no directory`);
      return value;
    }
  }
  return null;
}

function samePath(a, b) {
  const real = (p) => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  return real(a) === real(b);
}

const firstLine = (error) => String(error?.stderr || error?.message || error).trim().split('\n')[0];

/**
 * The queue leg's precondition, as reasons: `[]` when the guard running is the base's copy, otherwise one line per
 * fact that fails. Three facts, each read, none assumed:
 *
 *   1. the instruments are not loaded from the tree being judged (`instrumentRoot` ≠ `judgedRoot`);
 *   2. the instruments' checkout is AT the merge group's base sha (`HEAD`);
 *   3. that checkout's instrument trees carry no edit, staged, unstaged or untracked, against that sha.
 *
 * `readGit(root, argv)` answers git's stdout and throws on a failing exit. An unreadable fact is a reason, never a
 * pass: the caller refuses on any reason, so "could not tell which copy is running" never judges a queued change.
 */
export function queueInstrumentReasons({ instrumentRoot, judgedRoot, baseSha, readGit }) {
  const reasons = [];
  if (typeof baseSha !== 'string' || !/^[0-9a-f]{40}$/.test(baseSha)) {
    return [`the merge group's base sha is unreadable (${JSON.stringify(baseSha ?? null)}), so no copy can be shown to be the base's`];
  }
  if (samePath(instrumentRoot, judgedRoot)) {
    reasons.push(
      `the guard is running from the queued checkout it judges (${judgedRoot}); the queue leg runs the copy materialised ` +
        `from the merge group's base, and names the queued checkout with ${JUDGED_TREE_FLAG}`,
    );
  }
  let head = null;
  try {
    head = readGit(instrumentRoot, ['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  } catch (error) {
    reasons.push(`the instruments' checkout (${instrumentRoot}) has no readable HEAD: ${firstLine(error)}`);
  }
  if (head !== null && head !== baseSha) {
    reasons.push(`the instruments' checkout is at ${head.slice(0, 12)}, not at the merge group's base ${baseSha.slice(0, 12)}`);
  }
  try {
    const edits = readGit(instrumentRoot, ['status', '--porcelain', '--untracked-files=all', '--', ...QUEUE_INSTRUMENT_TREES])
      .split('\n')
      .filter((l) => l.trim() !== '');
    if (edits.length > 0) {
      reasons.push(`the instruments' checkout differs from its HEAD in ${edits.length} path(s): ${edits.slice(0, 3).map((l) => l.trim()).join('; ')}`);
    }
  } catch (error) {
    reasons.push(`the instruments' checkout could not be compared with its HEAD: ${firstLine(error)}`);
  }
  return reasons;
}

/** The ⛔ text the guard prints when `queueInstrumentReasons` answers any reason. */
export function renderQueueInstrumentRefusal(contextName, reasons) {
  return [
    `⛔ ${contextName}: the queue leg judges a change with the base's instruments, and this run cannot show it is doing so.`,
    ...reasons.map((r) => `   • ${r}`),
    `   The workflow materialises the base's ${QUEUE_INSTRUMENT_TREES.join(' and ')} into $RUNNER_TEMP/${QUEUE_INSTRUMENTS_DIR}`,
    `   and runs the guard from there with ${JUDGED_TREE_FLAG}=$GITHUB_WORKSPACE. Nothing was judged; this is not a clear.`,
  ].join('\n');
}

/** A git reader over `execFileSync`, with the caller's `GIT_*` environment dropped. */
export function plainGitReader(root, argv) {
  return execFileSync('git', argv, { cwd: root, encoding: 'utf8', env: gitFreeEnv(), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * `rev`'s `scripts/` tree written to a fresh temp directory, which is returned; the caller removes it. `git archive`
 * reads the object store only, so the checkout's own files are never touched.
 */
export function materialiseScriptsAt(root, rev) {
  const dir = mkdtempSync(join(tmpdir(), 'os-governed-register-'));
  try {
    const tar = join(dir, 'scripts.tar');
    execFileSync('git', ['archive', '--format=tar', `--output=${tar}`, rev, 'scripts'], { cwd: root, env: gitFreeEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('tar', ['-xf', tar, '-C', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    rmSync(tar, { force: true });
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

/** Reasons a loaded `GOVERNED_SURFACES` value is not a register this audit can judge with; `[]` when it is. */
export function registerShapeReasons(register) {
  if (!Array.isArray(register)) return [`GOVERNED_SURFACES is ${register === undefined ? 'not exported' : `a ${typeof register}, not a list`}`];
  if (register.length === 0) return ['GOVERNED_SURFACES is empty'];
  const reasons = [];
  register.forEach((row, i) => {
    const matcher = typeof row?.prefix === 'string' ? row.prefix : row?.exact;
    if (typeof row?.id !== 'string' || row.id === '') reasons.push(`row ${i} has no id`);
    if (typeof matcher !== 'string' || matcher === '') reasons.push(`row ${row?.id ?? i} has neither a prefix nor an exact path`);
    if (row?.tier !== 'H' && row?.tier !== 'S') reasons.push(`row ${row?.id ?? i} has no tier H or S`);
  });
  return reasons;
}

/**
 * The audit's reader of each merge's PARENT register: `async (sha) => reading`, where a reading is
 *
 *   { ok: true,  parent, register, current }   — `current` when the parent's register file is the running one's blob
 *   { ok: false, parent, reason }              — the parent, its register file, or the rows in it could not be read
 *
 * A register file whose blob equals the running one's (`currentBlob`) answers the running `currentRegister` without a
 * load. Any other blob is loaded once per blob: the parent's `scripts/` is materialised, the register module is
 * imported from there and its `GOVERNED_SURFACES` read, and the directory is removed. `readGit`, `materialise` and
 * `load` are seams for the self-test.
 */
export function makeParentRegisterReader({
  root,
  currentRegister,
  currentBlob,
  readGit = plainGitReader,
  materialise = materialiseScriptsAt,
  load = (path) => import(pathToFileURL(path).href),
}) {
  const loaded = new Map();
  const loadBlob = async (parent) => {
    let dir = null;
    try {
      dir = materialise(root, parent);
      const mod = await load(join(dir, REGISTER_PATH));
      const register = mod?.GOVERNED_SURFACES;
      const reasons = registerShapeReasons(register);
      return reasons.length === 0 ? { ok: true, register } : { ok: false, reason: `the register at ${parent.slice(0, 12)} is not readable: ${reasons.slice(0, 3).join('; ')}` };
    } catch (error) {
      return { ok: false, reason: `the register at ${parent.slice(0, 12)} could not be loaded: ${firstLine(error)}` };
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  };
  return async function registerAtParentOf(sha) {
    let parent;
    try {
      parent = readGit(root, ['rev-parse', '--verify', `${sha}^1^{commit}`]).trim();
    } catch (error) {
      return { ok: false, parent: null, reason: `${String(sha).slice(0, 12)} has no readable first parent: ${firstLine(error)}` };
    }
    let blob;
    try {
      // `ls-tree` answers an ABSENT file with empty output and an unreadable tree with a failing exit, so the two stay
      // apart: a parent that predates the register carried none, and is judged with the running one alone.
      const row = readGit(root, ['ls-tree', parent, '--', REGISTER_PATH]).trim();
      if (row === '') return { ok: true, parent, register: currentRegister, current: true, absent: true };
      blob = /^\d+ blob ([0-9a-f]{40,64})\t/.exec(row)?.[1] ?? null;
      if (blob === null) throw new Error(`unexpected tree row ${JSON.stringify(row.slice(0, 80))}`);
    } catch (error) {
      return { ok: false, parent, reason: `${REGISTER_PATH} is not readable at ${parent.slice(0, 12)}: ${firstLine(error)}` };
    }
    if (typeof currentBlob === 'string' && blob === currentBlob) return { ok: true, parent, register: currentRegister, current: true };
    if (!loaded.has(blob)) loaded.set(blob, loadBlob(parent));
    const got = await loaded.get(blob);
    return got.ok ? { ok: true, parent, register: got.register, current: false } : { ok: false, parent, reason: got.reason };
  };
}

/**
 * The audit's entry for one merge, judged under both registers: the one its parent carried and the one the audit runs
 * with. `classify(register)` is the caller's `classifyCommit` bound to the merge, answering an entry or null. The
 * merge is listed when EITHER register governs it; the parent's entry wins when both do, and an entry only the
 * parent's register lists carries `registerAt` (the parent sha), so the report says which register listed it.
 */
export function entryUnderBothRegisters(classify, reading) {
  const now = classify(undefined);
  if (!reading?.ok || reading.current) return now;
  const then = classify(reading.register);
  if (then === null) return now;
  // Both registers' surfaces, the parent's first; `registerAt` marks an entry the parent's register adds to.
  const nowSurfaces = now?.surfaces ?? [];
  const added = (then.surfaces ?? []).filter((s) => !nowSurfaces.some((n) => n?.id === s?.id));
  const surfaces = [...(then.surfaces ?? []), ...nowSurfaces.filter((n) => !(then.surfaces ?? []).some((s) => s?.id === n?.id))];
  return { ...(now ?? {}), ...then, surfaces, humanMerge: Boolean(then.humanMerge || now?.humanMerge), ...(added.length > 0 ? { registerAt: reading.parent } : {}) };
}

/** The report line for an entry whose parent's register lists surfaces the running one does not; '' otherwise. */
export function parentRegisterCell(entry) {
  if (typeof entry?.registerAt !== 'string' || entry.registerAt === '') return '';
  return `      register: the register at its parent ${entry.registerAt.slice(0, 9)}, the one it landed under, lists surfaces the running register does not\n`;
}

// ── the queue leg's two passes ──────────────────────────────────────────────
//
// The FIRST pass runs before any workflow step that runs content from the queued tree (the toolchain install runs its
// lifecycle scripts and a local action), so its verdict and its proof of its own copy rest on nothing that tree wrote.
// It judges with the generated-surface candidates DEFERRED (governed), and passes only when the change clears, or when
// every refusal rests on those candidates alone. The SECOND pass, after the install, runs the generator and decides
// exactly the candidates the first pass handed it — and nothing else: it reads no API and judges no other path.

/** The guard's pass arguments. Neither names the single judgment the pull_request leg and a seat's run make. */
export const FIRST_PASS_FLAG = '--first-pass';
export const SECOND_PASS_FLAG = '--second-pass';
/** The second pass's input: the first pass's `deferred` step output. */
export const DEFERRED_FLAG = '--deferred';
export const PASS_SINGLE = 'single';
export const PASS_FIRST = 'first';
export const PASS_SECOND = 'second';

/** Which pass an argv names; both at once throws. */
export function judgmentPassFrom(argv) {
  const list = Array.isArray(argv) ? argv.map(String) : [];
  const first = list.includes(FIRST_PASS_FLAG);
  const second = list.includes(SECOND_PASS_FLAG);
  if (first && second) throw new Error(`${FIRST_PASS_FLAG} and ${SECOND_PASS_FLAG} name two passes at once`);
  return first ? PASS_FIRST : second ? PASS_SECOND : PASS_SINGLE;
}

/** The `--deferred` value in an argv (`--deferred=VALUE` or `--deferred VALUE`), or null. */
export function deferredFrom(argv) {
  const list = Array.isArray(argv) ? argv.map(String) : [];
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].startsWith(`${DEFERRED_FLAG}=`)) return list[i].slice(DEFERRED_FLAG.length + 1);
    if (list[i] === DEFERRED_FLAG) return list[i + 1] ?? null;
  }
  return null;
}

/**
 * The first pass's decision from its two judgments: `held` (candidates deferred, governed) and `presumed` (the same
 * change with every unfenced candidate lifted, or null when it was not asked). Answers `{ code, outputs, lines }`:
 *
 *   - `held` clears                         → exit 0, `second_pass=none`;
 *   - `held` refuses, no candidate deferred → `held`'s code, `second_pass=none`;
 *   - `held` refuses, `presumed` clears     → exit 0, `second_pass=needed` and `deferred` = `{ code, paths }`, so the
 *                                             second pass refuses on `held`'s code unless it certifies every path;
 *   - anything else                         → `held`'s code, `second_pass=none`.
 */
export function firstPassDecision({ held, presumed = null, deferred = [] }) {
  const paths = [...new Set((Array.isArray(deferred) ? deferred : []).filter((p) => typeof p === 'string' && p !== ''))].sort();
  if (held?.code === 0) return { code: 0, outputs: { second_pass: 'none' }, lines: ['FIRST PASS: clear — no second pass.'] };
  if (paths.length === 0) return { code: held.code, outputs: { second_pass: 'none' }, lines: ['FIRST PASS: refused — no generated-surface candidate was deferred, so no second pass.'] };
  if (presumed?.code === 0) {
    return {
      code: 0,
      outputs: { second_pass: 'needed', deferred: JSON.stringify({ code: held.code, paths }) },
      lines: [
        `FIRST PASS: every refusal above rests on ${paths.length} generated-surface candidate(s) alone: ${paths.join(', ')}.`,
        '   The second pass decides them with the generator after the toolchain install; this step passes so that it',
        `   can run, and the job refuses on exit ${held.code} unless the second pass certifies every one of them.`,
      ],
    };
  }
  return { code: held.code, outputs: { second_pass: 'none' }, lines: ['FIRST PASS: refused on more than the deferred generated-surface candidates — no second pass.'] };
}

/** Append `key=value` lines to `$GITHUB_OUTPUT`; false when there is no such file or it cannot be written. */
export function writeStepOutputs(env, outputs) {
  const file = env?.GITHUB_OUTPUT;
  if (typeof file !== 'string' || file === '') return false;
  const lines = Object.entries(outputs ?? {}).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]+/g, ' ')}`);
  try {
    appendFileSync(file, `${lines.join('\n')}\n`);
    return true;
  } catch {
    return false;
  }
}

/** The guard, the register and the instruments: the roots of the core set every one of whose static imports is a row. */
export const GUARD_CORE_ROOTS = Object.freeze(['scripts/pm/check-governed-queue-guard.mjs', 'scripts/pm/check-governed-merges.mjs', 'scripts/pm/governed-instruments.mjs']);

/**
 * The relative specifiers a module imports STATICALLY: `import … from`, `export … from` and a bare `import '…'`, each
 * opening its line. A dynamic `import(…)` is not one, and neither is an indented line (a comment or a string).
 */
export function staticImportsIn(text) {
  const found = [];
  const pattern = /^(?:(?:import|export)\b[^;'"`]*?\bfrom\s*|\}\s*from\s*|import\s*)'(\.{1,2}\/[^']+)'/gm;
  for (const m of String(text ?? '').matchAll(pattern)) found.push(m[1]);
  return found;
}

/**
 * The repository paths `roots` reach through static imports, the roots included, sorted. `readText(rel)` answers a
 * module's source; a module it cannot read THROWS, so an import that resolves nowhere is never a quiet gap.
 */
export function staticImportClosure(roots, readText) {
  const seen = new Set();
  const queue = [...roots];
  while (queue.length > 0) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    seen.add(rel);
    for (const spec of staticImportsIn(readText(rel))) queue.push(posix.normalize(posix.join(posix.dirname(rel), spec)));
  }
  return [...seen].sort();
}

/**
 * The first pass's exit once it has tried to write its outputs. A first pass that cannot write them refuses with
 * `cannotRun`: the steps after it read only a handover it WROTE, so an unwritten one would end the job on a pass
 * that judged nothing past this step. A refusal keeps its own code.
 */
export function firstPassExit(decision, wrote, cannotRun) {
  if (wrote === true) return { code: decision.code, lines: decision.lines };
  return {
    code: decision.code === 0 ? cannotRun : decision.code,
    lines: [...decision.lines, '⛔ FIRST PASS: its step outputs could not be written ($GITHUB_OUTPUT), so the steps after it cannot read its handover. Refused; this is not a clear.'],
  };
}

/**
 * The SECOND pass: decide the candidates the first pass deferred, and nothing else. `deferredArg` is the first pass's
 * `deferred` output; `rows` the diff as read; `recompute(hitsByEntry, options)` the generator recompute on the judged
 * tree; `groupHits` and `isCandidate` the register's own readers; `refusalCodes` the codes a first pass may hand over.
 * Answers `{ code, lines }`: 0 when every deferred path is certified, the handed code when any one is not, `cannotRun`
 * when the handover itself does not read.
 */
export async function decideDeferredCandidates({ deferredArg, rows, mergeBase, recompute, groupHits, isCandidate, refusalCodes, cannotRun }) {
  const refuse = (why) => ({ code: cannotRun, lines: [`⛔ the first pass's handover does not read: ${why}. Nothing was decided; this is not a clear.`] });
  let handed;
  try {
    handed = JSON.parse(String(deferredArg ?? ''));
  } catch {
    return refuse(`${DEFERRED_FLAG} is ${deferredArg === null || deferredArg === '' ? 'absent' : 'not JSON'}`);
  }
  const diffPaths = new Set((Array.isArray(rows) ? rows : []).flatMap((r) => r?.paths ?? []));
  const paths = Array.isArray(handed?.paths) ? handed.paths : null;
  if (!Number.isInteger(handed?.code) || !refusalCodes.includes(handed.code)) return refuse(`code ${JSON.stringify(handed?.code ?? null)} is not a refusal code`);
  if (paths === null || paths.length === 0 || !paths.every((p) => typeof p === 'string' && p !== '')) return refuse('it names no paths');
  const strays = paths.filter((p) => !isCandidate(p) || !diffPaths.has(p));
  if (strays.length > 0) return refuse(`${strays.length} path(s) are not generated-surface candidates in this diff: ${strays.slice(0, 3).join(', ')}`);
  const provenance = await recompute(groupHits(paths), { allPaths: [...diffPaths], baseRef: mergeBase, cache: new Map() });
  const lines = paths.map((p) => {
    const reading = provenance.get(p);
    return reading?.pureRegeneration === true ? `  ℹ️  certified ${p}: ${reading.reason}` : `  ⛔  NOT certified ${p}: ${reading?.reason ?? 'no reading'}`;
  });
  const uncertified = paths.filter((p) => provenance.get(p)?.pureRegeneration !== true);
  return uncertified.length === 0
    ? { code: 0, lines: [...lines, `SECOND PASS: all ${paths.length} deferred candidate(s) certified — the first pass's verdict stands as clear.`] }
    : { code: handed.code, lines: [...lines, `SECOND PASS: ${uncertified.length} of ${paths.length} deferred candidate(s) not certified — refused on the first pass's exit ${handed.code}.`] };
}

// ── the published copy: is a changed skill file, byte for byte, the one npm holds? (objectstack#46086) ──────────────

/**
 * An application repository keeps the platform's skills as a copy: `.claude/skills/NAME/**`, taken from
 * `dist/skills/NAME/**` of the published `@objectstack/skills`. That text landed in this repository under its own
 * landing rule and was published under the release approval, so an exact copy of the folder is not judged a second time
 * in the application. The reader below decides "exact copy".
 *
 * ⭐ The package and the registry are constants HERE. The pull request names a VERSION and nothing else: an `.npmrc`, a
 * registry override, an `npm:` alias, a lock entry with another tarball or an environment variable is never read, and
 * every other input it controls (`package.json`, `pnpm-lock.yaml`, `skills-lock.json`) can only turn a yes into a no.
 */
export const PUBLISHED_SKILLS = Object.freeze({
  pkg: '@objectstack/skills',
  registry: 'https://registry.npmjs.org',
  tarballRoot: 'package/dist/skills/',
  timeoutMs: 30_000,
  maxTarballBytes: 32 * 1024 * 1024,
  maxUnpackedBytes: 256 * 1024 * 1024,
});

/** One exact version, as npm spells it: no range, tag, alias or URL, and nothing that could leave its place in a URL. */
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** `{ name, file }` of a path inside a skill folder of an application repository (`file` is `NAME/…`), else null. */
export function skillCopyOf(path) {
  const m = /^\.claude\/skills\/(([^/]+)\/.+)$/.exec(typeof path === 'string' ? path : '');
  return m ? { name: m[2], file: m[1] } : null;
}

/** A RELEASED version: MAJOR.MINOR.PATCH alone. A pre-release and a `next` snapshot carry text no release has shipped yet. */
const RELEASED_VERSION = /^\d+\.\d+\.\d+$/;

/** The one released version `package.json` pins the package at. THROWS on none, two different ones, a pre-release, or anything but an exact version. */
export function pinnedSkillsVersion(text) {
  const manifest = JSON.parse(text);
  const named = ['dependencies', 'devDependencies', 'optionalDependencies'].map((k) => manifest?.[k]?.[PUBLISHED_SKILLS.pkg]).filter((v) => v !== undefined);
  if (new Set(named).size !== 1) throw new Error(`package.json names ${named.length === 0 ? 'no version' : 'two versions'} of ${PUBLISHED_SKILLS.pkg}`);
  if (typeof named[0] !== 'string' || !EXACT_VERSION.test(named[0])) throw new Error(`package.json names ${PUBLISHED_SKILLS.pkg} as ${JSON.stringify(named[0])}, which is not one exact version`);
  if (!RELEASED_VERSION.test(named[0])) throw new Error(`package.json names ${PUBLISHED_SKILLS.pkg}@${named[0]}, a pre-release: only a released version is lifted`);
  return named[0];
}

/**
 * `{ version, integrity }` the root importer of a `pnpm-lock.yaml` resolves the package to. A line reader, since the
 * write relay runs with nothing installed: it takes the two entries in the shape pnpm writes them and THROWS on any
 * other. A lock written to be read differently by pnpm gains nothing: both values must equal the registry's own.
 */
export function lockedSkillsVersion(text) {
  const lines = String(text).split(/\r?\n/);
  const section = (from, isEnd) => {
    const start = lines.findIndex((l, i) => i >= from.at && l === from.line);
    if (start < 0) throw new Error(`pnpm-lock.yaml has no \`${from.line.trim()}\` section`);
    const end = lines.findIndex((l, i) => i > start && isEnd.test(l));
    return { at: start + 1, end: end < 0 ? lines.length : end };
  };
  const keyed = ({ at, end }, line) => {
    const found = [];
    for (let i = at; i < end; i += 1) if (lines[i] === line) found.push(i);
    if (found.length !== 1) throw new Error(`pnpm-lock.yaml has ${found.length} entries \`${line.trim()}\`, not one`);
    return found[0];
  };
  const importers = section({ at: 0, line: 'importers:' }, /^\S/);
  const root = section({ at: importers.at, line: '  .:' }, /^ {0,2}\S/);
  if (root.at > importers.end) throw new Error('pnpm-lock.yaml has no root importer');
  const dep = keyed(root, `      '${PUBLISHED_SKILLS.pkg}':`);
  const specifier = /^ {8}specifier: (\S+)$/.exec(lines[dep + 1] ?? '')?.[1];
  const version = /^ {8}version: (\S+)$/.exec(lines[dep + 2] ?? '')?.[1];
  if (!version || !EXACT_VERSION.test(version) || specifier !== version) throw new Error(`pnpm-lock.yaml resolves ${PUBLISHED_SKILLS.pkg} from ${JSON.stringify(specifier ?? null)} to ${JSON.stringify(version ?? null)}, not to one exact version`);
  const entry = keyed(section({ at: 0, line: 'packages:' }, /^\S/), `  '${PUBLISHED_SKILLS.pkg}@${version}':`);
  const integrity = /^ {4}resolution: \{integrity: (sha512-[A-Za-z0-9+/]{86}==)\}$/.exec(lines[entry + 1] ?? '')?.[1];
  if (!integrity) throw new Error(`pnpm-lock.yaml names no plain sha512 integrity for ${PUBLISHED_SKILLS.pkg}@${version}`);
  return { version, integrity };
}

/** The regular files of an npm tarball, `Map(path → bytes)`. THROWS on any other entry kind, a repeated path or a cut archive. */
export function tarballFiles(bytes) {
  const tar = gunzipSync(bytes, { maxOutputLength: PUBLISHED_SKILLS.maxUnpackedBytes });
  const files = new Map();
  const field = (at, length) => tar.toString('utf8', at, at + length).split('\0')[0];
  let longPath = null;
  for (let at = 0; ; ) {
    if (at + 512 > tar.length) throw new Error('the tarball ends inside an entry');
    if (tar[at] === 0) return files;
    const octal = field(at + 124, 12).trim();
    const size = /^[0-7]+$/.test(octal) ? Number.parseInt(octal, 8) : Number.NaN;
    const kind = field(at + 156, 1);
    const body = tar.subarray(at + 512, at + 512 + size);
    if (!Number.isInteger(size) || body.length !== size) throw new Error('the tarball has an entry of no readable size');
    if (kind === 'x') longPath = /(?:^|\n)\d+ path=([^\n]+)\n/.exec(body.toString('utf8'))?.[1] ?? null;
    else if (kind === '0' || kind === '') {
      const prefix = field(at + 345, 155);
      const path = longPath ?? (prefix ? `${prefix}/${field(at, 100)}` : field(at, 100));
      if (files.has(path)) throw new Error(`the tarball holds ${path} twice`);
      files.set(path, body);
      longPath = null;
    } else if (kind !== '5' && kind !== 'g') throw new Error(`the tarball holds an entry of kind ${JSON.stringify(kind)}`);
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

/** The id git gives these bytes as a blob: equal ids and equal sizes are equal bytes. */
export function gitBlobId(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** The published skill files at one version, `Map('NAME/…' → bytes)`, the tarball's sha512 checked against the registry AND the lock. THROWS on every other outcome. */
export async function fetchPublishedSkills({ version, integrity, fetchImpl = globalThis.fetch }) {
  const { pkg, registry, tarballRoot, timeoutMs, maxTarballBytes } = PUBLISHED_SKILLS;
  const get = async (url, what) => {
    let res;
    try {
      res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new Error(`${registry} did not answer for ${what} (${firstLine(error)})`);
    }
    if (res.status === 404) throw new Error(`${registry} holds no ${what}`);
    if (res.status !== 200) throw new Error(`${registry} answered HTTP ${res.status} for ${what}`);
    return res;
  };
  const held = await (await get(`${registry}/${pkg.replace('/', '%2f')}/${version}`, `${pkg}@${version}`)).json();
  if (held?.name !== pkg || held?.version !== version) throw new Error(`${registry} answered another package for ${pkg}@${version}`);
  if (held.dist?.integrity !== integrity) throw new Error(`the integrity pnpm-lock.yaml names for ${pkg}@${version} is not the registry's`);
  const tarball = Buffer.from(await (await get(`${registry}/${pkg}/-/${pkg.split('/')[1]}-${version}.tgz`, `the tarball of ${pkg}@${version}`)).arrayBuffer());
  if (tarball.length > maxTarballBytes) throw new Error(`the tarball of ${pkg}@${version} is ${tarball.length} bytes, over the ${maxTarballBytes} this reader takes`);
  if (`sha512-${createHash('sha512').update(tarball).digest('base64')}` !== integrity) throw new Error(`the tarball of ${pkg}@${version} does not match its integrity`);
  const skills = new Map();
  for (const [path, bytes] of tarballFiles(tarball)) if (path.startsWith(tarballRoot)) skills.set(path.slice(tarballRoot.length), bytes);
  if (![...skills.keys()].some((f) => f.includes('/'))) throw new Error(`the tarball of ${pkg}@${version} holds no skill folder`);
  return skills;
}

/**
 * Which of `paths` are exact copies at `headSha`: `Map(path → { pureRegeneration, reason })`, the register's provenance
 * shape. `readJson(path)` is the caller's GitHub GET, `{ ok, body, reason }`. Everything is read off ONE commit: its
 * tree gives each file's mode and blob id, and the three naming files are read as blobs of that tree.
 *
 * ⭐ The unit is the FOLDER: a path is lifted only when its skill folder at the head is the published folder whole, the
 * files the pull request does not touch included. Else a pull request that names an older version and changes one file
 * would leave a folder that is no version's. `gone` is the paths the pull request's own file list says are not at the
 * head (`goneAtHeadFrom`): a path the tree lacks and that list does not is a contradiction, never a deletion.
 *
 * FAIL CLOSED, never throws: a read that fails leaves EVERY path governed with that reason; a folder fails alone when it
 * is not the package's, is not listed in `skills-lock.json`, or holds a file more, a file less, other bytes or another mode.
 */
export async function publishedSkillCopies({ slug, headSha, paths, gone = [], readJson, fetchImpl = globalThis.fetch }) {
  const governed = (reason) => ({ pureRegeneration: false, reason });
  try {
    if (!/^[0-9a-f]{40}$/.test(headSha ?? '')) throw new Error('the pull request names no head commit');
    const ask = async (path, what) => {
      const read = await readJson(path);
      if (read?.ok !== true) throw new Error(`${what} could not be read (${read?.reason ?? 'no answer'})`);
      return read.body;
    };
    const tree = await ask(`/repos/${slug}/git/trees/${headSha}?recursive=1`, `the tree of ${headSha.slice(0, 10)}`);
    if (tree?.truncated !== false || !Array.isArray(tree.tree)) throw new Error(`the tree of ${headSha.slice(0, 10)} did not read whole`);
    const atHead = new Map(tree.tree.map((e) => [e?.path, e]));
    const textOf = async (path) => {
      const entry = atHead.get(path);
      if (entry?.type !== 'blob') throw new Error(`the head has no ${path}`);
      const blob = await ask(`/repos/${slug}/git/blobs/${entry.sha}`, path);
      if (blob?.encoding !== 'base64' || typeof blob.content !== 'string') throw new Error(`${path} could not be read (the answer carries no content)`);
      return Buffer.from(blob.content, 'base64').toString('utf8');
    };
    const pinned = pinnedSkillsVersion(await textOf('package.json'));
    const { version, integrity } = lockedSkillsVersion(await textOf('pnpm-lock.yaml'));
    if (pinned !== version) throw new Error(`package.json names ${PUBLISHED_SKILLS.pkg}@${pinned} and pnpm-lock.yaml names ${version}`);
    const listed = JSON.parse(await textOf('skills-lock.json'))?.skills;
    const published = await fetchPublishedSkills({ version, integrity, fetchImpl });
    const folders = new Set([...published.keys()].filter((f) => f.includes('/')).map((f) => f.split('/')[0]));
    const from = `${PUBLISHED_SKILLS.pkg}@${version}`;
    const listedGone = new Set(gone);
    /** Why `path` at the head is not what the package holds there, or null: the same bytes, or neither has it. */
    const differs = (path) => {
      const bytes = published.get(skillCopyOf(path).file);
      const entry = atHead.get(path);
      if (!entry) return bytes ? `it is not at the head, and ${from} ships it` : null;
      if (!bytes) return `${from} has no such file`;
      if (entry.type !== 'blob' || entry.mode !== '100644') return `it is not a regular file at the head (mode ${entry.mode})`;
      return entry.sha !== gitBlobId(bytes) || entry.size !== bytes.length ? `it differs from the file ${from} ships` : null;
    };
    /** The first file of a skill folder, on either side, that is not the published one: `{ path, why }`, or null. */
    const folderDiffers = (name) => {
      const root = `.claude/skills/${name}/`;
      const held = [...atHead].filter(([path, entry]) => path?.startsWith(root) && entry.type !== 'tree').map(([path]) => path);
      const shipped = [...published.keys()].filter((file) => file.startsWith(`${name}/`)).map((file) => `.claude/skills/${file}`);
      for (const path of new Set([...held, ...shipped])) {
        const why = differs(path);
        if (why !== null) return { path, why };
      }
      return null;
    };
    const byFolder = new Map();
    const judge = (path) => {
      const copy = skillCopyOf(path);
      if (copy === null) return governed('it is not a file of a skill folder');
      if (!folders.has(copy.name)) return governed(`${from} has no skill folder \`${copy.name}\``);
      const row = listed && Object.hasOwn(listed, copy.name) ? listed[copy.name] : null;
      if (row?.source !== PUBLISHED_SKILLS.pkg || row.version !== version) return governed(`skills-lock.json does not list \`${copy.name}\` from ${from}`);
      if (!atHead.has(path) && !listedGone.has(path)) return governed('the head does not hold it, and the pull request does not list it as deleted');
      const own = differs(path);
      if (own !== null) return governed(own);
      if (!byFolder.has(copy.name)) byFolder.set(copy.name, folderDiffers(copy.name));
      const other = byFolder.get(copy.name);
      if (other !== null) return governed(`its skill folder is not the one ${from} ships: \`${other.path}\`, ${other.why}`);
      return { pureRegeneration: true, reason: `its skill folder is, file for file and byte for byte, the one ${from} ships` };
    };
    return new Map(paths.map((path) => [path, judge(path)]));
  } catch (error) {
    return new Map((paths ?? []).map((path) => [path, governed(firstLine(error))]));
  }
}
