// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The version the marketplace offers of an app that has no release yet
 * (objectstack#48215).
 *
 * The catalog's `latest_version` is the latest RELEASE, and so is what an
 * install that names no version installs: with pre-releases only, the first is
 * `null` and the second is refused. Such an app is offered at its newest
 * pre-release, said to be one, and everything that asks about a version or
 * installs one then NAMES it.
 *
 * ⛔ Never for an app that has a release, a newer pre-release included: there
 * the page and its requests stay as they are. An answer that does not mark
 * every version a pre-release (`is_prerelease`) is left alone too.
 */

import type { MarketplacePackageVersion, OrgPackageSummary } from './marketplaceApi.js';
import { compareVersionPrecedence } from './versionPrecedence.js';

export function prereleaseOfferOf(
  latestRelease: MarketplacePackageVersion | null | undefined,
  versions: readonly MarketplacePackageVersion[] | null | undefined,
): MarketplacePackageVersion | null {
  if (latestRelease || !versions || versions.length === 0) return null;
  if (!versions.every((v) => v.is_prerelease === true)) return null;
  return versions.reduce((newest, v) => (compareVersionPrecedence(v.version, newest.version) === 1 ? v : newest));
}

/**
 * The same for an organization's own app (objectstack#48431), whose row names
 * that pre-release itself: it has no list of versions. `null` for a row that
 * names none, or that names another version as its latest.
 */
export function orgPrereleaseOfferOf(
  pkg: Pick<OrgPackageSummary, 'latest_version' | 'latest_prerelease'>,
): { id: string; version: string } | null {
  const offer = pkg.latest_prerelease;
  if (!offer?.id || !offer.version || offer.is_prerelease !== true) return null;
  if (pkg.latest_version && pkg.latest_version !== offer.version) return null;
  return { id: offer.id, version: offer.version };
}
