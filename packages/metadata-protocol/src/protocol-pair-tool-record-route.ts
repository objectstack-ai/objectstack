// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0109 amendment A9 G-a] The customer's route to AI for a base app's
 * action, named where the override write gate refuses the other route.
 *
 * The gate (`declared_action_widens_access`,
 * `./protocol-packaged-base-refusal.ts#actionOverrideWidening`) refuses a
 * pair's declared override that sets `ai.exposed: true` on an action the base
 * keeps off the agent surface, and that refusal stays: non-exposure is the
 * base's default, and the override would make the base's handler, which runs
 * trusted, answer every AI caller with no confirmation. A9 gives the pair a
 * route that keeps the base's gates: a tool record of its own, bound to the
 * base's action, served through the tool-record door
 * (`@objectstack/runtime`'s `dispatchToolRecord`), where every call of it waits
 * for the asking person's confirmation and an AI service account cannot use
 * it (G-b). So the refusal points at that record, and says what it costs.
 *
 * `requiredPermissions` and a declared `ai.requiresConfirmation` stay vendor
 * rules the record cannot drop, so a refusal for those clauses alone names no
 * record: the record route does not lift them either.
 */

function plainRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * The sentence the override write gate appends when a declared action
 * override widens the base's AI exposure: the pair's tool record, bound to
 * the base's action, as the one customer route to AI. Empty when the override
 * does not set `ai.exposed: true` over a base that keeps it off.
 */
export function pairToolRecordRoute(baseItem: unknown, overrideItem: unknown, actionName: string): string {
    const base = plainRecord(baseItem);
    const override = plainRecord(overrideItem);
    if (plainRecord(base.ai).exposed === true || plainRecord(override.ai).exposed !== true) return '';
    const objectName = typeof override.objectName === 'string' && override.objectName !== ''
        ? override.objectName
        : typeof base.objectName === 'string' && base.objectName !== '' ? base.objectName : undefined;
    const binding = objectName !== undefined
        ? `{ type: 'action', objectName: '${objectName}', name: '${actionName}' }`
        : `{ type: 'action', name: '${actionName}' }`;
    return ' To open this action to the in-product assistant, keep `ai.exposed` as the base declares it and write a tool record '
        + `in the paired .custom package with \`binding: ${binding}\`: that record is the customer's one route to AI for a base `
        + 'action the base does not expose, and every call of it waits for the asking person\'s confirmation (ADR-0109 A9).';
}
