// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared output sink for the spec's generators.
 *
 * Every generated file goes through `emit()`, every wholesale-regenerated
 * folder through `manageDir()`. Nothing touches the output tree until
 * `flush()`, so the write and `--check` modes run byte-for-byte identical
 * generation logic and differ only in the final disposition — write to disk,
 * or compare against it. That shared path is what makes `--check` trustworthy:
 * it cannot pass on output a real run wouldn't produce, because it *is* the
 * real run minus the writes.
 *
 * `--check` reports three kinds of drift:
 *   +  emitted but absent on disk        (spec added it)
 *   ~  emitted and different on disk     (spec changed it)
 *   -  on disk, owned, and not emitted   (spec no longer defines it)
 *
 * The third kind is why `manageDir()` exists. A generator that wipes its
 * output folder before rewriting will delete such a file on the next real run,
 * so the check must fail on it too. `git diff --exit-code` cannot see this
 * class at all — a stale *untracked* leftover is invisible to it.
 *
 * ## `--generated-manifest=<file>` — the output set, declared by the generator
 *
 * The governed-merge register (`scripts/pm/check-governed-merges.mjs`) carves
 * generator-owned files inside `skills/**` out of the human-merge fork
 * (maintainer ruling 2026-08-25, #11705). That carve-out is granted per FILE
 * and only on proof, and the proof has two halves: the bytes must match (the
 * `--check` run above answers that), and the path must be one this generator
 * actually writes. The second half cannot be answered from the checker's side
 * without hand-copying a path list — exactly what the ruling forbids — so the
 * generator answers it: with this flag, `flush()` writes the repo-relative
 * paths of everything it emitted, as JSON, to the given file.
 *
 * Nothing about generation changes: the manifest is written from the same
 * `emitted` map the write and `--check` dispositions read, so it cannot name a
 * file a real run would not produce, and it is written BEFORE any drift exit so
 * a failing check still reports what it was checking. The flag only ever writes
 * to the path the caller names — never into the repo.
 */

import fs from 'fs';
import path from 'path';

/** Decides which on-disk paths a managed dir's regeneration owns. */
export type Owns = (absPath: string) => boolean;

/** The flag that asks `flush()` to declare its output set. */
export const MANIFEST_FLAG = '--generated-manifest=';

/**
 * The in-page half of `manageDir()`'s claim — the ONE spelling of it.
 *
 * `manageDir()` deletes what it owns before rewriting, so a hand edit anywhere
 * under a managed tree is discarded by the next generator run with no gate red
 * and no conflict: the checker re-derives the tree and then reports it current.
 * This line is the only signal a contributor opening the page gets, so every
 * generated page must carry it — and from here, not from a copy, because a
 * second spelling is how a tree ends up with two populations of page (one
 * warned, one not) and nothing able to tell them apart.
 */
export const AUTO_GENERATED_BANNER =
  `{/* ⚠️  AUTO-GENERATED — DO NOT EDIT. Run build-docs.ts to regenerate. Hand-written docs live in the module folders under content/docs/. */}\n\n`;

/**
 * The same claim on a page published as plain markdown in the repository
 * (`lib/reference-placement.ts`). GitHub renders an MDX comment as literal
 * text, so the line is an HTML comment there: invisible on the rendered page,
 * the first thing a contributor sees in the source they would edit.
 */
export const AUTO_GENERATED_BANNER_MD =
  `<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->\n\n`;

/** Where to write the output manifest, or null when the flag is absent. */
export function manifestPathFromArgv(argv: string[] = process.argv): string | null {
  const flag = argv.find((a) => a.startsWith(MANIFEST_FLAG));
  return flag ? flag.slice(MANIFEST_FLAG.length) : null;
}

export interface FlushOptions {
  /** Human name of the generated surface, for drift messages. */
  surface: string;
  /** Shell line that regenerates + stages the surface. */
  regenerate: string;
  /**
   * Guard against a vacuously-green check. A run whose inputs failed to load
   * emits nothing, and "nothing differs" would read as success — the gate
   * would pass while checking nothing at all. Return a message to fail with,
   * or null when the inputs look sane.
   */
  guard?: () => string | null;
}

export function createSink(options: { check: boolean; repoRoot: string; manifestPath?: string | null }) {
  const { check, repoRoot } = options;
  const manifestPath = options.manifestPath !== undefined ? options.manifestPath : manifestPathFromArgv();

  /** Absolute path → intended content. */
  const emitted = new Map<string, string>();
  /** Absolute dir → predicate for the paths its regeneration owns. */
  const managed = new Map<string, Owns>();

  const rel = (p: string) => path.relative(repoRoot, p);

  function emit(filePath: string, content: string): void {
    emitted.set(path.resolve(filePath), content);
  }

  /**
   * Mark `dir` as regenerated wholesale. `owns` narrows that to part of the
   * folder when the generator only replaces some entries and leaves the rest
   * (hand-written files, another generator's output) alone; it defaults to the
   * whole tree.
   */
  function manageDir(dir: string, owns: Owns = () => true): void {
    managed.set(path.resolve(dir), owns);
  }

  /**
   * Whether this run generated `filePath`. For a generator whose later output
   * depends on its earlier output — e.g. an index that links only the pages
   * that got generated — ask this rather than the disk. In write mode the two
   * agree (the folder was just wiped and rewritten), but under `--check`
   * nothing is written and the disk still holds the stale tree, so reading it
   * would make the check diverge from the run it is meant to model.
   */
  function wasEmitted(filePath: string): boolean {
    return emitted.has(path.resolve(filePath));
  }

  function walk(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      return e.isDirectory() ? walk(full) : [full];
    });
  }

  /** Every on-disk path a real run would delete before rewriting. */
  function ownedOnDisk(): string[] {
    return [...managed].flatMap(([dir, owns]) => walk(dir).filter(owns));
  }

  /** Remove now-empty dirs left behind after deleting owned files. */
  function pruneEmptyDirs(root: string): void {
    if (!fs.existsSync(root)) return;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const child = path.join(root, entry.name);
      pruneEmptyDirs(child);
      if (fs.readdirSync(child).length === 0) fs.rmdirSync(child);
    }
  }

  /** Repo-relative, POSIX-spelled, sorted — the paths a real run writes. */
  function declaredOutputs(): string[] {
    return [...emitted.keys()].map((f) => rel(f).split(path.sep).join('/')).sort();
  }

  function flush(opts: FlushOptions): void {
    // Before the guard and before any drift exit: a check that is about to fail
    // must still be able to say WHAT it was checking, and the caller reads this
    // file alongside the exit code rather than instead of it.
    if (manifestPath) {
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({ surface: opts.surface, mode: check ? 'check' : 'write', outputs: declaredOutputs() }, null, 2) + '\n',
      );
    }

    const failure = opts.guard?.();
    if (failure) {
      console.error(`\n✗ ${failure}\n`);
      process.exit(1);
    }

    if (!check) {
      for (const file of ownedOnDisk()) fs.rmSync(file, { force: true });
      for (const dir of managed.keys()) pruneEmptyDirs(dir);
      for (const [file, content] of emitted) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      }
      console.log(`\n✅ Generated ${emitted.size} files`);
      return;
    }

    const added: string[] = [];
    const changed: string[] = [];
    for (const [file, content] of emitted) {
      if (!fs.existsSync(file)) added.push(rel(file));
      else if (fs.readFileSync(file, 'utf-8') !== content) changed.push(rel(file));
    }
    const stale = ownedOnDisk()
      .filter((f) => !emitted.has(path.resolve(f)))
      .map(rel);

    const drift = [
      ...added.map((f) => `  + ${f} (missing — spec adds it)`),
      ...changed.map((f) => `  ~ ${f} (out of date)`),
      ...stale.map((f) => `  - ${f} (stale — spec no longer defines it)`),
    ];

    if (drift.length === 0) {
      console.log(`✅ ${emitted.size} generated files in sync with packages/spec`);
      return;
    }

    console.error(
      `\n✗ ${opts.surface} is out of date with packages/spec:\n\n` +
        drift.join('\n') +
        `\n\nThese files are GENERATED — do not hand-edit them. Regenerate and commit:\n\n` +
        `${opts.regenerate}\n`,
    );
    process.exit(1);
  }

  return { emit, manageDir, wasEmitted, declaredOutputs, flush };
}
