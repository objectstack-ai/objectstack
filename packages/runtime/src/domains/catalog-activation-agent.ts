// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 point 4, ADR-0126 §4] The `agent` arm of the activation door,
 * `POST /security/_activation/agent/:name` — one disable switch for every
 * customer agent, an agent sealed in an installed package included (card
 * #41034). `catalog-activation.ts` carries the door; this module carries what
 * is particular to an agent: how its declaration is found, and the refusal of
 * the platform's own agents.
 *
 * ## The declaration
 *
 * The item of type `agent` in the engine's metadata registry, the registry the
 * agent catalog is read from: a packaged agent (sealed where it is installed,
 * ADR-0164 D2) and an agent the customer authored in a package of their own
 * (ADR-0164 D1) alike, so one switch covers both (#22621 → A). Two packages
 * holding the name are two items and the door names neither: refused naming
 * every holder (`409`), never the first one listed, exactly as the
 * assignment-rule arm does (ADR-0150 D3/D5).
 *
 * ⛔ That leaves such an agent with no switch (#41117): the refusal's "address
 * it by its package" names an address this arm does not take yet (its query
 * set is empty), and the row is addressed by name. The `(package, name)` row
 * and a `?package=` address, as permission sets and webhooks have (ADR-0150
 * D4), are owed before the run route consults this switch.
 *
 * ## The platform's agents
 *
 * `ask` and `build` (ADR-0063 §1), and the retired spellings that resolve to
 * them, are refused in either direction before the body is read and before any
 * lookup or write — a well-formed target this door does not switch, as the
 * audience anchors are on the position arm. ADR-0164 point 4 rules a switch for
 * every CUSTOMER agent; switching `ask` off would take the shell's one entry to
 * the assistant (ADR-0160 D6) away from every member.
 */

import {
    PackageScopedNameRefusedError,
    isPlatformAgentName,
    packageScopedRefusalMessage,
    type PackageScopedHolder,
} from '@objectstack/core';
import type { HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/**
 * [ADR-0112] The stable code of the door's refusal to switch a platform agent,
 * registered under `@objectstack/runtime` in the error-code ledger.
 */
export const PLATFORM_AGENT_NOT_SWITCHABLE = 'PLATFORM_AGENT_NOT_SWITCHABLE';

/**
 * The door's refusal for a platform agent, or `undefined` for any other name.
 * The refusal carries {@link PLATFORM_AGENT_NOT_SWITCHABLE}.
 */
export function refusePlatformAgentActivation(
    deps: Pick<DomainHandlerDeps, 'error'>,
    name: string,
): HttpDispatcherResult | undefined {
    if (!isPlatformAgentName(name)) return undefined;
    return {
        handled: true,
        response: deps.error(
            `Agent '${name}' is one of the platform's own agents, not a customer agent, so it has no switch on this ` +
            `door: the disable switch covers the agents a customer authored and the agents installed packages ship ` +
            `(ADR-0164 point 4). What the platform's assistant may do is governed by the permissions of the person ` +
            `using it.`,
            400,
            { code: PLATFORM_AGENT_NOT_SWITCHABLE },
        ),
    };
}

/**
 * The declaration an `agent` row addresses: the item of that type in the
 * engine's metadata registry, whether or not the ledger has it switched off.
 * `undefined` when the engine carries no registry to ask.
 */
export function declaredAgentNamed(
    ql: unknown,
    name: string,
): Promise<{ name: string; packageId?: string } | null> | undefined {
    const registry = (ql as { registry?: { listItems?: (type: string) => unknown } } | null | undefined)?.registry;
    if (typeof registry?.listItems !== 'function') return undefined;
    return Promise.resolve(registry.listItems('agent')).then((items) => {
        const declared = (Array.isArray(items) ? items : [])
            .filter((i: any) => i && typeof i === 'object' && i.name === name) as Array<Record<string, unknown>>;
        if (declared.length === 0) return null;
        const packageOf = (item: Record<string, unknown>): string | undefined => {
            const packageId = item._packageId ?? item.packageId;
            return typeof packageId === 'string' && packageId ? packageId : undefined;
        };
        const holders = [...new Set(declared.map(packageOf))];
        if (holders.length > 1) {
            const candidates: PackageScopedHolder[] = holders.map((packageId) =>
                (packageId === undefined ? { kind: 'environment' as const } : { kind: 'package' as const, packageId }));
            const refusal = {
                status: 'refused' as const,
                reason: 'ambiguous-in-environment' as const,
                type: 'agent' as const,
                name,
                callerPackageId: null,
                candidates,
            };
            throw new PackageScopedNameRefusedError({ ...refusal, message: packageScopedRefusalMessage(refusal) });
        }
        const packageId = packageOf(declared[0]);
        return { name, ...(packageId ? { packageId } : {}) };
    });
}
