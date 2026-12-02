// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as path from 'node:path';

/**
 * Where a metadata `(type, name)` lives under a loader's root, or `null` when
 * the pair cannot name a file there.
 *
 * THE RULE: a metadata file read or written by name stays inside the loader's
 * root, under its own type directory. `type` and `name` arrive from callers
 * (a request path among them), so they are never trusted to be path-shaped
 * the way the layout means:
 *
 * - neither may be empty, carry a NUL, a backslash, an absolute spelling, or
 *   a `.` / `..` segment;
 * - `type` is exactly one segment — the directory directly under the root;
 * - `name` may carry `/` (a compound name addresses a nested file under its
 *   type directory), but every segment is a plain one.
 *
 * The syntactic refusal is backed by a resolved containment check, so a
 * spelling the first half does not foresee still cannot leave the type
 * directory. A `null` answer is a miss for a read and a refusal for a write;
 * it never reaches the disk.
 */
export function containedTypeDir(rootDir: string, type: string): string | null {
  if (!isPlainPath(type) || type.includes('/')) return null;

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

/** A relative, `/`-separated path whose every segment is a plain, non-empty name. */
function isPlainPath(value: string): boolean {
  if (typeof value !== 'string' || value === '') return false;
  if (value.includes('\u0000') || value.includes('\\')) return false;
  if (path.isAbsolute(value) || path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) return false;

  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function isStrictlyInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);

  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
