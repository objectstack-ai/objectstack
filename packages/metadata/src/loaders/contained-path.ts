// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Where a metadata `(type, name)` lives under a loader's root, or `null` when
 * the pair cannot name a file there.
 *
 * THE RULE: a metadata file read or written by name stays inside the loader's
 * root, under its own type directory. `type` and `name` arrive from callers,
 * so they are checked rather than trusted:
 *
 * - neither may be empty, carry a NUL or a backslash, or be absolute;
 * - no segment may be `node_modules`, begin with `.`, or consist only of dots
 *   and spaces;
 * - `type` is exactly one segment — the directory directly under the root —
 *   and carries no glob metacharacter;
 * - `name` may carry `/` (a compound name addresses a nested file under its
 *   type directory), but every segment is a plain one.
 *
 * The syntactic refusal is backed by a resolved containment check, so a
 * spelling the first half does not foresee still cannot leave the type
 * directory. Both are lexical; {@link realPathInside} and
 * {@link writableDirInside} are the on-disk half. A `null` answer is a miss for a read and a
 * refusal for a write; it never reaches the disk.
 */
export function containedTypeDir(rootDir: string, type: string): string | null {
  if (!isPlainPath(type) || type.includes('/') || TYPE_GLOB_METACHARACTERS.test(type)) return null;

  // Checked resolved, answered in the loader's own `path.join` spelling, so a
  // relative root keeps answering relative paths as it always did.
  return isStrictlyInside(path.resolve(rootDir), path.resolve(rootDir, type)) ? path.join(rootDir, type) : null;
}

/** {@link containedTypeDir}'s file twin: the path of `name + ext` under the type directory, or `null`. */
export function containedItemPath(rootDir: string, type: string, name: string, ext: string): string | null {
  const typeDir = containedTypeDir(rootDir, type);
  if (typeDir === null || !isPlainPath(name)) return null;

  const fileName = `${name}${ext}`;

  return isStrictlyInside(path.resolve(typeDir), path.resolve(typeDir, fileName)) ? path.join(typeDir, fileName) : null;
}

/**
 * The real path of an existing `target` when it is strictly inside the
 * existing `rootDir` with every symbolic link followed, or `null`. A caller
 * reads the path this returns, not `target`.
 */
export async function realPathInside(rootDir: string, target: string): Promise<string | null> {
  try {
    const [realRoot, realTarget] = await Promise.all([fs.realpath(rootDir), fs.realpath(target)]);
    return isStrictlyInside(realRoot, realTarget) ? realTarget : null;
  } catch {
    return null;
  }
}

/**
 * Whether a file may be written in `dir`: the deepest part of `dir` that
 * exists is, with every symbolic link followed, the root itself or inside it.
 */
export async function writableDirInside(rootDir: string, dir: string): Promise<boolean> {
  let realRoot: string;
  try {
    realRoot = await fs.realpath(rootDir);
  } catch {
    return false;
  }
  for (let probe = path.resolve(dir); ; probe = path.dirname(probe)) {
    try {
      const real = await fs.realpath(probe);
      return real === realRoot || isStrictlyInside(realRoot, real);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT' || path.dirname(probe) === probe) return false;
    }
  }
}

/**
 * Whether a file may be written at `target`: nothing exists there, or what
 * exists there is, with every symbolic link followed, inside the root.
 */
export async function writableFileInside(rootDir: string, target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
  }
  return (await realPathInside(rootDir, target)) !== null;
}

/** A temp file name beside `filePath` that no earlier file can hold. */
export function tempPathBeside(filePath: string): string {
  return `${filePath}.${randomUUID()}.tmp`;
}

const TYPE_GLOB_METACHARACTERS = /[*?[\]{}()!+@]/;

const DOTS_AND_SPACES_ONLY = /^[. ]+$/;

/** A relative, `/`-separated path whose every segment is a plain, non-empty name. */
function isPlainPath(value: string): boolean {
  if (typeof value !== 'string' || value === '') return false;
  if (value.includes('\u0000') || value.includes('\\')) return false;
  if (path.isAbsolute(value) || path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) return false;

  return value.split('/').every(isPlainSegment);
}

function isPlainSegment(segment: string): boolean {
  return segment !== ''
    && !segment.startsWith('.')
    && !DOTS_AND_SPACES_ONLY.test(segment)
    && segment !== 'node_modules';
}

function isStrictlyInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);

  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
