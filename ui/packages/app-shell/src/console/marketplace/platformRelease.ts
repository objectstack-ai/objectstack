// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words for an app whose declared ObjectStack release (`engines.platform`)
 * this system does not run (objectstack#47767). One reading for the catalog
 * row's verdict, the install door's refusal and the installed app's listing.
 * ⛔ No range is compared here: the server judged it and gives the versions.
 */

const K = 'marketplace.install.refused';

/** The server's closed shape (`PlatformUnmet` in `@objectstack/metadata-core`). */
export interface PlatformUnmet {
  platformVersion: string;
  /** Each package of the app whose range is not met. */
  unmet: ReadonlyArray<{ packageId: string; requiredRange: string }>;
  /** The release to upgrade to; absent when no newer one would do. */
  minimumVersion?: string;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The values as the server sent them, or `null` when they are not all there. */
export function readPlatformUnmet(v: unknown): PlatformUnmet | null {
  if (!isRecord(v) || !isText(v.platformVersion) || !Array.isArray(v.unmet)) return null;
  const unmet = v.unmet.filter((u): u is { packageId: string; requiredRange: string } => (
    isRecord(u) && isText(u.packageId) && isText(u.requiredRange)
  ));
  if (unmet.length === 0) return null;
  return { platformVersion: v.platformVersion, unmet, ...(isText(v.minimumVersion) ? { minimumVersion: v.minimumVersion } : {}) };
}

/** One sentence: what the app needs and what runs here. */
export function platformNeedText(
  t: Translate,
  { platformVersion, minimumVersion, requiredRange }: { platformVersion: string; minimumVersion?: string; requiredRange: string },
  { running = false }: { running?: boolean } = {},
): string {
  return minimumVersion !== undefined
    ? t(`${K}.${running ? 'platformRunningMinimum' : 'platformMinimum'}`, { minimumVersion, platformVersion })
    : t(`${K}.${running ? 'platformRunningRange' : 'platformRange'}`, { requiredRange, platformVersion });
}

/** {@link platformNeedText} for a catalog row's verdict, or `null` when it carries no versions. */
export function rowNeedText(t: Translate, check: unknown): string | null {
  if (!isRecord(check) || !isText(check.platformVersion) || !isText(check.requiredRange)) return null;
  const { platformVersion, requiredRange, minimumVersion } = check;
  return platformNeedText(t, { platformVersion, requiredRange, ...(isText(minimumVersion) ? { minimumVersion } : {}) });
}

/** {@link platformNeedText}, and a second line that names every package that asks for it. */
export function platformUnmetText(t: Translate, { unmet, ...versions }: PlatformUnmet, options?: { running?: boolean }): string {
  const requiredRange = [...new Set(unmet.map((u) => u.requiredRange))].join(', ');
  const packages = unmet.map((u) => `${u.packageId} (${u.requiredRange})`).join(', ');
  return `${platformNeedText(t, { ...versions, requiredRange }, options)}\n${t(`${K}.platformAskedBy`, { packages })}`;
}
