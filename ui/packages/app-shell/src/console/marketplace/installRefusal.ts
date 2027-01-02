// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A refused install in the reader's words (objectstack#47392): what happened
 * and what an administrator can do, decided from the refusal's CODE and facts,
 * never from its English text, with the server's own text kept beside it
 * (`detail`) for the disclosure `InstallRefusalNote` draws.
 *
 * The codes are the ones the two install doors answer: this runtime's
 * `POST /api/v1/marketplace/install-local`
 * (`packages/cloud-connection/src/marketplace-install-local-plugin.ts`, and the
 * declared refusals it passes on) and the hosted
 * `POST /api/v1/cloud-connection/install`. A code with no entry in
 * {@link KEY_BY_CODE} reads one honest general sentence.
 *
 * Not here: the refusals an administrator answers with a confirmation
 * (`installConfirmations.ts`) and a refused target namespace, which is drawn
 * beside its field (`targetNamespaceRefusal.ts`). The pages ask those first.
 */

import { useCallback } from 'react';
import { useObjectTranslation } from '@object-ui/i18n';
import { useDependencyMissingText } from './dependencyMissing.js';
import { platformUnmetText, readPlatformUnmet } from './platformRelease.js';

/** A refused install as a page draws it. */
export interface InstallRefusal {
  /** What happened, one line. */
  title: string;
  /** Why, and what the administrator can do. */
  text: string;
  /** The code and the server's own text, for support. */
  detail: string;
  /**
   * What the refusal says of the VERSION asked for:
   *
   * - `version` — this system cannot run it: installing it again answers the
   *   same until the version or the system changes.
   * - `version-or-installed` — the same, but the door gives one code for the
   *   incoming version and for the copy its last install stored here, so which
   *   of the two is only in its text.
   * - `null` — anything else: a state somebody can change here, a door that
   *   could not decide, or a code this page has no words for.
   */
  unfit: 'version' | 'version-or-installed' | null;
}

const K = 'marketplace.install.refused';

const KEY_BY_CODE: ReadonlyMap<string, string> = new Map([
  ['PLUGIN_REGISTER_FAILED', `${K}.registerFailed`],
  ['NOT_OVERRIDABLE', `${K}.unfit`],
  ['DEPENDENCY_MISSING', `${K}.dependency`],
  ['MANIFEST_CONFLICT', 'marketplace.install.localManifestConflict'],
  ['RESOURCE_CONFLICT', `${K}.nameTaken`],
  // The control plane's, of an install that names no version (objectstack#48431).
  ['PACKAGE_HAS_NO_RELEASE', `${K}.noRelease`],
  ['INSTALL_MODE_NOT_PERMITTED', `${K}.mode`],
  ['UNMANAGED_INSTALL_WALLED_POSTURE', `${K}.copyShared`],
  ['CODE_PLUGIN_UNSUPPORTED', 'marketplace.detail.notInstallableHostedReason'],
  ['UNAUTHENTICATED', 'marketplace.install.localUnauthorized'],
  ['FORBIDDEN', `${K}.forbidden`],
  ['PERMISSION_DENIED', `${K}.forbidden`],
  ['MULTI_REPLICA_PACKAGE_CHANGE_REFUSED', `${K}.severalServers`],
  ['MARKETPLACE_UNAVAILABLE', 'marketplace.install.localMarketplaceUnavailable'],
  ['CLOUD_FETCH_FAILED', `${K}.download`],
  ['SERVICE_UNAVAILABLE', `${K}.notNow`],
  ['MARKETPLACE_STORAGE_FAILED', `${K}.storage`],
]);

/**
 * The codes that say the package's content is one this system does not accept.
 * The door answers each of them to its dry run too, before any write. The
 * first four are the artifact resolver's, which also judges the stored copy a
 * reinstall is compared with.
 */
const RESOLVER_CODES: ReadonlySet<string> = new Set([
  'INVALID_ARTIFACT_PACKAGES',
  'INVALID_ARTIFACT_PACKAGE_ENTRY',
  'DUPLICATE_ARTIFACT_PACKAGE',
  'CYCLIC_ARTIFACT_PACKAGES',
]);
const CONTENT_CODES: ReadonlySet<string> = new Set([
  ...RESOLVER_CODES,
  'PLUGIN_MANIFEST_INVALID',
  'VALIDATION_ERROR',
  'INVALID_METADATA',
]);

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `a, b`, each named once. */
const listOf = (names: readonly string[]): string => [...new Set(names)].join(', ');

/** The code, the HTTP status and the server's text, as support reads them. */
function detailOf(code: string | null, status: number | null, message: string): string {
  const head = [code, status === null ? null : `HTTP ${status}`].filter(isText).join(' · ');
  return [head, message === code ? '' : message].filter(isText).join('\n');
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * {@link InstallRefusal} of a caught install error. `installedHere` says this
 * system holds an install of the package, so a resolver refusal can be about
 * that stored copy. `dependencyMissing` is `useDependencyMissingText`'s answer
 * for the same error.
 */
export function installRefusalOf(
  error: unknown,
  t: Translate,
  { installedHere = false, dependencyMissing = null }: { installedHere?: boolean; dependencyMissing?: string | null } = {},
): InstallRefusal {
  const e = (isRecord(error) || error instanceof Error ? error : {}) as { code?: unknown; status?: unknown; message?: unknown; details?: unknown };
  const code = isText(e.code) ? e.code.toUpperCase() : null;
  const status = typeof e.status === 'number' ? e.status : null;
  const details = isRecord(e.details) ? e.details : {};
  const refusal = (text: string, unfit: InstallRefusal['unfit'] = null, title = t(`${K}.title`)): InstallRefusal => ({
    title, text, unfit, detail: detailOf(code, status, isText(e.message) ? e.message : String(error)),
  });

  // No server answered: whether the install went through is not known.
  if (code === null && status === null) return refusal(t(`${K}.noAnswer`), null, t(`${K}.noAnswerTitle`));

  if (code === 'OS_PROTOCOL_INCOMPATIBLE') {
    const { requiredRange, protocolVersion } = details;
    return refusal(
      isText(requiredRange) && isText(protocolVersion)
        ? t(`${K}.platformVersion`, { requiredRange, protocolVersion })
        : t(`${K}.unfit`),
      'version',
      t(`${K}.unfitTitle`),
    );
  }
  // `engines.platform` is not met (objectstack#47767): the two versions.
  if (code === 'OS_PLATFORM_INCOMPATIBLE') {
    const unmet = readPlatformUnmet(details);
    return refusal(unmet ? platformUnmetText(t, unmet) : t(`${K}.unfit`), 'version', t(`${K}.unfitTitle`));
  }
  if (code !== null && CONTENT_CODES.has(code)) {
    return installedHere && RESOLVER_CODES.has(code)
      ? refusal(t(`${K}.unfitOrInstalled`), 'version-or-installed')
      : refusal(t(`${K}.unfit`), 'version', t(`${K}.unfitTitle`));
  }
  if (code === 'DEPENDENCY_MISSING' && dependencyMissing) return refusal(dependencyMissing);
  if (code === 'MANIFEST_CONFLICT' && Array.isArray(details.heldElsewhere) && details.heldElsewhere.length > 0) {
    const held = details.heldElsewhere.filter(isRecord);
    const packages = listOf(held.map((h) => h.package).filter(isText));
    const installs = held.map((h) => h.install).filter(isText);
    // Held by other installs alone, and by one each: uninstalling them is the
    // way on. Any other holder has its own, which the door's text says.
    return refusal(held.every((h) => h.kind === 'install' && isText(h.install) && h.alsoHeldBy === undefined)
      ? t(`${K}.heldByApp`, { packages, installs: listOf(installs) })
      : t(`${K}.held`, { packages }));
  }
  if (code === 'RESOURCE_CONFLICT') {
    const base = details.base ?? details.targetPackageId;
    if (isText(base)) return refusal(t(`${K}.copyHeld`, { base }));
  }
  return refusal(t((code !== null && KEY_BY_CODE.get(code)) || `${K}.other`));
}

/** {@link installRefusalOf} in the current locale. */
export function useInstallRefusal(): (error: unknown, options?: { installedHere?: boolean }) => InstallRefusal {
  const { t } = useObjectTranslation();
  const dependencyMissingText = useDependencyMissingText();
  return useCallback(
    (error, options) => installRefusalOf(error, t as Translate, { ...options, dependencyMissing: dependencyMissingText(error) }),
    [t, dependencyMissingText],
  );
}
