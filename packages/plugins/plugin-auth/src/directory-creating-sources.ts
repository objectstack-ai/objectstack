// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What else creates people on this deployment (ADR-0166 D8 rule 12). A
 * directory sync does not run beside one: each would make an account for the
 * same person, and where the vendor gives no address nothing could tell.
 *
 *  - **SCIM**, while it is mounted and a credential for it is in force;
 *  - **an `oidcProviders` entry** that does not declare `disableSignUp: true`:
 *    its first sign-in creates a person, and no audience posture asks;
 *  - **a single sign-on provider** in `sys_sso_provider`, while single sign-on
 *    is on, when its `allow_jit` is on, or whatever that says under the posture
 *    `open` or `email_domain`, where the audience gate does not read it. One
 *    whose domain still has to be verified creates nobody yet.
 *
 * A provider that only signs people in is none of these, and neither is
 * self-registration, which the record lets run beside a sync.
 */

import type { ResolvedAudience } from './audience-posture.js';
import { SCIM_CREDENTIAL_OBJECT, scimCredentialIsLive } from './scim-connection-service.js';
import { SSO_PROVIDER_OBJECT } from './sso-client-secret.js';
import { SSO_ALLOW_JIT_FIELD, ssoToggleStoredOn } from './sso-sign-in-options.js';

export interface CreatingSource {
  readonly kind: 'scim' | 'oidc' | 'sso';
  /** What an administrator would look for to turn it off: a provider's id, or "SCIM". */
  readonly label: string;
}

export interface CreatingSourceConfig {
  readonly oidcProviders: ReadonlyArray<unknown>;
  readonly audience: ResolvedAudience;
  readonly scimWired: boolean;
  readonly ssoEnabled: boolean;
  readonly ssoDomainVerification: boolean;
}

/** More rows than a deployment has; a full page is read as "there is one". */
const SCAN = 1000;

/** Every source that creates people now. Throws when a store it needs cannot be read. */
export async function creatingSources(
  reader: { find(object: string, query: Record<string, unknown>): Promise<Array<Record<string, unknown>>> },
  config: CreatingSourceConfig,
): Promise<CreatingSource[]> {
  const sources: CreatingSource[] = [];
  if (config.scimWired) {
    const credentials = await reader.find(SCIM_CREDENTIAL_OBJECT, { fields: ['id', 'active', 'expires_at'], limit: SCAN });
    if (credentials.length === SCAN || credentials.some((row) => scimCredentialIsLive(row))) sources.push({ kind: 'scim', label: 'SCIM' });
  }
  for (const raw of config.oidcProviders) {
    const entry = raw as { providerId?: unknown; disableSignUp?: unknown } | null;
    if (typeof entry?.providerId === 'string' && entry.disableSignUp !== true) sources.push({ kind: 'oidc', label: entry.providerId });
  }
  if (config.ssoEnabled) {
    const admitsAll = !config.audience.invalid && config.audience.posture !== 'invite_only';
    const providers = await reader.find(SSO_PROVIDER_OBJECT, { fields: ['id', 'provider_id', 'domain_verified', SSO_ALLOW_JIT_FIELD], limit: SCAN });
    for (const row of providers) {
      if (config.ssoDomainVerification && !ssoToggleStoredOn(row.domain_verified)) continue;
      if (admitsAll || ssoToggleStoredOn(row[SSO_ALLOW_JIT_FIELD])) sources.push({ kind: 'sso', label: String(row.provider_id) });
    }
  }
  return sources;
}
