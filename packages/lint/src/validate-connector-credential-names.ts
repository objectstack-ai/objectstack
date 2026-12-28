// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `connector-credential-platform-name`: a connector's credential reference that
 * is the name of a platform setting.
 *
 * A reference in metadata names a credential of the app, never a setting of the
 * platform. The automation service does not read such a name from the
 * environment, so a connector that names one is degraded until it is renamed.
 * This rule says so where the name is written, in the same words.
 *
 * Which names are the platform's is asked of `isPlatformEnvName`
 * (`@objectstack/spec/shared`), the function the automation service asks. ⛔ No
 * name is written here.
 *
 * An authoring rule, not part of the connector's schema: a stored connector is
 * parsed on its way into the registry too, and one that already names such a
 * reference stays readable and editable in its other keys. The metadata
 * protocol's publish gate reports a name the LIVE connector already holds as an
 * advisory (`connector-credential-names-held.ts`,
 * `@objectstack/metadata-protocol`); a command has no live connector to compare
 * with, so it refuses every such name.
 */

import { isPlatformEnvName, platformEnvNameReason } from '@objectstack/spec/shared';
import { recordsOf } from './object-graph.js';
import type { UserTextParams } from './finding-user-text.js';

/** The rule id every finding of this rule carries. */
export const CONNECTOR_CREDENTIAL_PLATFORM_NAME = 'connector-credential-platform-name';

/** The keys of a connector's `auth` that hold a reference. */
const REFERENCE_KEYS = ['credentialRef', 'vendorPublicKeyRef'] as const;

/** One place a connector names a credential by the name of a platform setting. */
export interface ConnectorPlatformCredentialNameSite {
  /** The name as written. */
  readonly name: string;
  /** The key path from the connector root, dotted (`auth.credentialRef`). */
  readonly field: string;
}

export interface ConnectorCredentialNameFinding {
  severity: 'error';
  rule: typeof CONNECTOR_CREDENTIAL_PLATFORM_NAME;
  where: string;
  path: string;
  message: string;
  hint: string;
  /** What the rule's user sentence interpolates (`validate-connector-credential-names.user-text.ts`); see `AuthoringFinding.userTextParams`. */
  userTextParams: UserTextParams;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** The references of `connector` that are the name of a platform setting. */
export function connectorPlatformCredentialNameSites(connector: unknown): ConnectorPlatformCredentialNameSite[] {
  if (!isRecord(connector) || !isRecord(connector.auth)) return [];
  const sites: ConnectorPlatformCredentialNameSite[] = [];
  for (const key of REFERENCE_KEYS) {
    const name = connector.auth[key];
    if (typeof name === 'string' && isPlatformEnvName(name)) sites.push({ name, field: `auth.${key}` });
  }
  return sites;
}

/** Flag every credential reference in the stack's connectors that names a platform setting. */
export function validateConnectorCredentialNames(stack: Record<string, unknown>): ConnectorCredentialNameFinding[] {
  const findings: ConnectorCredentialNameFinding[] = [];
  if (!isRecord(stack)) return findings;
  const list: readonly unknown[] = Array.isArray(stack.connectors) ? stack.connectors : [];
  for (const [index, connector] of recordsOf(stack.connectors).entries()) {
    const connectorName = typeof connector.name === 'string' && connector.name ? connector.name : `#${index}`;
    for (const { name, field } of connectorPlatformCredentialNameSites(connector)) {
      findings.push({
        severity: 'error',
        rule: CONNECTOR_CREDENTIAL_PLATFORM_NAME,
        where: `connector '${connectorName}'`,
        path: `connectors[${Math.max(list.indexOf(connector), 0)}].${field}`,
        message: `${platformEnvNameReason(name)}.`,
        hint: 'Which names are the platform\'s: `os explain connector-credential-platform-name`',
        userTextParams: { connector: connectorName, name },
      });
    }
  }
  return findings;
}
