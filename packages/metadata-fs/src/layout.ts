// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Disk layout helpers — see ADR-0008 §10 PR-4 / packages/metadata-fs README.
 *
 *   <root>/<type>/<name>.json     — canonical body
 *   <root>/.objectstack/.log/main.jsonl  — append-only change log
 */

import path from 'node:path';
import type { MetadataType } from '@objectstack/metadata-core';

export interface FsLayout {
  /** Absolute path to the metadata root. */
  root: string;
}

/**
 * The canonical body's path for `(type, name)`, or `null` when the pair cannot
 * name a file under `<root>/<type>/`.
 *
 * THE RULE: an item read or written by name stays inside the store's root,
 * under its own type directory. `type` and `name` come from callers, so they
 * are checked, not trusted: neither may be empty or carry a NUL, a backslash,
 * an absolute spelling or a `.` / `..` segment; `type` is one segment. The
 * syntactic check is backed by a resolved containment check.
 */
export function itemPath(layout: FsLayout, type: MetadataType, name: string): string | null {
  if (!isPlainPath(type) || type.includes('/') || !isPlainPath(name)) return null;
  const dir = path.join(layout.root, type);
  const file = path.join(dir, `${name}.json`);
  const root = path.resolve(layout.root);
  return isStrictlyInside(root, path.resolve(dir)) && isStrictlyInside(path.resolve(dir), path.resolve(file))
    ? file
    : null;
}

/** A relative, `/`-separated path whose every segment is a plain, non-empty name. */
function isPlainPath(value: string): boolean {
  if (typeof value !== 'string' || value === '') return false;
  if (value.includes('\u0000') || value.includes('\\')) return false;
  if (path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) return false;
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function isStrictlyInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export function typeDir(layout: FsLayout, type: MetadataType): string {
  return path.join(layout.root, type);
}

export function logDir(layout: FsLayout): string {
  return path.join(layout.root, '.objectstack', '.log');
}

export function logFile(layout: FsLayout): string {
  // Single change log per filesystem root (branching is a Git concern,
  // not a metadata-layer concern).
  return path.join(logDir(layout), `main.jsonl`);
}

/** Parse a path like ".../view/case_grid.json" into {type, name}. */
export function parseItemPath(
  layout: FsLayout,
  absPath: string,
): { type: string; name: string } | null {
  const rel = path.relative(layout.root, absPath);
  if (rel.startsWith('..') || rel.startsWith('.objectstack')) return null;
  const segments = rel.split(path.sep);
  if (segments.length !== 2) return null;
  const type = segments[0]!;
  const file = segments[1]!;
  if (!file.endsWith('.json')) return null;
  const name = file.slice(0, -'.json'.length);
  return { type, name };
}
