// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** `MAJOR.MINOR.PATCH`, the installed versions the platform's dependency check reads. */
const RELEASE_VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * The version range Studio fills in for a dependency on an installed package
 * (objectstack#44767): a caret on the installed version, so `7.1.0` gives
 * `^7.0.0`.
 *
 * The range always admits the installed version. In a `0.x` version the caret
 * holds the first non-zero part, so `^0.0.0` would refuse `0.4.2`: there the
 * range keeps that part (`^0.4.0`, `^0.0.3`). A version the platform's
 * dependency check cannot read (a pre-release, a partial one, none at all) is
 * admitted by no range, so the answer is `''` and the author fills the box.
 */
export function installedVersionRange(version: unknown): string {
  const m = typeof version === 'string' ? RELEASE_VERSION.exec(version.trim()) : null;
  if (!m) return '';
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (major > 0) return `^${major}.0.0`;
  return minor > 0 ? `^0.${minor}.0` : `^0.0.${patch}`;
}
