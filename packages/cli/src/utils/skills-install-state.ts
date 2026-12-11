// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What `os skills install` wrote into an agent's skills directory, and how the
 * directory compares with it — the record `update` and `status` read to tell
 * the catalog's skills from the user's own.
 *
 * ## The record
 *
 * {@link SKILLS_MANIFEST_FILE}, beside the skills it describes: the package,
 * the version, and every file of every catalog skill with its SHA-256. A skill
 * directory the record does not name is the user's: ⛔ `update` never writes,
 * replaces or removes one, and `install` replaces a same-named one only when
 * told to (`--force`), naming it.
 *
 * ## The comparison ({@link inspectSkillsDir})
 *
 *  - `missing` — a recorded skill whose directory is gone;
 *  - `modified` — a recorded skill with a file changed, removed or added;
 *  - `extra` — a skill directory the record does not name (the user's own,
 *    reported and left alone).
 *
 * ## The write ({@link applySkillsWrite})
 *
 * Staged, swapped by rename, recorded last — so a write that fails partway
 * (disk full, permission, a locked file) leaves the previous catalog and its
 * record exactly as they were, and a plain `update` simply runs again:
 *
 *  1. every new skill directory is written into a staging directory inside
 *     `dir` ({@link SKILLS_STAGING_PREFIX}, hidden, so on the same filesystem
 *     and never read as a skill);
 *  2. each touched skill directory is renamed aside into the staging directory
 *     and its staged copy renamed into place;
 *  3. the old record is renamed aside, and the new one is written into the
 *     staging directory and renamed into place.
 *
 * Any failure in 1–3 undoes the renames already done, newest first, so it is
 * all or nothing across the skills: the record never names a directory the
 * failure removed, nor a directory at a version it does not record. The
 * staging directory goes last; one a killed run left behind is hidden, so
 * `status` and the plan ignore it.
 *
 * A run killed during the swap (SIGKILL, power loss, Ctrl+C) runs no undo.
 * So every rename of steps 2–3 is written, in order, to a journal in the
 * staging directory before the first one ({@link SKILLS_SWAP_JOURNAL}), and
 * the next write reads it first ({@link recoverInterruptedSkillsWrite}): a
 * swap whose last rename (the record) happened is complete and its leftovers
 * go; any other is undone, newest step first, so `dir` is back at the previous
 * catalog and its record before the plan is computed — never a mix of the two,
 * and the moved-aside copies are restored rather than deleted.
 */

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { SKILLS_PACKAGE, SKILL_NAME, isExactVersion, isSafePathSegment, type SkillsCatalog } from './skills-catalog.js';

/** The swap journal's file name, inside a staging directory (see the module header). */
export const SKILLS_SWAP_JOURNAL = 'swap-journal.json';

/** Beside the journal: one byte appended after each of its renames ran. */
export const SKILLS_SWAP_PROGRESS = 'swap-progress';

/** The record's file name, inside the skills directory. */
export const SKILLS_MANIFEST_FILE = '.objectstack-skills.json';

/**
 * The name prefix of the staging directory a write builds inside the skills
 * directory. Hidden (a skill name starts with a letter or a digit), so neither
 * an agent nor {@link inspectSkillsDir} reads it as a skill.
 */
export const SKILLS_STAGING_PREFIX = '.objectstack-skills-staging-';

/** Where a Claude Code project keeps its skills, relative to the working directory. */
export const DEFAULT_SKILLS_DIR = join('.claude', 'skills');

/** The record `install` writes and `update` rewrites. */
export interface SkillsManifest {
  package: typeof SKILLS_PACKAGE;
  version: string;
  /** Skill name → path inside the skill → `sha256` hex of its bytes. */
  skills: Record<string, Record<string, string>>;
}

/** One recorded skill that no longer matches the record. */
export interface ModifiedSkill {
  skill: string;
  /** Recorded files whose bytes differ. */
  changed: string[];
  /** Recorded files that are gone. */
  removed: string[];
  /** Files the record does not name. */
  added: string[];
}

export interface SkillsDirInspection {
  missing: string[];
  modified: ModifiedSkill[];
  extra: string[];
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The record for a catalog, as `install` / `update` write it. */
export function manifestForCatalog(catalog: SkillsCatalog): SkillsManifest {
  const skills: Record<string, Record<string, string>> = {};
  for (const [name, files] of catalog.skills) {
    skills[name] = Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)).map(([path, bytes]) => [path, sha256(bytes)]));
  }
  return { package: SKILLS_PACKAGE, version: catalog.version, skills };
}

/**
 * The record in `dir`, or `null` when there is none. Throws a plain `Error`
 * naming the file when it is there but is not a record this command wrote:
 * reading half a record would let `update` touch skills it did not install.
 */
export function readSkillsManifest(dir: string): SkillsManifest | null {
  const file = join(dir, SKILLS_MANIFEST_FILE);
  if (!existsSync(file)) return null;
  const refuse = (problem: string) => new Error(
    `${file} ${problem} It is the record \`os skills install\` writes; remove it and run \`os skills install\` again.`,
  );
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw refuse(`is not JSON (${(error as Error).message}).`);
  }
  const record = raw as Partial<SkillsManifest> | null;
  if (!record || typeof record !== 'object' || record.package !== SKILLS_PACKAGE
    || typeof record.version !== 'string' || !isExactVersion(record.version)
    || !record.skills || typeof record.skills !== 'object' || Array.isArray(record.skills)) {
    throw refuse(`does not record ${SKILLS_PACKAGE} at an exact version with its skills.`);
  }
  for (const [name, files] of Object.entries(record.skills)) {
    const bad = !SKILL_NAME.test(name) || !files || typeof files !== 'object' || Array.isArray(files)
      || Object.entries(files).some(([path, hash]) => typeof hash !== 'string' || !path.split('/').every(isSafePathSegment));
    if (bad) throw refuse(`records the skill '${name}' in a shape it cannot read.`);
  }
  return record as SkillsManifest;
}

/** Every file under `root`, as `/`-separated paths relative to it. */
function listFiles(root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    out.push(relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'));
  }
  return out.sort();
}

/** The skill directories in `dir`: every directory that is not hidden. */
function skillDirectories(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
}

/** How one recorded skill on disk differs from its record, or `undefined` when it matches. */
function compareSkill(dir: string, skill: string, recorded: Record<string, string>): ModifiedSkill | undefined {
  const root = join(dir, skill);
  const onDisk = new Set(listFiles(root));
  const changed: string[] = [];
  const removed: string[] = [];
  for (const [path, hash] of Object.entries(recorded)) {
    if (!onDisk.has(path)) { removed.push(path); continue; }
    if (sha256(readFileSync(join(root, path))) !== hash) changed.push(path);
  }
  const added = [...onDisk].filter((path) => !(path in recorded));
  if (changed.length + removed.length + added.length === 0) return undefined;
  return { skill, changed: changed.sort(), removed: removed.sort(), added };
}

/** How `dir` compares with `manifest` (see the module header). With no record, every skill directory is extra. */
export function inspectSkillsDir(dir: string, manifest: SkillsManifest | null): SkillsDirInspection {
  const recorded = manifest?.skills ?? {};
  const missing: string[] = [];
  const modified: ModifiedSkill[] = [];
  for (const [skill, files] of Object.entries(recorded).sort(([a], [b]) => a.localeCompare(b))) {
    const root = join(dir, skill);
    if (!existsSync(root) || !statSync(root).isDirectory()) { missing.push(skill); continue; }
    const drift = compareSkill(dir, skill, files);
    if (drift) modified.push(drift);
  }
  const extra = skillDirectories(dir).filter((name) => !(name in recorded));
  return { missing, modified, extra };
}

/** What writing a catalog over `dir` would do. */
export interface SkillsWritePlan {
  /** Catalog skills written where no directory of that name was. */
  added: string[];
  /** Recorded skills rewritten at the new version. */
  replaced: string[];
  /** Recorded skills the new version no longer ships: removed. */
  dropped: string[];
  /** Directories the record does not name that share a catalog skill's name. */
  conflicts: string[];
}

/** The plan for writing `catalog` into `dir`, whose current record is `manifest`. */
export function planSkillsWrite(dir: string, catalog: SkillsCatalog, manifest: SkillsManifest | null): SkillsWritePlan {
  const recorded = manifest?.skills ?? {};
  const present = new Set(skillDirectories(dir));
  const added: string[] = [];
  const replaced: string[] = [];
  const conflicts: string[] = [];
  for (const name of catalog.skills.keys()) {
    if (name in recorded) replaced.push(name);
    else if (present.has(name) || existsSync(join(dir, name))) conflicts.push(name);
    else added.push(name);
  }
  const dropped = Object.keys(recorded).filter((name) => !catalog.skills.has(name)).sort();
  return { added, replaced, dropped, conflicts };
}

/**
 * `target` resolved, refused unless it lies strictly under `root`: the last
 * guard between a catalog path and the disk, whatever the reader admitted.
 */
function underRoot(root: string, target: string): string {
  const base = resolve(root);
  const resolved = resolve(target);
  if (!resolved.startsWith(base + sep)) {
    throw new Error(`Refusing to write ${resolved}: it resolves outside the skills directory ${base}. Nothing outside it is touched.`);
  }
  return resolved;
}

/** One undoable rename of {@link applySkillsWrite}'s swap. */
interface SwapStep {
  from: string;
  to: string;
}

/**
 * Write `catalog` into `dir` along `plan`: remove each dropped skill, replace
 * each recorded one and each conflict (the caller decided those may go), add
 * the rest, then write the record last. Only directories the plan names are
 * touched, and a failure partway leaves `dir` as it was (see the module
 * header), rethrowing the failure.
 */
export function applySkillsWrite(dir: string, catalog: SkillsCatalog, plan: SkillsWritePlan): SkillsManifest {
  // Every target is judged before the first write, so a refusal leaves the directory as it was.
  const dropped = plan.dropped.map((name) => ({ name, root: underRoot(dir, join(dir, name)) }));
  const writes = [...catalog.skills].map(([name, files]) => {
    const root = underRoot(dir, join(dir, name));
    return { name, root, files: [...files].map(([path, bytes]) => ({ rel: relative(root, underRoot(root, join(root, ...path.split('/')))), bytes })) };
  });
  const manifest = manifestForCatalog(catalog);

  mkdirSync(dir, { recursive: true });
  removeStagingLeftovers(dir);
  const staging = mkdtempSync(join(dir, SKILLS_STAGING_PREFIX));
  const staged = join(staging, 'new');
  const aside = join(staging, 'old');
  const done: SwapStep[] = [];
  const move = (from: string, to: string) => {
    renameSync(from, to);
    done.push({ from, to });
  };
  try {
    for (const { name, files } of writes) {
      for (const { rel, bytes } of files) {
        const target = join(staged, name, rel);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes);
      }
    }
    mkdirSync(aside);
    // Every rename of the swap, in order, journaled before the first one runs.
    const record = join(staging, SKILLS_MANIFEST_FILE);
    const liveRecord = join(dir, SKILLS_MANIFEST_FILE);
    const steps: SwapStep[] = [];
    for (const { name, root } of dropped) {
      if (existsSync(root)) steps.push({ from: root, to: join(aside, name) });
    }
    for (const { name, root } of writes) {
      if (existsSync(root)) steps.push({ from: root, to: join(aside, name) });
      steps.push({ from: join(staged, name), to: root });
    }
    if (existsSync(liveRecord)) steps.push({ from: liveRecord, to: join(aside, SKILLS_MANIFEST_FILE) });
    steps.push({ from: record, to: liveRecord });
    writeSwapJournal(staging, dir, steps);
    const progress = join(staging, SKILLS_SWAP_PROGRESS);
    for (const step of steps) {
      if (step.from === record) writeFileSync(record, `${JSON.stringify(manifest, null, 2)}\n`);
      move(step.from, step.to);
      appendFileSync(progress, '.');
    }
  } catch (error) {
    const stuck = undoSwap(done);
    // The undo has run: the journal must not be replayed over steps it already reversed.
    forgetSwapJournal(staging);
    if (stuck.length === 0) removeStaging(staging);
    else {
      (error as Error).message += ` Restoring the previous skills failed too (${stuck.join('; ')}); `
        + `their copies are in ${aside}: move them back into ${dir} before running \`os skills\` again.`;
    }
    throw error;
  }
  removeStaging(staging);
  return manifest;
}

/**
 * Remove a staging directory, best effort: one that will not go is hidden and
 * read by nothing, and the next write removes it ({@link removeStagingLeftovers}),
 * so its failure never masks the outcome of the write it served.
 */
function removeStaging(staging: string): void {
  try {
    rmSync(staging, { recursive: true, force: true });
  } catch {
    // Left for the next write.
  }
}

/** Undo `done`, newest first, trying every step; the steps that could not be undone, described. */
function undoSwap(done: SwapStep[]): string[] {
  const stuck: string[] = [];
  for (const { from, to } of [...done].reverse()) {
    try {
      renameSync(to, from);
    } catch (error) {
      stuck.push(`${to} → ${from}: ${(error as Error).message}`);
    }
  }
  return stuck;
}

/** The journal's steps, as paths relative to the skills directory. */
interface SwapJournal {
  steps: SwapStep[];
}

/** Write `steps` to `staging`'s journal, durably, before the first of them runs. */
function writeSwapJournal(staging: string, dir: string, steps: SwapStep[]): void {
  const journal: SwapJournal = { steps: steps.map(({ from, to }) => ({ from: relative(dir, from), to: relative(dir, to) })) };
  const tmp = join(staging, `${SKILLS_SWAP_JOURNAL}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(journal)}\n`);
  renameSync(tmp, join(staging, SKILLS_SWAP_JOURNAL));
}

/** Drop `staging`'s journal and progress, best effort: a staging directory without them is only removed. */
function forgetSwapJournal(staging: string): void {
  for (const name of [SKILLS_SWAP_JOURNAL, SKILLS_SWAP_PROGRESS]) {
    try {
      rmSync(join(staging, name), { force: true });
    } catch {
      // A journal that will not go is still replayed: no worse than before the undo.
    }
  }
}

/** A staging directory's journal, its steps resolved under `dir`; `null` when it has none or it does not read. */
function readSwapJournal(staging: string, dir: string): SwapStep[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(staging, SKILLS_SWAP_JOURNAL), 'utf8'));
  } catch {
    return null;
  }
  const steps = (parsed as Partial<SwapJournal> | null)?.steps;
  if (!Array.isArray(steps)) return null;
  const out: SwapStep[] = [];
  for (const step of steps) {
    if (typeof step?.from !== 'string' || typeof step?.to !== 'string') return null;
    // A journal names only paths under `dir`; one that does not is not replayed.
    try {
      out.push({ from: underRoot(dir, join(dir, step.from)), to: underRoot(dir, join(dir, step.to)) });
    } catch {
      return null;
    }
  }
  return out;
}

/**
 * How many of `steps` ran: the progress file's count, plus the one step a kill
 * between a rename and its progress byte leaves unrecorded. That step is read
 * off the disk (its source gone, its target there), which is sound for the
 * next step only: no later rename has run to reoccupy its paths.
 */
function stepsRun(staging: string, steps: SwapStep[]): number {
  let n = 0;
  try {
    n = Math.min(statSync(join(staging, SKILLS_SWAP_PROGRESS)).size, steps.length);
  } catch {
    n = 0;
  }
  const next = steps[n];
  if (next && !existsSync(next.from) && existsSync(next.to)) n += 1;
  return n;
}

/**
 * Finish what a write killed during its swap left in `dir`, before anything
 * reads the record (see the module header). For each staging directory a
 * killed write left: when its journal's last step (the record) ran, the write
 * completed and the directory only goes; otherwise every step that ran is
 * undone, newest first, so the previous catalog and its record are back in
 * place; then the directory goes. A staging directory with no journal was
 * killed before its first rename and only goes. One whose undo cannot finish
 * is left, and the failure is thrown naming it, so nothing is deleted that
 * still holds a skill's only copy.
 */
export function recoverInterruptedSkillsWrite(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(SKILLS_STAGING_PREFIX)) continue;
    const staging = join(dir, entry.name);
    const steps = readSwapJournal(staging, dir);
    const run = steps ? stepsRun(staging, steps) : 0;
    if (steps && run < steps.length) {
      const stuck = undoSwap(steps.slice(0, run));
      if (stuck.length > 0) {
        throw new Error(
          `An earlier \`os skills\` write in ${dir} was interrupted, and undoing it failed (${stuck.join('; ')}); `
          + `the previous copies are in ${join(staging, 'old')}: move them back into ${dir} before running \`os skills\` again.`,
        );
      }
    }
    rmSync(staging, { recursive: true, force: true });
  }
}

/** Remove the staging directories an earlier, killed write left in `dir`, after finishing any interrupted swap. */
function removeStagingLeftovers(dir: string): void {
  recoverInterruptedSkillsWrite(dir);
}

/** One line per modified skill, for the text face: what changed, was removed or was added. */
export function describeModifiedSkill(m: ModifiedSkill): string {
  const parts = [
    m.changed.length ? `changed ${m.changed.join(', ')}` : '',
    m.removed.length ? `removed ${m.removed.join(', ')}` : '',
    m.added.length ? `added ${m.added.join(', ')}` : '',
  ].filter(Boolean);
  return `${m.skill}: ${parts.join('; ')}`;
}
