// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The variable names a flow already in use binds and no `{{ }}` hole reads
 * (#43647).
 *
 * `flow-variable-name-unreadable` refuses such a name at every write door. A flow
 * published before the rule may still rest on one, because a CEL expression reads
 * it as `vars["…"]` and a script or a caller by the name itself, so refusing its
 * next edit would lock a working flow over a name that edit never touched. A name
 * the LIVE flow binds is therefore an advisory on the write that replaces it, and
 * a name the write adds is refused.
 */

import {
    FLOW_VARIABLE_NAME_UNREADABLE,
    unreadableFlowVariableNameSites,
    type AuthoringFinding,
    type RuntimeGateResult,
} from '@objectstack/lint/runtime';

/** The names `flow` binds that no `{{ }}` hole reads. */
export function unreadableFlowVariableNames(flow: unknown): ReadonlySet<string> {
    return new Set(unreadableFlowVariableNameSites(flow).map(({ name }) => name));
}

/** `result` of writing `body`, its refusals of a name in `held` moved to the advisories. */
export function withHeldFlowVariableNames(
    result: RuntimeGateResult,
    body: unknown,
    held: ReadonlySet<string> | undefined,
): RuntimeGateResult {
    if (held === undefined || held.size === 0) return result;
    const fields = new Set(unreadableFlowVariableNameSites(body).filter(({ name }) => held.has(name)).map(({ field }) => field));
    const isHeld = (finding: AuthoringFinding): boolean =>
        finding.rule === FLOW_VARIABLE_NAME_UNREADABLE && fields.has(finding.path.replace(/^flows\[[^\]]*\]\./, ''));
    const heldFindings = result.errors.filter(isHeld);
    if (heldFindings.length === 0) return result;
    return {
        ...result,
        errors: result.errors.filter((finding) => !isHeld(finding)),
        advisories: [...result.advisories, ...heldFindings.map((finding) => ({ ...finding, severity: 'warning' as const }))],
    };
}
