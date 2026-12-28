// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `connector-credential-platform-name` and `flow-secret-platform-name`: a
 * connector's credential reference, or an `api` flow's `config.secretRef`, that is
 * the name of a platform setting.
 *
 * A reference in metadata names a credential of the app, never a setting of the
 * platform. The automation service does not read such a name from the
 * environment, so a connector that names one is degraded, and a post to a flow
 * that names one is refused, until it is renamed. These rules say so where the
 * name is written, in the same words.
 *
 * Which names are the platform's is asked of `isPlatformEnvName`
 * (`@objectstack/spec/shared`), the function the automation service asks. ⛔ No
 * name is written here.
 *
 * Authoring rules, not part of the schemas: a stored item is parsed on its way
 * into the registry too, and one that already names such a reference stays
 * readable and editable in its other keys. The metadata protocol's publish gate
 * reports a name the LIVE item already holds as an advisory
 * (`credential-names-held.ts`, `@objectstack/metadata-protocol`); a command has no
 * live item to compare with, so it refuses every such name. A flow's `OS_` names
 * are refused earlier, by the schema of `config.secretRef`, and are not judged a
 * second time here.
 */

import { API_TRIGGER_SECRET_REF_KEY, apiTriggerSecretRefOf } from '@objectstack/spec/automation';
import { isPlatformEnvName, platformEnvNameReason } from '@objectstack/spec/shared';
import { recordsOf } from './object-graph.js';
import type { UserTextParams } from './finding-user-text.js';

/** The rule id of a connector's finding. */
export const CONNECTOR_CREDENTIAL_PLATFORM_NAME = 'connector-credential-platform-name';

/** The rule id of a flow's finding. */
export const FLOW_SECRET_PLATFORM_NAME = 'flow-secret-platform-name';

/** The keys of a connector's `auth` that hold a reference. */
const REFERENCE_KEYS = ['credentialRef', 'vendorPublicKeyRef'] as const;

/** One place an item names a credential by the name of a platform setting. */
export interface PlatformCredentialNameSite {
  /** The name as written. */
  readonly name: string;
  /** The key path from the item's root, dotted (`auth.credentialRef`, `nodes[0].config.secretRef`). */
  readonly field: string;
}

export interface PlatformCredentialNameFinding {
  severity: 'error';
  rule: typeof CONNECTOR_CREDENTIAL_PLATFORM_NAME | typeof FLOW_SECRET_PLATFORM_NAME;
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
export function connectorPlatformCredentialNameSites(connector: unknown): PlatformCredentialNameSite[] {
  if (!isRecord(connector) || !isRecord(connector.auth)) return [];
  const sites: PlatformCredentialNameSite[] = [];
  for (const key of REFERENCE_KEYS) {
    const name = connector.auth[key];
    if (typeof name === 'string' && isPlatformEnvName(name)) sites.push({ name, field: `auth.${key}` });
  }
  return sites;
}

/** The `config.secretRef` of `flow`'s start node, when it is the name of a platform setting. */
export function flowPlatformSecretNameSites(flow: unknown): PlatformCredentialNameSite[] {
  if (!isRecord(flow) || !Array.isArray(flow.nodes)) return [];
  const sites: PlatformCredentialNameSite[] = [];
  flow.nodes.forEach((node: unknown, index) => {
    if (!isRecord(node) || node.type !== 'start') return;
    const name = apiTriggerSecretRefOf(node.config);
    if (name !== undefined && isPlatformEnvName(name)) sites.push({ name, field: `nodes[${index}].config.${API_TRIGGER_SECRET_REF_KEY}` });
  });
  return sites;
}

function findingsOf(
  collection: unknown,
  at: { readonly key: 'connectors' | 'flows'; readonly noun: 'connector' | 'flow'; readonly rule: PlatformCredentialNameFinding['rule'] },
  sitesOf: (item: unknown) => PlatformCredentialNameSite[],
): PlatformCredentialNameFinding[] {
  const findings: PlatformCredentialNameFinding[] = [];
  const list: readonly unknown[] = Array.isArray(collection) ? collection : [];
  for (const [index, item] of recordsOf(collection).entries()) {
    const itemName = typeof item.name === 'string' && item.name ? item.name : `#${index}`;
    for (const { name, field } of sitesOf(item)) {
      findings.push({
        severity: 'error',
        rule: at.rule,
        where: `${at.noun} '${itemName}'`,
        path: `${at.key}[${Math.max(list.indexOf(item), 0)}].${field}`,
        message: `${platformEnvNameReason(name)}.`,
        hint: `Which names are the platform's: \`os explain ${at.rule}\``,
        userTextParams: { [at.noun]: itemName, name },
      });
    }
  }
  return findings;
}

/** Flag every credential reference in the stack's connectors that names a platform setting. */
export function validateConnectorCredentialNames(stack: Record<string, unknown>): PlatformCredentialNameFinding[] {
  if (!isRecord(stack)) return [];
  return findingsOf(
    stack.connectors, { key: 'connectors', noun: 'connector', rule: CONNECTOR_CREDENTIAL_PLATFORM_NAME }, connectorPlatformCredentialNameSites,
  );
}

/** Flag every inbound hook secret in the stack's flows that is named after a platform setting. */
export function validateFlowSecretNames(stack: Record<string, unknown>): PlatformCredentialNameFinding[] {
  if (!isRecord(stack)) return [];
  return findingsOf(stack.flows, { key: 'flows', noun: 'flow', rule: FLOW_SECRET_PLATFORM_NAME }, flowPlatformSecretNameSites);
}
