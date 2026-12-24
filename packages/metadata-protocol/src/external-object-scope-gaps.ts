// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0015 §10] The runtime authoring gate's own rule for an external object
 * that states no organization scope on a walled deployment.
 *
 * ## What it refuses, and why at the save
 *
 * Under the `isolated` and `group` postures every external object states whose
 * rows it serves. `SecurityPlugin` refuses the boot, by name, when a registered
 * one states nothing. A save, a publish, a restore or an import that let such
 * an object land would therefore answer success and leave an environment that
 * serves the object no row and refuses its next start. The author is the one
 * who knows the answer, and is present at the save, so the refusal is made
 * there.
 *
 * ## One reading, not a second one
 *
 * {@link externalOrganizationScopeOf} (`@objectstack/core`) is the reading the
 * boot refusal and the Layer 0 verdict use, and the remedy is their
 * {@link EXTERNAL_SCOPE_REMEDY}, so this gate refuses what the next boot would
 * refuse and prescribes the same three declarations. One case is stricter: the
 * boot reads the registered object, every package's extension folded on, while
 * this gate reads the written package's own. An `organization_id` that only
 * another package's extension adds does not count here, as no other field of
 * that extension does at this door; the object states its scope itself.
 *
 * ## Why it is gate-local
 *
 * Its input is a fact about the DEPLOYMENT (the tenancy posture in force),
 * which a build machine cannot know, so `AUTHORING_RULES` must not judge it.
 * The posture is the one in force and not the one requested: the boot refusal
 * reads the `tenancy` service, and a deployment whose walled request degraded
 * to `single` owes no declaration.
 */

import {
    declaredForeignTenantField,
    EXTERNAL_SCOPE_REMEDY,
    externalOrganizationScopeOf,
} from '@objectstack/core';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';

/** The rule id of the finding below. Refused on publish, inside the gate's one 422 `INVALID_METADATA` envelope. */
export const EXTERNAL_OBJECT_ORGANIZATION_SCOPE_UNDECLARED = 'external-object-organization-scope-undeclared';

/**
 * Does this gate judge the write at all: an `object`, on a deployment whose
 * posture in force enforces the organization wall? Absent posture = no tenancy
 * service, so no wall to declare a scope for.
 */
export function judgesExternalObjectScope(type: string, posture: TenancyPosture | undefined): boolean {
    return type === 'object' && posture !== undefined && postureEnforcesWall(posture);
}

/**
 * Judge one about-to-be-published `object` body: one `error` finding when it is
 * external and states no organization scope the wall can enforce.
 *
 * PURE: the posture arrives as an argument. `body` is the body as the gate
 * judges it, the written package's own extension fields folded on.
 */
export function findExternalObjectScopeGaps(args: {
    /** Singular metadata type of the item being written. */
    type: string;
    /** Metadata name, for the diagnostic. */
    name: string;
    body: unknown;
    /** The tenancy posture IN FORCE; absent = no tenancy service. */
    tenancyPostureInForce?: TenancyPosture;
}): RuntimeAuthoringIssue[] {
    if (!judgesExternalObjectScope(args.type, args.tenancyPostureInForce)) return [];
    // A value that is no object body is the schema's to report.
    if (args.body === null || typeof args.body !== 'object' || Array.isArray(args.body)) return [];
    const scope = externalOrganizationScopeOf(args.body);
    if (scope !== 'undeclared' && scope !== 'tenant-field-unenforceable') return [];

    const finding = {
        severity: 'error' as const,
        rule: EXTERNAL_OBJECT_ORGANIZATION_SCOPE_UNDECLARED,
        where: `object "${args.name}"`,
    };
    const opening =
        `Under the '${args.tenancyPostureInForce}' tenancy posture every external object states its organization scope, and `;
    const consequence = 'Published like this it would answer no rows, and this deployment would refuse its next start.';
    const tenantField = scope === 'tenant-field-unenforceable' ? declaredForeignTenantField(args.body) : null;
    if (tenantField !== null) {
        return [{
            ...finding,
            path: 'tenancy.tenantField',
            message:
                `${opening}'${args.name}' names the column '${tenantField}' in \`tenancy.tenantField\`, which the `
                + `organization wall does not read on an external object. ${consequence}`,
            hint:
                `Map the remote column onto the wall's column, \`external.columnMap: { ${tenantField}: 'organization_id' }\` `
                + 'with an `organization_id` field, or declare `tenancy: { enabled: false }` when the object is shared by '
                + 'every organization.',
        }];
    }
    return [{
        ...finding,
        path: 'tenancy',
        message: `${opening}'${args.name}' states none. ${consequence}`,
        hint: EXTERNAL_SCOPE_REMEDY,
    }];
}
