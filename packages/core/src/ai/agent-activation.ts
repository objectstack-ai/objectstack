// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 point 4, ADR-0126 §4] THE disable switch of a customer agent, read
 * off the activation ledger — one switch for every customer agent, an agent
 * sealed in an installed package included (card #41034).
 *
 * ## Where the switch lives
 *
 * One `sys_metadata_activation` row of `metadata_type` `'agent'` per holder of
 * the agent's name, addressed by `(package, name)` ({@link AGENT_LEDGER_ADDRESSING},
 * ADR-0150 D4), as the ledger addresses a permission set or a declared webhook:
 * `active: false` (or a driver's `0`) switches the agent off, and no row means
 * ON. The row is written only by the activation door,
 * `POST /api/v1/security/_activation/agent/:name` (`?package=PKG` for one
 * package's agent of a name two packages hold), under the door's own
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
 * ## A name two packages hold: one switch per holder (ADR-0150 D4/D8)
 *
 * Asked with the agent's package ({@link agentSwitchedOff}'s third argument,
 * `null` for an agent no package holds), the reader answers that holder's
 * switch ({@link agentLedgerRowsSwitchOff}):
 *
 *  - the holder's OWN row, the one naming its package, decides, in either
 *    direction;
 *  - with no row of its own, a package holder reads the name's row naming no
 *    package, unless the environment holds the name itself (then that row is
 *    the environment's own): switched off, it keeps every such holder off, as
 *    a name-keyed switch always did (D8); switched on, it is the default;
 *  - another package's row never switches it, so a row written for the one
 *    served holder while a second package was disabled stays that holder's
 *    when the second is enabled again.
 *
 * Asked by name alone (the argument left out), it answers as it always has:
 * off when ANY row of the name is off. That is exact while one package holds
 * the name, and the conservative answer when two do; a consult point that
 * knows the agent's package passes it.
 */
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
    type MetadataActivationRow,
    type MetadataActivationStoreEngine,
} from '../utils/metadata-activation-store.js';

/** The ledger's `metadata_type` for an agent's row. */
export const AGENT_ACTIVATION_TYPE = 'agent';

/**
 * [ADR-0150 D4] The `agent` type's ledger rows are addressed by
 * `(package, name)` (`MetadataActivationRowAddressing`), as a permission
 * set's and a declared webhook's are: the activation door writes each holder's
 * own row, and {@link agentSwitchedOff} reads it by the holder's package.
 */
export const AGENT_LEDGER_ADDRESSING = { addressing: 'package-and-name' } as const;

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
    registry?: { getObject?: (name: string) => unknown; listItems?: (type: string) => unknown };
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

/** The engine, when it can read the ledger at all; `undefined` when it holds no ledger to read. */
function ledgerEngineOf(engine: unknown): LedgerEngine | undefined {
    const ql = engine as LedgerEngine | null | undefined;
    if (!ql || typeof ql.find !== 'function' || ledgerUnregistered(ql)) return undefined;
    return ql;
}

/**
 * The names of the agents the environment itself holds (no package): the
 * registry's `agent` items naming no package. Empty when the engine carries
 * no registry to ask, or the registry cannot list: a row naming no package is
 * then read as no holder's own, the answer that keeps a switch-off in force.
 */
async function environmentAgentNames(engine: LedgerEngine): Promise<ReadonlySet<string>> {
    const listItems = engine.registry?.listItems;
    if (typeof listItems !== 'function') return new Set();
    let items: unknown;
    try {
        items = await listItems.call(engine.registry, AGENT_ACTIVATION_TYPE);
    } catch {
        return new Set();
    }
    const names = new Set<string>();
    for (const item of Array.isArray(items) ? items : []) {
        if (!item || typeof item !== 'object') continue;
        const { name, _packageId, packageId } = item as Record<string, unknown>;
        const held = _packageId ?? packageId;
        if (typeof name === 'string' && !(typeof held === 'string' && held !== '')) names.add(name);
    }
    return names;
}

/**
 * [ADR-0150 D4/D8] Do the ledger rows `rows` of one agent name switch off the
 * holder `packageId` (`null`: the agent the environment holds, no package)?
 *
 *  - The holder's own row, the one naming its package, decides; two of them
 *    (rows stored before the package-less index stood) are off when either is.
 *  - A package holder with no row of its own reads the name's row naming no
 *    package, unless `environmentHoldsName` (that row is then the
 *    environment's own switch): off keeps it off, on is the default.
 *  - Another package's row never switches it.
 *
 * Exported so a caller that judges rows of its own reads them exactly as
 * {@link agentSwitchedOff} does.
 */
export function agentLedgerRowsSwitchOff(
    rows: readonly MetadataActivationRow[],
    packageId: string | null,
    environmentHoldsName = false,
): boolean {
    const own = rows.filter((row) => (row.packageId ?? null) === packageId);
    if (own.length > 0) return own.some((row) => !row.active);
    if (packageId === null || environmentHoldsName) return false;
    return rows.some((row) => row.packageId === undefined && !row.active);
}

/**
 * The names of every customer agent the activation ledger switches off in
 * this deployment. An engine with no ledger, or a ledger with no agent rows,
 * answers the empty set: nothing is switched off. A read that fails throws:
 * an outage is not "nothing switched off", and a consult point that guards a
 * run must refuse rather than run an agent an administrator stopped.
 *
 * `packageId` given (`null`: the environment's own agents), the names whose
 * holder of that package is switched off ({@link agentLedgerRowsSwitchOff});
 * left out, every name any row switches off, as before.
 */
export async function readDisabledAgentNames(engine: unknown, packageId?: string | null): Promise<Set<string>> {
    const ql = ledgerEngineOf(engine);
    if (!ql) return new Set();
    const store = new ObjectStoreMetadataActivationStore(ql as MetadataActivationStoreEngine, AGENT_ACTIVATION_TYPE);
    const rows = await store.list();
    const off = new Set<string>();
    if (packageId === undefined) {
        for (const row of rows) {
            if (!row.active && !isPlatformAgentName(row.name)) off.add(row.name);
        }
        return off;
    }
    const byName = new Map<string, MetadataActivationRow[]>();
    for (const row of rows) {
        if (isPlatformAgentName(row.name)) continue;
        byName.set(row.name, [...(byName.get(row.name) ?? []), row]);
    }
    const environment = packageId === null ? new Set<string>() : await environmentAgentNames(ql);
    for (const [name, named] of byName) {
        if (agentLedgerRowsSwitchOff(named, packageId, environment.has(name))) off.add(name);
    }
    return off;
}

/**
 * Does the activation ledger switch the agent `name` off? The ledger's half of
 * "may this agent run": the definition's own `active` is the other half.
 *
 * `packageId` given, the answer is that holder's: the agent `name` of package
 * `packageId`, or the environment's own with `null`
 * ({@link agentLedgerRowsSwitchOff}). Left out, the answer is the name's: off
 * when any row of it is off, which is exact while one package holds the name.
 */
export async function agentSwitchedOff(engine: unknown, name: string, packageId?: string | null): Promise<boolean> {
    if (isPlatformAgentName(name)) return false;
    const ql = ledgerEngineOf(engine);
    if (!ql) return false;
    // The name is pushed down: one consult reads its own row(s), never the whole type.
    const store = new ObjectStoreMetadataActivationStore(ql as MetadataActivationStoreEngine, AGENT_ACTIVATION_TYPE);
    const rows = await store.listNamed(name);
    if (packageId === undefined) return rows.some((row) => !row.active);
    if (!rows.some((row) => !row.active)) return false;
    const environmentHoldsName = packageId !== null && (await environmentAgentNames(ql)).has(name);
    return agentLedgerRowsSwitchOff(rows, packageId, environmentHoldsName);
}
