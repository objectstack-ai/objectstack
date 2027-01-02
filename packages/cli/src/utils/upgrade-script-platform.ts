// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { lowestAdmittedVersionAbove, rangeAdmitsVersion } from '@objectstack/metadata-core';
import { UPGRADE_SCRIPTS_PLATFORM_RELEASE } from '@objectstack/spec/system';

/**
 * A package with `upgradeScripts` needs a platform that knows the key. An older
 * one would refuse it as an unknown key, and the administrator could not tell
 * what to do; with the release in `engines.platform` the install names both
 * versions. So `os build` writes that release into every package body that
 * carries a script, and into the artifact's own manifest, which the install
 * judges first.
 */

/** A range the needed release does not fit into. `os validate` and `os build` refuse it. */
export interface UpgradeScriptPlatformRefusal {
  /** An author-time diagnostic code (ADR-0112 D6c), not a wire error code. */
  readonly code: 'upgrade-script-platform-range';
  readonly path: string;
  readonly message: string;
}

export interface UpgradeScriptPlatform {
  /** The stack with the ranges raised; the very object given when nothing changed. */
  readonly stack: Record<string, unknown>;
  /** One line per range that was written or raised. */
  readonly raised: readonly string[];
  readonly refusals: readonly UpgradeScriptPlatformRefusal[];
}

type AnyRec = Record<string, unknown>;
const isRec = (v: unknown): v is AnyRec => typeof v === 'object' && v !== null && !Array.isArray(v);
const carries = (body: unknown): boolean => isRec(body) && Array.isArray(body.upgradeScripts) && body.upgradeScripts.length > 0;

const FLOOR = `>=${UPGRADE_SCRIPTS_PLATFORM_RELEASE}`;

/**
 * `range` with every release before the floor taken out: the range itself when
 * it admits none of them, or when no reader can read it (the build warns about
 * that one already, and no install enforces it); `undefined` when nothing is left.
 */
export function raisePlatformRange(range: string): string | undefined {
  if (rangeAdmitsVersion(range, UPGRADE_SCRIPTS_PLATFORM_RELEASE) === null) return range;
  const kept = range.split('||').map((part) => part.trim()).flatMap((part) => {
    const lowest = lowestAdmittedVersionAbove(part, '0.0.0');
    if (lowest !== null && !isBeforeFloor(lowest) && rangeAdmitsVersion(part, '0.0.0') !== true) return [part];
    // A hyphen range takes no comparator beside it: its upper end is what stays.
    const upper = /^\S+\s+-\s+(\S+)$/.exec(part)?.[1];
    const raised = /^(?:[*xX]?|>=\s*[\w.]+)$/.test(part)
      ? FLOOR
      : upper !== undefined ? `${UPGRADE_SCRIPTS_PLATFORM_RELEASE} - ${upper}` : `${FLOOR} ${part}`;
    const admits = rangeAdmitsVersion(raised, UPGRADE_SCRIPTS_PLATFORM_RELEASE) === true
      || lowestAdmittedVersionAbove(raised, UPGRADE_SCRIPTS_PLATFORM_RELEASE) !== null;
    return admits ? [raised] : [];
  });
  return kept.length > 0 ? kept.join(' || ') : undefined;
}

function isBeforeFloor(version: string): boolean {
  const [a, b] = [version, UPGRADE_SCRIPTS_PLATFORM_RELEASE].map((v) => v.split('.').map(Number));
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) < 0;
}

export function requireUpgradeScriptPlatform(stack: Record<string, unknown>): UpgradeScriptPlatform {
  const packages = Array.isArray(stack.packages) ? stack.packages : [];
  const inPackages = packages.map((entry) => carries(isRec(entry) ? entry.manifest : undefined));
  if (!carries(stack) && !inPackages.includes(true)) return { stack, raised: [], refusals: [] };

  const raised: string[] = [];
  const refusals: UpgradeScriptPlatformRefusal[] = [];
  const raise = (manifest: AnyRec, at: string): AnyRec => {
    const engines = isRec(manifest.engines) ? manifest.engines : {};
    const stated = typeof engines.platform === 'string' ? engines.platform.trim() : '';
    const needed = stated === '' ? FLOOR : raisePlatformRange(stated);
    if (needed === undefined) {
      refusals.push({
        code: 'upgrade-script-platform-range',
        path: `${at}.engines.platform`,
        message: `'${stated}' admits no platform release that runs upgrade scripts: they need ${UPGRADE_SCRIPTS_PLATFORM_RELEASE} or later.`,
      });
      return manifest;
    }
    if (needed === stated) return manifest;
    raised.push(`${at}.engines.platform: ${stated === '' ? '' : `'${stated}' became `}'${needed}'`);
    return { ...manifest, engines: { ...engines, platform: needed } };
  };

  const out: Record<string, unknown> = { ...stack };
  if (isRec(stack.manifest)) out.manifest = raise(stack.manifest, 'manifest');
  if (inPackages.includes(true)) {
    out.packages = packages.map((entry, i) => (inPackages[i]
      ? { ...(entry as AnyRec), manifest: raise((entry as { manifest: AnyRec }).manifest, `packages[${i}].manifest`) }
      : entry));
  }
  return raised.length > 0 ? { stack: out, raised, refusals } : { stack, raised, refusals };
}
