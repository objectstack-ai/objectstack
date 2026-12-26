// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which strictness counts a change moves, and whether its author confirmed them.
 *
 * ## Why no count is committed
 *
 * The ledger's counts used to be a generated file per source directory. Two pull
 * requests that each add a schema to one directory both rewrote its number line,
 * and GitHub merges with no custom merge driver. Either the lines differed and the
 * second pull request conflicted, or both wrote the same number, git took the line
 * once, and the merged tree carried a wrong count that failed in the merge queue,
 * where nobody can regenerate it. One line per source file has the same fault for
 * two changes to one file, and lines that touch conflict even for two files.
 *
 * So the gate computes the counts and commits none.
 *
 * ## What an author still owes
 *
 * A count that moves means a schema was added, removed or re-postured under a
 * `Class` verdict somebody wrote for the schemas that were there before. The author
 * has to look, and the diff has to show it. The record is one line per moved count
 * in a changeset that the change itself adds:
 *
 *     <!-- strictness-count: api/ sites +1 -->
 *
 * It says how far the count moved, never what it is now. Moves add up, so two
 * changes that are each confirmed are confirmed together. A changeset is one file
 * per change, so two of them never meet, and the release that consumes it removes
 * it: nothing accumulates. An HTML comment stays out of the rendered release notes.
 *
 * `gen:strictness-ledger` writes the lines and `check:strictness-ledger` holds them
 * equal to the moves it measures against the base.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { gitFreeEnv } from '../../../../scripts/git-env.mjs';

import { analyzeSource } from './strictness-ledger';

/** Unit (`api/ sites`, `ui/view.zod.ts strict`) to the signed distance it moved. Never zero. */
export type CountMoves = Map<string, number>;

const SPEC_SRC = 'packages/spec/src';
const CHANGESET_DIR = '.changeset';

/* ----------------------------------------------------------------------- git */

function git(repo: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: gitFreeEnv(),
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Output of a git command that must succeed. A failed read is never an empty answer. */
function must(repo: string, args: string[]): string {
  const r = git(repo, args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

const nulList = (s: string): string[] => s.split('\0').filter(Boolean);

function commitOf(repo: string, rev: string): string | null {
  const r = git(repo, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
  return r.status === 0 ? r.stdout.trim() : null;
}

/** `path` at `rev`, or `null` when that tree has no such file. */
function readAt(repo: string, rev: string, file: string): string | null {
  if (!must(repo, ['ls-tree', '--name-only', rev, '--', file]).trim()) return null;
  return must(repo, ['show', `${rev}:${file}`]);
}

function readNow(repo: string, file: string): string | null {
  const abs = path.join(repo, file);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : null;
}

/** Every path under `dir` whose working-tree content may differ from `base`, untracked files included. */
function changedPaths(repo: string, base: string, dir: string): string[] {
  const tracked = nulList(must(repo, ['diff', '--name-only', '--no-renames', '-z', base, '--', dir]));
  const untracked = nulList(must(repo, ['ls-files', '--others', '--exclude-standard', '-z', '--', dir]));
  return [...new Set([...tracked, ...untracked])].sort();
}

/* ---------------------------------------------------------------- the base */

/**
 * The commit this change is measured against.
 *
 * - A `merge_group` build: the group's own `base_sha`. `origin/main` is behind it,
 *   and would charge this change with the entries ahead of it in the queue.
 * - A `pull_request` build of the merge ref: the ref's first parent, the `main` it
 *   was built on. The event's `base.sha` can be older.
 * - Everywhere else: the merge base with `origin/main`. While a merge is in
 *   progress HEAD is still the tip before it, so the incoming side's merge base is
 *   used when it is the newer one; the incoming moves are then not charged here.
 *
 * Throws when there is no answer. A base that cannot be read is not a pass.
 */
export function resolveCountBase(repo: string, env: NodeJS.ProcessEnv = process.env): string {
  const event = readEvent(env);

  const groupBase = event?.merge_group?.base_sha;
  if (env.GITHUB_EVENT_NAME === 'merge_group' && groupBase) return ensureCommit(repo, groupBase);

  const prHead = event?.pull_request?.head?.sha;
  if (prHead) {
    // From the raw commit: a shallow checkout answers `HEAD^1` with "unknown revision".
    const parents = [...must(repo, ['cat-file', '-p', 'HEAD']).split('\n\n')[0].matchAll(/^parent ([0-9a-f]+)$/gm)];
    if (parents.length === 2 && parents[1][1] === prHead) return ensureCommit(repo, parents[0][1]);
  }

  const branch = event?.pull_request?.base?.ref ?? 'main';
  const upstream = commitOf(repo, `refs/remotes/origin/${branch}`);
  if (!upstream) {
    throw new Error(`there is no origin/${branch} to measure this change against.\n    → git fetch origin ${branch}`);
  }
  const mergeBase = (rev: string): string => {
    const r = git(repo, ['merge-base', rev, upstream]);
    if (r.status !== 0) {
      throw new Error(
        `git finds no merge base of ${rev} and origin/${branch}: this clone's history is cut off.\n` +
          `    → git fetch --unshallow origin ${branch}`,
      );
    }
    return r.stdout.trim();
  };
  const base = mergeBase('HEAD');
  if (!commitOf(repo, 'MERGE_HEAD')) return base;
  const incoming = mergeBase('MERGE_HEAD');
  return git(repo, ['merge-base', '--is-ancestor', base, incoming]).status === 0 ? incoming : base;
}

interface CiEvent {
  merge_group?: { base_sha?: string };
  pull_request?: { base?: { ref?: string }; head?: { sha?: string } };
}

function readEvent(env: NodeJS.ProcessEnv): CiEvent | null {
  const file = env.GITHUB_EVENT_PATH;
  if (!file || !fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as CiEvent;
}

/** A shallow CI checkout does not hold the base commit, so fetch that one commit. */
function ensureCommit(repo: string, sha: string): string {
  const have = commitOf(repo, sha);
  if (have) return have;
  // Only in a clone that is shallow already: `--depth` would cut a full clone's history.
  if (must(repo, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    for (let attempt = 1; attempt <= 3; attempt++) {
      git(repo, ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', sha]);
      const got = commitOf(repo, sha);
      if (got) return got;
    }
  }
  throw new Error(`the base commit ${sha} is not in this checkout and could not be fetched.`);
}

/* ----------------------------------------------------------- measured moves */

export interface MeasuredMoves {
  moves: CountMoves;
  /** Per moved unit, the files whose sites moved it: `api/a.zod.ts (+1)`. */
  files: Map<string, string[]>;
}

/**
 * Every published count that differs between `base` and the working tree.
 *
 * A triaged directory is counted per file and posture, an untriaged one as one site
 * total, because that is what its ledger rows are verdicts about. Both sides are
 * read with the ledger as it is now, so sectioning a directory moves nothing.
 */
export function measureCountMoves(repo: string, base: string, triagedDirs: readonly string[]): MeasuredMoves {
  const triaged = new Set(triagedDirs);
  const moves: CountMoves = new Map();
  const files = new Map<string, string[]>();

  for (const file of changedPaths(repo, base, SPEC_SRC)) {
    const rel = file.slice(SPEC_SRC.length + 1);
    if (!rel.endsWith('.zod.ts') || !rel.includes('/')) continue;
    const dir = rel.slice(0, rel.indexOf('/'));

    const own: CountMoves = new Map();
    const tally = (text: string | null, sign: 1 | -1) => {
      if (text === null) return;
      for (const s of analyzeSource(text, rel)) add(own, triaged.has(dir) ? `${rel} ${s.posture}` : `${dir}/ sites`, sign);
    };
    tally(readAt(repo, base, file), -1);
    tally(readNow(repo, file), 1);

    for (const [unit, n] of own) {
      add(moves, unit, n);
      files.set(unit, [...(files.get(unit) ?? []), `${rel} (${signed(n)})`]);
    }
  }
  return { moves, files };
}

function add(into: CountMoves, unit: string, n: number): void {
  const next = (into.get(unit) ?? 0) + n;
  if (next === 0) into.delete(unit);
  else into.set(unit, next);
}

/* ---------------------------------------------------------- confirmed moves */

const LINE_RE = /^<!-- strictness-count: (\S+ (?:sites|strict|passthrough|catchall|strip)) ([+-][1-9]\d*) -->$/;
const LINE_HINT = 'strictness-count:';

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);

/** The lines that confirm `moves`, in unit order. */
export function confirmationLines(moves: CountMoves): string[] {
  return [...moves]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([unit, n]) => `<!-- ${LINE_HINT} ${unit} ${signed(n)} -->`);
}

function readConfirmations(text: string | null, sign: 1 | -1, into: CountMoves, malformed?: string[]): void {
  for (const line of (text ?? '').split('\n')) {
    if (!line.includes(LINE_HINT)) continue;
    const m = LINE_RE.exec(line.trim());
    if (m) add(into, m[1], sign * Number(m[2]));
    else malformed?.push(line.trim());
  }
}

export interface Confirmed {
  /** What the changesets this change adds or edits confirm. */
  added: CountMoves;
  /** What the changesets it deletes had confirmed, negated. */
  deleted: CountMoves;
  /** Lines that name the marker and do not parse. */
  malformed: string[];
}

function changesetPaths(repo: string, base: string): string[] {
  return changedPaths(repo, base, CHANGESET_DIR).filter((f) => f.endsWith('.md') && !f.endsWith('/README.md'));
}

export function readConfirmedMoves(repo: string, base: string): Confirmed {
  const out: Confirmed = { added: new Map(), deleted: new Map(), malformed: [] };
  for (const file of changesetPaths(repo, base)) {
    const now = readNow(repo, file);
    const problems: string[] = [];
    readConfirmations(now, 1, out.added, problems);
    readConfirmations(readAt(repo, base, file), -1, now === null ? out.deleted : out.added);
    out.malformed.push(...problems.map((l) => `${file}: ${l}`));
  }
  return out;
}

export interface Unconfirmed {
  unit: string;
  moved: number;
  confirmed: number;
}

/**
 * The units whose measured move is not the confirmed one.
 *
 * A deleted changeset is read both ways. A version bump deletes changesets and moves
 * no count; a revert deletes one and takes its counts back with it.
 */
export function unconfirmedMoves(moves: CountMoves, confirmed: Pick<Confirmed, 'added' | 'deleted'>): Unconfirmed[] {
  const out: Unconfirmed[] = [];
  for (const unit of [...new Set([...moves.keys(), ...confirmed.added.keys()])].sort()) {
    const moved = moves.get(unit) ?? 0;
    const added = confirmed.added.get(unit) ?? 0;
    if (moved === added || moved === added + (confirmed.deleted.get(unit) ?? 0)) continue;
    out.push({ unit, moved, confirmed: added });
  }
  return out;
}

/**
 * Rewrite this change's confirmation lines, whole. Only changesets the change adds
 * are touched: one that is on the base belongs to somebody else.
 *
 * Returns the changeset written to, or `null` when counts moved and the change adds
 * no changeset to carry the lines.
 */
export function writeConfirmation(repo: string, base: string, moves: CountMoves): { file: string | null } {
  const own = changesetPaths(repo, base).filter((f) => readNow(repo, f) !== null && readAt(repo, base, f) === null);
  const bare = new Map(own.map((f) => [f, readNow(repo, f)!]));
  for (const [f, text] of bare) {
    if (!text.includes(LINE_HINT)) continue;
    const kept = text.split('\n').filter((l) => !l.includes(LINE_HINT)).join('\n');
    bare.set(f, `${kept.trimEnd()}\n`);
  }

  // The changeset that releases the spec package, when there are several.
  const file = own.find((f) => /^['"]@objectstack\/spec['"]:/m.test(bare.get(f)!)) ?? own[0] ?? null;
  if (file && moves.size) bare.set(file, `${bare.get(file)!.trimEnd()}\n\n${confirmationLines(moves).join('\n')}\n`);

  for (const [f, text] of bare) if (text !== readNow(repo, f)) fs.writeFileSync(path.join(repo, f), text);
  return { file: moves.size ? file : null };
}
