// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The credential references a connector already in use holds that name a
 * platform setting.
 *
 * `connector-credential-platform-name` refuses such a reference at every write
 * door. A connector published before the rule may still hold one, and refusing
 * its next edit would lock its other keys. A name the LIVE connector holds is
 * therefore an advisory on the write that replaces it, and a name the write adds
 * is refused. Either way the automation service reads no such name from the
 * environment.
 */

import {
    CONNECTOR_CREDENTIAL_PLATFORM_NAME,
    connectorPlatformCredentialNameSites,
    type AuthoringFinding,
    type RuntimeGateResult,
} from '@objectstack/lint/runtime';

/** The references of `connector` that name a platform setting. */
export function platformCredentialNamesOf(connector: unknown): ReadonlySet<string> {
    return new Set(connectorPlatformCredentialNameSites(connector).map(({ name }) => name));
}

/** `result` of writing `body`, its refusals of a name in `held` moved to the advisories. */
export function withHeldConnectorCredentialNames(
    result: RuntimeGateResult,
    body: unknown,
    held: ReadonlySet<string> | undefined,
): RuntimeGateResult {
    if (held === undefined || held.size === 0) return result;
    const fields = new Set(connectorPlatformCredentialNameSites(body).filter(({ name }) => held.has(name)).map(({ field }) => field));
    const isHeld = (finding: AuthoringFinding): boolean =>
        finding.rule === CONNECTOR_CREDENTIAL_PLATFORM_NAME && fields.has(finding.path.replace(/^connectors\[[^\]]*\]\./, ''));
    const heldFindings = result.errors.filter(isHeld);
    if (heldFindings.length === 0) return result;
    return {
        ...result,
        errors: result.errors.filter((finding) => !isHeld(finding)),
        advisories: [...result.advisories, ...heldFindings.map((finding) => ({ ...finding, severity: 'warning' as const }))],
    };
}
