// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The credential references a connector or a flow already in use holds that name
 * a platform setting.
 *
 * `connector-credential-platform-name` and `flow-secret-platform-name` refuse
 * such a reference at every write door. An item published before the rule may
 * still hold one, and refusing its next edit would lock its other keys. A name
 * the LIVE item holds is therefore an advisory on the write that replaces it, and
 * a name the write adds is refused. Either way the automation service reads no
 * such name from the environment.
 */

import {
    CONNECTOR_CREDENTIAL_PLATFORM_NAME,
    FLOW_SECRET_PLATFORM_NAME,
    connectorPlatformCredentialNameSites,
    flowPlatformSecretNameSites,
    type AuthoringFinding,
    type RuntimeGateResult,
} from '@objectstack/lint/runtime';

/** The two metadata types that hold a credential reference, each with its rule and the reader of its names. */
const HOLDERS = {
    connector: { rule: CONNECTOR_CREDENTIAL_PLATFORM_NAME, sitesOf: connectorPlatformCredentialNameSites },
    flow: { rule: FLOW_SECRET_PLATFORM_NAME, sitesOf: flowPlatformSecretNameSites },
} as const;

/** A metadata type that holds a credential reference. */
export type CredentialReferenceHolder = keyof typeof HOLDERS;

/** Whether an item of `type` holds a credential reference. */
export function holdsCredentialReference(type: string): type is CredentialReferenceHolder {
    return type === 'connector' || type === 'flow';
}

/** The references of `body`, an item of `type`, that name a platform setting; none for a type that holds no reference. */
export function platformCredentialNamesOf(type: string, body: unknown): ReadonlySet<string> {
    return new Set(holdsCredentialReference(type) ? HOLDERS[type].sitesOf(body).map(({ name }) => name) : []);
}

/** `result` of writing `body`, an item of `type`, its refusals of a name in `held` moved to the advisories. */
export function withHeldCredentialNames(
    result: RuntimeGateResult,
    type: string,
    body: unknown,
    held: ReadonlySet<string> | undefined,
): RuntimeGateResult {
    if (held === undefined || held.size === 0 || !holdsCredentialReference(type)) return result;
    const { rule, sitesOf } = HOLDERS[type];
    const fields = new Set(sitesOf(body).filter(({ name }) => held.has(name)).map(({ field }) => field));
    const isHeld = (finding: AuthoringFinding): boolean =>
        finding.rule === rule && fields.has(finding.path.replace(/^(?:connectors|flows)\[[^\]]*\]\./, ''));
    const heldFindings = result.errors.filter(isHeld);
    if (heldFindings.length === 0) return result;
    return {
        ...result,
        errors: result.errors.filter((finding) => !isHeld(finding)),
        advisories: [...result.advisories, ...heldFindings.map((finding) => ({ ...finding, severity: 'warning' as const }))],
    };
}
