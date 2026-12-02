// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as fs from 'node:fs/promises';
import * as path from 'node:path';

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
 *   and spaces (which some filesystems trim to another name);
 * - `type` is exactly one segment — the directory directly under the root —
 *   and carries no glob metacharacter, because a walk of the type directory
 *   is a glob;
 * - `name` may carry `/` (a compound name addresses a nested file under its
 *   type directory), but every segment is a plain one.
 *
 * The syntactic refusal is backed by a resolved containment check, so a
 * spelling the first half does not foresee still cannot leave the type
 * directory. Both are LEXICAL; {@link isOnDiskInside} is the on-disk half,
 * which follows symbolic links. A `null` answer is a miss for a read and a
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
 * Whether an existing `target` is, once every symbolic link is followed,
 * strictly inside the existing `rootDir`. `false` when either cannot be
 * resolved: a path that cannot be shown to be inside is not inside.
 */
export async function isOnDiskInside(rootDir: string, target: string): Promise<boolean> {
  try {
    const [realRoot, realTarget] = await Promise.all([fs.realpath(rootDir), fs.realpath(target)]);
    return isStrictlyInside(realRoot, realTarget);
  } catch {
    return false;
  }
}

/** The characters `glob` reads as pattern syntax rather than as a directory name. */
const TYPE_GLOB_METACHARACTERS = /[*?[\]{}()!+@]/;

/** A segment that some filesystems trim to another name, or to nothing. */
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
