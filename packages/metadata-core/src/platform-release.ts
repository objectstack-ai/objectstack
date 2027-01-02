// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `engines.platform` against the running platform release.
 *
 * The protocol handshake (`protocol-handshake.ts`, ADR-0087 D1) compares
 * majors, so it cannot tell 19.0 from 19.1. An app that needs something a minor
 * added passed it and was then refused for the first key the older release did
 * not know. This check reads the release range the app declares, minor and
 * patch included, and refuses the install with the two versions.
 *
 * - **Beside the handshake, never in place of it.** Every install door runs it
 *   right after `assertProtocolCompat`, so no answer of the handshake changes.
 * - **Every package counts.** The app's own manifest and each
 *   `packages[].manifest` of an app of several packages.
 * - **The running release is the installed platform packages' own version**
 *   ({@link resolveInstalledSpecVersion}: the platform ships one version).
 *   ⛔ Never `OS_RUNTIME_VERSION`, which names an image or a commit (ADR-0146).
 * - **A prerelease counts as its release**: `19.2.0-next.3` meets `>=19.2.0`.
 * - **Only a positive determination refuses.** A range or a release that cannot
 *   be read admits the install, with a warning.
 * - **Install acts only.** A start keeps loading what is installed and says so
 *   ({@link describePlatformUnmetAtStart}).
 */

import { resolveInstalledSpecVersion } from './artifact-forward-conversion.js';
import { MetadataError } from './errors.js';
import { lowestAdmittedVersionAbove, rangeAdmitsVersion, type WarnFn } from './protocol-handshake.js';

/** One package's `engines.platform`, as declared. */
export interface PlatformRequirement {
  packageId: string;
  requiredRange: string;
}

/** What {@link checkPlatformRelease} found. */
export interface PlatformReleaseCheck {
  /** The running release, as the platform packages state it; `null` when it cannot be read. */
  platformVersion: string | null;
  /** The declared ranges the running release is outside of, in declaration order. */
  unmet: PlatformRequirement[];
  /** The declared ranges that could not be judged: the range, or the running release, cannot be read. */
  unread: PlatformRequirement[];
  /**
   * The lowest release every package of the app runs on, when it is above the
   * running one: "needs X or later". Absent when nothing is unmet, and when no
   * newer release would do (the app is for an older platform).
   */
  minimumVersion?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Every `engines.platform` an install body declares: its own (nested under
 * `manifest` in a compiled artifact, or at the top of a flat body), then each
 * `packages[].manifest`. A value that is not a text is left to the manifest
 * schema, which refuses it by name.
 */
function declaredPlatformRequirements(body: unknown): PlatformRequirement[] {
  if (!isRecord(body)) return [];
  const packages = Array.isArray(body.packages) ? body.packages : [];
  const manifests = [
    isRecord(body.manifest) ? { ...body.manifest, ...body } : body,
    ...packages.map((entry) => (isRecord(entry) ? entry.manifest : undefined)),
  ];
  const found: PlatformRequirement[] = [];
  for (const manifest of manifests) {
    if (!isRecord(manifest) || !isRecord(manifest.engines)) continue;
    const requiredRange = typeof manifest.engines.platform === 'string' ? manifest.engines.platform.trim() : '';
    if (requiredRange === '') continue;
    const id = manifest.id || manifest.name;
    const packageId = typeof id === 'string' && id !== '' ? id : '<unknown>';
    // An app is often listed among its own packages, with the same range.
    if (found.some((f) => f.packageId === packageId && f.requiredRange === requiredRange)) continue;
    found.push({ packageId, requiredRange });
  }
  return found;
}

/** The release a version belongs to: `19.2.0-next.3` is a build of `19.2.0`. */
function releaseOf(version: string): string {
  return version.trim().replace(/^(v?\d+\.\d+\.\d+)-[0-9A-Za-z.-]+/, '$1');
}

/**
 * Judge every `engines.platform` of an install body against the running
 * release. Pure: it throws nothing and logs nothing. Doors call
 * {@link assertPlatformRelease}.
 */
export function checkPlatformRelease(
  body: unknown,
  platformVersion: string | null = resolveInstalledSpecVersion(),
): PlatformReleaseCheck {
  const declared = declaredPlatformRequirements(body);
  const check: PlatformReleaseCheck = { platformVersion, unmet: [], unread: [] };
  if (platformVersion === null) return { ...check, unread: declared };

  const release = releaseOf(platformVersion);
  for (const requirement of declared) {
    const admits = rangeAdmitsVersion(requirement.requiredRange, release);
    if (admits === null) check.unread.push(requirement);
    else if (!admits) check.unmet.push(requirement);
  }
  const floors = check.unmet.map((r) => lowestAdmittedVersionAbove(r.requiredRange, release));
  // The highest floor is the answer only if every package runs on it: one that
  // ends below it means no single newer release will do.
  const minimumVersion = floors.find((floor) => (
    floor !== null && declared.every((r) => rangeAdmitsVersion(r.requiredRange, floor) !== false)
  ));
  return minimumVersion ? { ...check, minimumVersion } : check;
}

const listOf = (requirements: readonly PlatformRequirement[]): string =>
  requirements.map((r) => `'${r.packageId}' (engines.platform '${r.requiredRange}')`).join(', ');

/** What {@link PlatformIncompatibleError} states: a check with something unmet. */
export type PlatformUnmet = Pick<PlatformReleaseCheck, 'unmet' | 'minimumVersion'> & { platformVersion: string };

/** The unmet half of a check, or `undefined` when the running release meets every range it can read. */
export function platformUnmetOf(check: PlatformReleaseCheck): PlatformUnmet | undefined {
  const { platformVersion, unmet, minimumVersion } = check;
  if (platformVersion === null || unmet.length === 0) return undefined;
  return { platformVersion, unmet, ...(minimumVersion !== undefined ? { minimumVersion } : {}) };
}

function needOf({ platformVersion, unmet, minimumVersion }: PlatformUnmet): string {
  return minimumVersion !== undefined
    ? `needs ObjectStack ${minimumVersion} or later, and this system runs ${platformVersion}. Asked by: ${listOf(unmet)}.`
    : `does not support the ObjectStack release this system runs, ${platformVersion}. Asked by: ${listOf(unmet)}.`;
}

/** Brand for {@link PlatformIncompatibleError}; `Symbol.for`, so two copies of this package recognise one error. */
const PLATFORM_INCOMPATIBLE_BRAND = Symbol.for('objectstack.metadata-core.platformIncompatibleError');

/**
 * The refusal of an install whose `engines.platform` the running release does
 * not meet. Nothing was registered or written.
 *
 * 422, as the protocol refusal beside it: the body is well formed and this
 * runtime cannot take it. A code of its own, because that one's `details` are
 * about protocol majors and its remedy is often a migration, while here it is
 * always the release. `code` and `status` are literals so that
 * `check:error-status-conformance` derives the pair from this class.
 */
export class PlatformIncompatibleError extends MetadataError {
  readonly code = 'OS_PLATFORM_INCOMPATIBLE' as const;
  readonly status = 422;
  readonly statusCode = 422;

  constructor(public readonly requirement: PlatformUnmet) {
    super(
      'OS_PLATFORM_INCOMPATIBLE',
      `Install refused: this app ${needOf(requirement)} Nothing was installed. `
        + (requirement.minimumVersion !== undefined
          ? 'Upgrade the platform first, then install.'
          : 'Install a version of the app that supports this release.'),
    );
    (this as Record<PropertyKey, unknown>)[PLATFORM_INCOMPATIBLE_BRAND] = true;
  }
}

/** Recognition predicate for {@link PlatformIncompatibleError}, by brand: a lookalike is not recognised. */
export function isPlatformIncompatibleError(e: unknown): e is PlatformIncompatibleError {
  return typeof e === 'object' && e !== null
    && (e as Record<PropertyKey, unknown>)[PLATFORM_INCOMPATIBLE_BRAND] === true;
}

/** What an HTTP door answers for a {@link PlatformIncompatibleError}. */
export interface PlatformIncompatibleAnswer {
  status: PlatformIncompatibleError['status'];
  code: PlatformIncompatibleError['code'];
  message: string;
  /** A CLOSED shape: the Console builds its sentence from these values. */
  details: PlatformUnmet;
}

/** The ONE answer every HTTP install door gives the refusal. ⛔ No door restates the shape. */
export function platformIncompatibleAnswer(err: PlatformIncompatibleError): PlatformIncompatibleAnswer {
  return { status: err.status, code: err.code, message: err.message, details: err.requirement };
}

/** The warning for the ranges a check could not judge, or `undefined` when it judged them all. */
export function describePlatformUnread({ platformVersion, unread }: PlatformReleaseCheck): string | undefined {
  if (unread.length === 0) return undefined;
  return platformVersion === null
    ? `[platform] the running ObjectStack release cannot be read, so it was not checked for ${listOf(unread)}.`
    : `[platform] a range cannot be read and was not checked against ObjectStack ${platformVersion}: ${listOf(unread)}.`;
}

/**
 * Enforce `engines.platform` at an install door: throws
 * {@link PlatformIncompatibleError} when the running release is outside a
 * declared range, warns about a range it cannot judge, and is silent otherwise.
 */
export function assertPlatformRelease(
  body: unknown,
  platformVersion: string | null = resolveInstalledSpecVersion(),
  warn: WarnFn = (m) => console.warn(m),
): void {
  const check = checkPlatformRelease(body, platformVersion);
  const unmet = platformUnmetOf(check);
  if (unmet) throw new PlatformIncompatibleError(unmet);
  const unread = describePlatformUnread(check);
  if (unread !== undefined) warn(unread);
}

/**
 * The one line a start logs for an installed app whose range the running
 * release does not meet, or `undefined`. ⛔ A start never refuses for it: the
 * app loaded before this check existed, and dropping it would take it away.
 */
export function describePlatformUnmetAtStart(
  body: unknown,
  appId: string,
  platformVersion: string | null = resolveInstalledSpecVersion(),
): string | undefined {
  const unmet = platformUnmetOf(checkPlatformRelease(body, platformVersion));
  return unmet === undefined
    ? undefined
    : `[platform] installed app '${appId}' ${needOf(unmet)} It is loaded all the same and may not work as its author intended.`;
}
