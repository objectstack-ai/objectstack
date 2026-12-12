// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 point 4, ADR-0126 §4] THE disable switch of a customer agent, read
 * off the activation ledger — one switch for every customer agent, an agent
 * sealed in an installed package included (card #41034).
 *
 * ## Where the switch lives
 *
 * One `sys_metadata_activation` row of `metadata_type` `'agent'`, addressed by
 * the agent's name, exactly as the ledger addresses a declared queue or an
 * assignment rule: `active: false` (or a driver's `0`) switches the agent off,
 * and no row means ON. The row is written only by the activation door,
 * `POST /api/v1/security/_activation/agent/:name`, under the door's own
 * authority (`manage_metadata`, then the ADR-0126 §5 posture rule). A sealed
 * packaged agent cannot be edited where it is installed (ADR-0164 D2), and no
 * overlay of the `agent` type is opened to carry the switch: the ledger holds a
 * boolean per item and nothing of the definition (ADR-0126 §4 "not a
 * definition store"). An agent the customer authored is switched the same way,
 * its row naming its package or none (#22621 → A).
 *
 * ## What it does not replace
 *
 * The definition's own `active` key (`AgentSchema`, `@objectstack/spec/ai`)
 * stays an authoring key: an agent whose definition says `active: false` is
 * off whatever the ledger says. {@link agentSwitchedOff} answers the ledger's
 * half; the run route's consult point (cloud's `service-ai`) is to read both.
 * ⛔ Until that consult point reads this reader, a row switches nothing at
 * run time: the switch is recorded, and the agent still runs.
 *
 * ## ⛔ A name two packages hold has no switch yet (#41117)
 *
 * The row is addressed by `(metadata_type, name)` and this reader answers by
 * name, so one row would switch every holder of a name. The door therefore
 * refuses a name two packages hold (`409`, naming both) and has no
 * `?package=` address for an agent yet: such an agent cannot be switched
 * until the `(package, name)` row, the door's package address and a package
 * parameter here land, as they did for permission sets and webhooks
 * (ADR-0150 D4). A package parameter here is additive.
 *
 * ## The platform's own agents have no switch
 *
 * `ask` and `build` (ADR-0063 §1), and the retired spellings that resolve to
 * them, are the platform's, not a customer's: switching `ask` off would take
 * the shell's one 「问 AI」 entry (ADR-0160 D6) away from every member. The door
 * refuses them (`PLATFORM_AGENT_NOT_SWITCHABLE`, `@objectstack/runtime`), and this reader
 * never reports them off, so a row written around the door switches nothing.
 */

import {
    METADATA_ACTIVATION_TABLE,
    ObjectStoreMetadataActivationStore,
    type MetadataActivationStoreEngine,
} from '../utils/metadata-activation-store.js';

/** The ledger's `metadata_type` for an agent's row. */
export const AGENT_ACTIVATION_TYPE = 'agent';

/**
 * Every name that refers to a platform agent: the two canonical ids
 * (ADR-0063 §1) and the retired spellings registered as aliases of them
 * (ADR-0063 §2). Restated, not imported: the same roster is
 * `PLATFORM_AGENT_NAMES` in `@objectstack/lint`
 * (`validate-ai-agent-authoring.ts`), a package this one must not depend on.
 */
export const PLATFORM_AGENT_NAMES: ReadonlySet<string> = new Set([
    'ask',
    'build',
    'data_chat',
    'metadata_assistant',
]);

/** Is `name` one of the platform's own agents, which have no disable switch? */
export function isPlatformAgentName(name: string): boolean {
    return PLATFORM_AGENT_NAMES.has(name);
}

type LedgerEngine = Pick<MetadataActivationStoreEngine, 'find'> & {
    registry?: { getObject?: (name: string) => unknown };
};

/** Whether the engine's registry says the ledger object is absent from this composition. */
function ledgerUnregistered(engine: LedgerEngine): boolean {
    const getObject = engine.registry?.getObject;
    if (typeof getObject !== 'function') return false;
    try {
        return !getObject.call(engine.registry, METADATA_ACTIVATION_TABLE);
    } catch {
        return false;
    }
}

/**
 * The names of every customer agent the activation ledger switches off in
 * this deployment. An engine with no ledger, or a ledger with no agent rows,
 * answers the empty set: nothing is switched off. A read that fails throws:
 * an outage is not "nothing switched off", and a consult point that guards a
 * run must refuse rather than run an agent an administrator stopped.
 */
export async function readDisabledAgentNames(engine: unknown): Promise<Set<string>> {
    const ql = engine as LedgerEngine | null | undefined;
    if (!ql || typeof ql.find !== 'function' || ledgerUnregistered(ql)) return new Set();
    const store = new ObjectStoreMetadataActivationStore(ql as MetadataActivationStoreEngine, AGENT_ACTIVATION_TYPE);
    const rows = await store.list();
    const off = new Set<string>();
    for (const row of rows) {
        if (!row.active && !isPlatformAgentName(row.name)) off.add(row.name);
    }
    return off;
}

/**
 * Does the activation ledger switch the agent `name` off? The ledger's half of
 * "may this agent run": the definition's own `active` is the other half.
 */
export async function agentSwitchedOff(engine: unknown, name: string): Promise<boolean> {
    if (isPlatformAgentName(name)) return false;
    const ql = engine as LedgerEngine | null | undefined;
    if (!ql || typeof ql.find !== 'function' || ledgerUnregistered(ql)) return false;
    // The name is pushed down: one consult reads its own row(s), never the whole type.
    const store = new ObjectStoreMetadataActivationStore(ql as MetadataActivationStoreEngine, AGENT_ACTIVATION_TYPE);
    return (await store.listNamed(name)).some((row) => !row.active);
}
