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
 * (ADR-0164 D1) alike, so one switch covers both (#22621 → A).
 *
 * ## A name two packages hold — `?package=` (ADR-0150 D3/D4/D5)
 *
 * Two packages holding the name are two items, each with its own switch. The
 * bare `agent/:name` names neither: refused naming every holder (`409`),
 * never the first one listed, exactly as the assignment-rule arm does.
 * `agent/:name?package=PKG`, the exact qualifier `/meta` reads, addresses
 * PKG's agent; a PKG that does not hold the name is refused `409` naming the
 * holders (`not-held-by-qualifier`). The row is addressed by
 * `(package, name)` (`AGENT_LEDGER_ADDRESSING`, `@objectstack/core`), so
 * switching one holder never touches the other's row, and core's
 * `agentSwitchedOff(engine, name, packageId)` reads each holder's own. A row
 * naming no package becomes the holder's own only while the name has that one
 * holder (`adoptPackageless`, ADR-0150 D8); under two it is neither's. That
 * count is of EVERY holder, a disabled package's included, as the webhook
 * arm's `holdersOf` counts: a ledger row outlives a disable, so the row a
 * disabled co-holder shares is never handed to the enabled one.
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

/** The agent an `agent` row addresses, and how many holders its name has. */
export interface DeclaredAgentAddress {
    readonly name: string;
    /** The holder's package; absent for an agent no package holds. */
    readonly packageId?: string;
    /** How many holders (packages, and the environment) the registry serves for the name. */
    readonly holders: number;
    /**
     * How many holders the registry holds for the name, a DISABLED package's
     * included (`listItems` with `includeDisabledPackages`): the count the
     * durable package-less adoption judges ({@link agentAdoptsPackageless}).
     * A registry that cannot list a disabled package's items answers its
     * served holders here.
     */
    readonly everyHolders: number;
}

/**
 * The declaration an `agent` row addresses: the item of that type in the
 * engine's metadata registry, whether or not the ledger has it switched off.
 * By its name alone, or, `packageId` given, exactly that package's agent of
 * the name (ADR-0150 D5). `null` when nothing declares the name; `undefined`
 * when the engine carries no registry to ask. A name two holders hold asked
 * by name alone, or a `packageId` that does not hold it, throws the ADR-0150
 * refusal naming every holder.
 */
export function declaredAgentNamed(
    ql: unknown,
    name: string,
    packageId?: string,
): Promise<DeclaredAgentAddress | null> | undefined {
    type AgentList = (type: string, packageId?: string, options?: { includeDisabledPackages?: boolean }) => unknown;
    const registry = (ql as { registry?: { listItems?: AgentList } } | null | undefined)?.registry;
    if (typeof registry?.listItems !== 'function') return undefined;
    const listItems = registry.listItems;
    const packageOf = (item: Record<string, unknown>): string | undefined => {
        const held = item._packageId ?? item.packageId;
        return typeof held === 'string' && held ? held : undefined;
    };
    const holdersIn = (items: unknown): Array<string | undefined> => [...new Set(
        ((Array.isArray(items) ? items : [])
            .filter((i: any) => i && typeof i === 'object' && i.name === name) as Array<Record<string, unknown>>)
            .map(packageOf),
    )];
    // [ADR-0150 D8] The served list answers the address; the list a disabled
    // package's items stay in answers the durable adoption's holder count.
    return Promise.all([
        listItems.call(registry, 'agent'),
        listItems.call(registry, 'agent', undefined, { includeDisabledPackages: true }),
    ]).then(([items, everyItems]) => {
        const holders = holdersIn(items);
        if (holders.length === 0) return null;
        const everyHolders = new Set([...holders, ...holdersIn(everyItems)]).size;
        const candidates = (): PackageScopedHolder[] => holders.map((holder) =>
            (holder === undefined ? { kind: 'environment' as const } : { kind: 'package' as const, packageId: holder }));
        if (packageId !== undefined) {
            if (holders.includes(packageId)) return { name, packageId, holders: holders.length, everyHolders };
            const refusal = {
                status: 'refused' as const,
                reason: 'not-held-by-qualifier' as const,
                type: 'agent' as const,
                name,
                callerPackageId: packageId,
                candidates: candidates(),
            };
            throw new PackageScopedNameRefusedError({ ...refusal, message: packageScopedRefusalMessage(refusal) });
        }
        if (holders.length > 1) {
            const refusal = {
                status: 'refused' as const,
                reason: 'ambiguous-in-environment' as const,
                type: 'agent' as const,
                name,
                callerPackageId: null,
                candidates: candidates(),
            };
            throw new PackageScopedNameRefusedError({ ...refusal, message: packageScopedRefusalMessage(refusal) });
        }
        const held = holders[0];
        return { name, ...(held ? { packageId: held } : {}), holders: 1, everyHolders };
    });
}

/**
 * [ADR-0150 D8] Whether the write for `address` takes the name's row naming no
 * package over: only for a package's agent that is the name's one holder,
 * whose package-less row is then its own switch. Under two holders that row is
 * neither's, and the environment's own row names no package already. One
 * holder among EVERY holder (`everyHolders`), a disabled package's included:
 * the served answer can name the enabled one of two while the other is
 * disabled, and the row is durable where the disable is reversible.
 */
export function agentAdoptsPackageless(address: DeclaredAgentAddress): boolean {
    return address.packageId !== undefined && address.everyHolders === 1;
}
