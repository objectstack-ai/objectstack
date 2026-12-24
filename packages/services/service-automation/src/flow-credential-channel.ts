// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The flow credential channel — write-only, on the #7799 seam (#20790)
 *
 * A flow's two credentials — the inbound hook's secret on its start node and
 * an `http` node's signing secret — used to live in the flow DEFINITION, so
 * the stored metadata row, every version-history row and the row's content
 * hash carried them in cleartext, and every read exit had to withhold them one
 * door at a time. This module moves them out:
 *
 *   authored literal  →  the metadata save door (`store`, registered on the
 *                        protocol as the `flow` credential channel)
 *                     →  `sys_flow_credential.value` (`type: 'secret'`)
 *                     →  the engine encrypts it → `sys_secret` ciphertext row
 *   stored definition →  the same definition WITHOUT it — exactly the form a
 *                        read serves (`stripFlowCredentialValues`)
 *
 * and the engine recovers the plaintext server-side, only at verification
 * (an inbound post) and execution (an `http` node signing), through
 * `engine.resolveSecretField()`. ⛔ No second secret mechanism: the cipher,
 * the masking and the fail-closed posture are the engine's own.
 *
 * ## The write rule, per position (`flowCredentialPositions`)
 *
 *  - an explicit value → written to the channel (replacing what it held) and
 *    removed from the definition — the only way a credential rotates;
 *  - absent (the withheld form a read serves) → the channel keeps what it
 *    holds — #20552's round-trip rule, unchanged;
 *  - the cleared form `''` → the channel's row is removed and `''` is stored,
 *    so "cleared" stays distinguishable from "withheld";
 *  - a row whose position the definition no longer has (the node removed, or
 *    its kind changed) → removed: a credential never outlives its position;
 *  - the start node's secret NAMED instead (`config.secretRef`, no `secret`)
 *    → removed too: the deployment fills that name and the engine resolves it
 *    per post, so a stored literal would only be a stale credential at rest.
 *
 * Every write of a VALUE comes first: with no crypto provider the engine
 * refuses the first one before anything — channel row or stored row — is
 * written, and the save is refused with {@link FlowCredentialChannelRefusal}.
 *
 * ## Lifecycle state
 *
 * A row belongs to one lifecycle state of the stored row: a DRAFT save writes
 * `state: 'draft'` rows, so it never rotates the live hook; publishing the
 * draft promotes them (`promote`). A restore (rollback / revert) writes
 * nothing here: the channel keeps its current credential (`strip`).
 *
 * ## Whose row it is
 *
 * A credential belongs to one flow of one package. Every write names the
 * package whose flow it saves, publishes or deletes, and touches that
 * package's rows only; every read answers from them only. What a stored row
 * says about its owner is one of four things ({@link rowClaimOf}), and what
 * that means for a reader is decided in one place ({@link standingOf}):
 *
 *  - `owned` — written by this rule: its package's, and no other's;
 *  - `placed` — an `earlier` row, given for good to the one package that held
 *    the name at the first boot of this rule ({@link settleStoredRows}). Read
 *    as `owned`: a package that takes the name later changes nothing for it;
 *  - `earlier` — written by a release that filed a row by the flow's name. It
 *    is the flow's while one package holds the name, and the row names that
 *    package or none. Once two or more do, its owner cannot be told, whatever
 *    package it names, until it is saved again;
 *  - `unplaced` — such a row, marked while two or more packages held the name,
 *    or while nobody did: the next package to take the name is not its owner.
 *    It serves nobody, also after one of the packages has gone, until the
 *    credential is saved again. An operator may bind one that names no package,
 *    while two or more packages hold the name (`os migrate stored-references bind`).
 *
 * A read that needs a row nobody can place is refused, and names the flow.
 *
 * A flow whose name no package and no environment flow holds (one registered in
 * code) uses only a row that names no package. A row that names a package
 * answers there only while that package STORES an active flow of the name, asked
 * of the store ({@link FlowCredentialOwnership.storedPackagesOf}): a kernel may
 * run stored flows its registry does not list. While the store cannot say, the
 * row is refused like one nobody can place. A row passed over is said once, by
 * flow and step ({@link FlowCredentialNotices}).
 *
 * ## The presence index
 *
 * The engine's registration check and binding decisions are synchronous, so
 * which ACTIVE positions the channel holds is kept in memory, loaded at boot
 * and kept current by every write this process makes. The value itself is
 * never cached: `resolve` reads the row at the moment of use, so a rotation
 * takes effect on the next post.
 *
 * Which packages store a flow no one holds is kept beside it, for the names
 * that need it only: read with the index, dropped by every write of the name,
 * and read again by the `resolve` that finds it missing.
 */

import { createHash } from 'node:crypto';
import { PackageScopedNameRefusedError, type PackageScopedRefusal, type PackageScopedResolution } from '@objectstack/core';
import { customizationBasePackageId } from '@objectstack/spec/kernel';
import type { Logger } from '@objectstack/spec/contracts';
import { DATA_MIGRATION_FLAG_OBJECT, type DataMigrationFlag } from '@objectstack/spec/system';
import type { FlowCredentialSource } from './engine.js';
import {
    FLOW_METADATA_TYPE,
    HTTP_SIGNING_SECRET_KEY,
    flowCredentialClassList,
    flowCredentialPositions,
    stripFlowCredentialValues,
    type FlowCredentialPosition,
} from './flow-credential-projection.js';

/** The object a flow's credentials live in (`sys-flow-credential.object.ts`). */
export const FLOW_CREDENTIAL_OBJECT = 'sys_flow_credential';

/** Its `type: 'secret'` column. */
export const FLOW_CREDENTIAL_VALUE_FIELD = 'value';

/** The lifecycle states a row belongs to — those of the stored flow row. */
export type FlowCredentialState = 'draft' | 'active';

/**
 * ADR-0112 pair for a refusal this channel raises: the deployment cannot hold
 * a credential safely right now (no crypto provider, no data engine, a stored
 * credential that does not resolve). A standard-catalog member, so a consumer
 * branches on `code`; `503` because the condition belongs to the deployment,
 * not to the request, and clears when the deployment is fixed.
 */
export const FLOW_CREDENTIAL_UNAVAILABLE_CODE = 'SERVICE_UNAVAILABLE';
export const FLOW_CREDENTIAL_UNAVAILABLE_STATUS = 503;

/** System context — the channel is engine-owned; no caller's grants apply to it. */
const SYSTEM_CONTEXT = { isSystem: true, positions: [], permissions: [] } as const;

/** How many "which packages store this flow" reads a load of the index has in flight at once. */
const STORING_READS_AT_ONCE = 4;

/**
 * The slice of the data engine the channel uses — ObjectQL's, declared
 * structurally so this package keeps no build dependency on it.
 */
export interface FlowCredentialEngine {
    find(object: string, query?: Record<string, unknown>): Promise<unknown>;
    insert(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
    update(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
    delete(object: string, options?: Record<string, unknown>): Promise<unknown>;
    /** A registered object's schema, or `undefined`. */
    getObject?(name: string): unknown;
    /** The privileged dereference of one row's `secret`-typed field (ObjectQL ≥ #7799). */
    resolveSecretField?(object: string, recordId: string, field: string): Promise<string | null>;
}


/**
 * The save door's refusal: a credential cannot be stored safely, so the save
 * is refused and NOTHING is written — not the channel row, not the stored
 * definition. Carries the ADR-0112 pair as fields.
 */
export class FlowCredentialChannelRefusal extends Error {
    readonly code = FLOW_CREDENTIAL_UNAVAILABLE_CODE;
    readonly status = FLOW_CREDENTIAL_UNAVAILABLE_STATUS;
    readonly statusCode = FLOW_CREDENTIAL_UNAVAILABLE_STATUS;
    constructor(message: string) {
        super(message);
        this.name = 'FlowCredentialChannelRefusal';
    }
}

/**
 * A credential the channel HOLDS did not come back. Never read as "no
 * credential": an inbound post is then answered as unavailable rather than
 * verified against nothing, and an `http` node is refused rather than sent
 * unsigned.
 */
export class FlowCredentialUnresolvableError extends Error {
    readonly code = FLOW_CREDENTIAL_UNAVAILABLE_CODE;
    readonly status = FLOW_CREDENTIAL_UNAVAILABLE_STATUS;
    constructor(message: string) {
        super(message);
        this.name = 'FlowCredentialUnresolvableError';
    }
}

/** True when `err` is the engine's fail-closed refusal to persist a `secret` field. */
function isSecretProtectionFailure(err: unknown): boolean {
    return /Cannot persist secret field/i.test(String((err as Error)?.message ?? err ?? ''));
}

/** One stored channel row, as far as the channel reads it (never the value). */
interface ChannelRow {
    id: string;
    node_id: string;
    credential_key: string;
    /** [ADR-0150 D8 row R9] The row's `flow_package`; `''` for a row naming none. */
    flow_package: string;
    /** The digest the row is filed under, as read. */
    position: string;
    claim: RowClaim;
}

/** What a stored row says about whose it is — see the module header. */
type RowClaim = 'owned' | 'placed' | 'earlier' | 'unplaced';

/** What a row is to the flow a read or a write is for. `unread`: which packages store the flow is not known. */
type RowStanding = 'own' | 'unread' | 'unplaced' | 'other';

/** A row's `flow_package`, `''` for one naming no package. */
function rowPackage(row: Record<string, unknown>): string {
    return typeof row.flow_package === 'string' ? row.flow_package : '';
}

/** The identity of a position within one flow and state. */
function positionKey(nodeId: string, key: string): string {
    return JSON.stringify([nodeId, key]);
}

/**
 * The bounded column the unique index keys on: SHA-256 hex of the row's
 * package and position, so two packages' flows of one name each hold a row.
 */
function ownedDigest(flowPackage: string, nodeId: string, key: string): string {
    return digestOf(['owned', flowPackage, nodeId, key]);
}

/** The same column for an `earlier` row the first boot gave to `flowPackage`. */
function placedDigest(flowPackage: string, nodeId: string, key: string): string {
    return digestOf(['placed', flowPackage, nodeId, key]);
}

/** The same column for a row whose owner cannot be told; `flowPackage` is what the row named when it was met. */
function unplacedDigest(flowPackage: string, nodeId: string, key: string): string {
    return digestOf(['unplaced', flowPackage, nodeId, key]);
}

function digestOf(parts: readonly string[]): string {
    return createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex');
}

/**
 * What a stored row says about whose it is, read from the digest its writer
 * filed it under. An `unplaced` row that named no package and names one now was
 * bound by an operator (`os migrate stored-references bind`), so it is owned.
 */
function rowClaimOf(row: { position?: unknown; node_id: string; credential_key: string }, flowPackage: string): RowClaim {
    if (row.position === ownedDigest(flowPackage, row.node_id, row.credential_key)) return 'owned';
    if (row.position === placedDigest(flowPackage, row.node_id, row.credential_key)) return 'placed';
    if (row.position === unplacedDigest(flowPackage, row.node_id, row.credential_key)) return 'unplaced';
    if (flowPackage !== '' && row.position === unplacedDigest('', row.node_id, row.credential_key)) return 'owned';
    return 'earlier';
}

/** Is whose `row` is settled: written by this rule, or given to its package by the first boot? */
function isGiven(row: Pick<ChannelRow, 'claim'>): boolean {
    return row.claim === 'owned' || row.claim === 'placed';
}

/** Is `row` one the channel left unplaced? The boot's package backfill leaves such a row as it is. */
export function isUnplacedFlowCredentialRow(row: Record<string, unknown>): boolean {
    return typeof row.node_id === 'string' && typeof row.credential_key === 'string'
        && rowClaimOf({ position: row.position, node_id: row.node_id, credential_key: row.credential_key }, rowPackage(row)) === 'unplaced';
}

/**
 * Whose a row is, for the flow of `flowPackage` — the one place this is
 * decided. `holders` are the packages that hold the flow's name (`''` for the
 * environment's own flow), or `undefined` where nothing can say.
 *
 * ⛔ An `earlier` or `unplaced` row that names a package is never another
 * holder's, and is not proof of the one it names.
 */
function standingOf(row: Pick<ChannelRow, 'flow_package' | 'claim'>, flowPackage: string, holders: readonly string[] | undefined): RowStanding {
    if (isGiven(row)) return row.flow_package === flowPackage ? 'own' : 'other';
    if (row.claim === 'earlier') {
        // No registry to ask: the package the row names is all there is.
        if (holders === undefined && row.flow_package === flowPackage && flowPackage !== '') return 'own';
        if (holders?.length === 1 && holders[0] === flowPackage && (row.flow_package === '' || row.flow_package === flowPackage)) return 'own';
    }
    const named = row.flow_package;
    return named !== '' && named !== flowPackage && (holders === undefined || holders.includes(named)) ? 'other' : 'unplaced';
}

/**
 * The row that answers for each position of `rows`: the flow's own; only
 * without one, a row that cannot be placed, which the caller refuses. Of two own
 * rows the one this rule wrote answers.
 */
function answering(rows: readonly ChannelRow[], standing: (row: ChannelRow) => RowStanding): Map<string, ChannelRow & { standing: RowStanding }> {
    const judged = rows.map((row) => ({ ...row, standing: standing(row) }));
    const ranked = [
        ...judged.filter((row) => row.standing === 'own' && row.claim === 'owned'),
        ...judged.filter((row) => row.standing === 'own' && row.claim !== 'owned'),
        ...judged.filter((row) => row.standing === 'unread'),
        ...judged.filter((row) => row.standing === 'unplaced'),
    ];
    const out = new Map<string, ChannelRow & { standing: RowStanding }>();
    for (const row of ranked) if (!out.has(keyOf(row))) out.set(keyOf(row), row);
    return out;
}

/** Who holds a flow name — what the channel asks to tell whose a stored row is. */
export interface FlowCredentialOwnership {
    /**
     * The one rule's answer for a flow name and a caller with no package, over
     * every holder, a disabled package's included (the engine's
     * `durableFlowHolder`). `undefined`: there is no registry to ask.
     */
    resolutionOf(name: string): PackageScopedResolution | undefined;
    /** The packages that store a flow of this name in one of `states`: a draft holds no name in the registry. */
    storedPackagesOf?(name: string, states: readonly FlowCredentialState[]): Promise<readonly string[]>;
    /**
     * Have every package's flows arrived? Before that a name two packages hold
     * can look like one's, so no stored row is given an owner. Absent: yes.
     */
    isComplete?(): boolean;
}

/** Where the channel says that a stored row was passed over. */
export interface FlowCredentialNotices {
    readonly logger: Pick<Logger, 'warn'>;
    /** The flow registered under `name` for no package, if there is one. */
    registeredFlow(name: string): unknown;
}

/** What the boot pass found ({@link FlowCredentialChannel.settleStoredRows}). */
export interface StoredRowsReport {
    /** The flows that cannot use their stored credential, every boot until it is saved again. */
    readonly unplaced: UnplacedFlowCredential[];
    /** First pass only: the names no package holds. */
    readonly unheld: string[];
    /** First pass only: the names left as they were: their package was missing from the boot, or another one has a draft. */
    readonly undecided: string[];
}

/** The record of the first pass, in the deployment ledger. */
export const FLOW_CREDENTIAL_OWNERS_MIGRATION_ID = 'flow-credential-owners';

/** A flow whose stored credential nobody can place, and the packages it leaves without one. */
export interface UnplacedFlowCredential {
    readonly name: string;
    readonly packages: readonly string[];
    readonly keys: readonly string[];
}

function rowsOf(found: unknown): Record<string, unknown>[] {
    if (Array.isArray(found)) return found as Record<string, unknown>[];
    const env = found as { data?: unknown; records?: unknown; value?: unknown } | null | undefined;
    for (const candidate of [env?.data, env?.records, env?.value]) {
        if (Array.isArray(candidate)) return candidate as Record<string, unknown>[];
    }
    return [];
}

/**
 * The flow credential channel. One per automation plugin; it implements the
 * engine's {@link FlowCredentialSource} and backs the protocol's `flow`
 * credential channel, the publish promotion and the delete projection.
 */
export class FlowCredentialChannel implements FlowCredentialSource {
    /** [ADR-0150 D8 row R9, #31696] Given `flowPackage`, only that package's rows answer; one nobody can place is refused. */
    readonly readsByPackage = true;

    /** flow name → the ACTIVE rows the channel holds, whoever's they are. */
    private readonly activeIndex = new Map<string, readonly ChannelRow[]>();

    /** flow name → the packages that store an ACTIVE flow of it, for the names {@link needsStoring} asks about. Missing: not known. */
    private readonly storing = new Map<string, ReadonlySet<string>>();

    /** The flow steps whose passed-over row has been said. */
    private readonly saidPassedOver = new Set<string>();

    /**
     * @param ownership who holds a flow name; absent, a flow is known by its name alone and every row of it is its own.
     * @param notices where a passed-over row is said; absent, nowhere.
     */
    constructor(
        private readonly resolveEngine: () => FlowCredentialEngine | undefined,
        private readonly ownership?: FlowCredentialOwnership,
        private readonly notices?: FlowCredentialNotices,
    ) {}

    // ── whose flow ─────────────────────────────────────────────────────────

    /** Every package that holds the flow `name` (`''`: the environment), or `undefined` when nothing can say. */
    private holdersOf(name: string): readonly string[] | undefined {
        const answer = this.ownership?.resolutionOf(name);
        if (answer === undefined) return undefined;
        if (answer.status === 'not-found') return [];
        const holders = answer.status === 'resolved' ? [answer.holder] : answer.candidates;
        return [...new Set(holders.map((holder) => (holder.kind === 'package' ? holder.packageId : '')))];
    }

    /**
     * The package whose flow a write is of: the one it names, or for that
     * package's customization of another's flow, the package it customizes. A
     * write that names none is the one holder's; under a name two or more hold
     * it is nobody's, and `undefined`.
     */
    private writtenFor(name: string, packageId: string | null | undefined): string | undefined {
        const holders = this.holdersOf(name) ?? [];
        if (packageId) {
            const base = customizationBasePackageId(packageId);
            return base !== null && !holders.includes(packageId) && holders.includes(base) ? base : packageId;
        }
        return holders.length > 1 ? undefined : holders[0] ?? '';
    }

    /**
     * {@link standingOf} for a read. With no package named, the flow is the
     * one holder's; where two or more hold the name nobody's row can be told
     * from another's. Where nobody holds it, a row that names no package
     * answers, and one that names a package only while that package stores an
     * active flow of the name. With no registry to ask, a flow is known by its
     * name alone.
     */
    private standingForRead(flowName: string, row: ChannelRow, flowPackage: string | undefined, holders: readonly string[] | undefined): RowStanding {
        if (flowPackage !== undefined) return standingOf(row, flowPackage, holders);
        if (holders !== undefined && holders.length > 0) return holders.length === 1 ? standingOf(row, holders[0], holders) : 'unplaced';
        if (holders !== undefined && row.flow_package !== '') {
            const storing = this.storing.get(flowName);
            if (storing === undefined) return 'unread';
            if (!storing.has(row.flow_package)) return 'other';
        }
        return row.claim === 'unplaced' ? 'unplaced' : 'own';
    }

    /** The answering row of every position of `rows`, for a read of `flowName`. */
    private answeringRead(flowName: string, rows: readonly ChannelRow[], flowPackage: string | undefined): ReturnType<typeof answering> {
        const holders = this.holdersOf(flowName);
        return answering(rows, (row) => this.standingForRead(flowName, row, flowPackage, holders));
    }

    /** Does a read of `flowName` that names no package need to know which packages store the flow? */
    private needsStoring(flowName: string, rows: readonly ChannelRow[]): boolean {
        return rows.some((row) => row.flow_package !== '') && this.holdersOf(flowName)?.length === 0;
    }

    /** Ask the store which packages have an active flow `flowName`. Throws when it cannot be read; what was known is dropped first. */
    private async readStoring(flowName: string): Promise<void> {
        this.storing.delete(flowName);
        const stored = await this.ownership?.storedPackagesOf?.(flowName, ['active']) ?? [];
        this.storing.set(flowName, new Set(stored));
    }

    /**
     * Say once per flow and step that a stored row was passed over, for the
     * steps of the registered flow that name no credential themselves. ⛔ Never
     * the package the row names, nor anything of its value.
     */
    private sayPassedOver(flowName: string, at?: { readonly nodeId: string; readonly key: string }): void {
        const rows = this.activeIndex.get(flowName) ?? [];
        if (this.notices === undefined || !this.needsStoring(flowName, rows)) return;
        const answers = this.answeringRead(flowName, rows, undefined);
        const flow = this.notices.registeredFlow(flowName);
        // A flow being registered is not in the engine yet: its own ask says which step has none.
        const asked = flow ? flowCredentialPositions(flow).filter((p) => p.form === 'absent') : at ? [at] : [];
        for (const { nodeId, key } of asked) {
            const position = positionKey(nodeId, key);
            const said = JSON.stringify([flowName, nodeId]);
            if (answers.has(position) || this.saidPassedOver.has(said) || !rows.some((row) => keyOf(row) === position)) continue;
            this.saidPassedOver.add(said);
            this.notices.logger.warn(
                `[Automation] flow '${flowName}', step '${nodeId}': ${flowCredentialClassList([key])} stored under this flow's name is not used. `
                    + 'No package holds this flow, and such a flow uses only a stored credential that names no package. '
                    + `${key === HTTP_SIGNING_SECRET_KEY ? 'The step sends its requests unsigned' : 'The webhook is refused'} until it has one: `
                    + 'put the credential in the code that registers the flow, or save the whole flow in a writable package.',
                { flow: flowName, step: nodeId },
            );
        }
    }

    // ── the presence index ─────────────────────────────────────────────────

    /**
     * (Re)load which active positions the channel holds. Throws when the read
     * fails — the caller decides how loud that is; an index that silently read
     * as empty would refuse every flow whose credential is held here.
     * Returns `false` when there is no data engine to read.
     */
    async loadIndex(): Promise<boolean> {
        const engine = this.resolveEngine();
        if (!engine) return false;
        const found = await engine.find(FLOW_CREDENTIAL_OBJECT, {
            where: { state: 'active' },
            fields: ROW_FIELDS,
            context: SYSTEM_CONTEXT,
        });
        const byFlow = new Map<string, ChannelRow[]>();
        for (const raw of rowsOf(found)) {
            const row = channelRowOf(raw);
            if (!row || typeof raw.flow_name !== 'string') continue;
            byFlow.set(raw.flow_name, [...(byFlow.get(raw.flow_name) ?? []), row]);
        }
        this.activeIndex.clear();
        for (const [name, rows] of byFlow) this.activeIndex.set(name, rows);
        for (const name of this.storing.keys()) if (!byFlow.has(name)) this.storing.delete(name);
        // One store read for each flow that needs one, at most STORING_READS_AT_ONCE in flight:
        // an environment with many such flows does not send every read at once.
        const flows = [...byFlow];
        let next = 0;
        const reader = async (): Promise<void> => {
            while (next < flows.length) {
                const [name, rows] = flows[next++]!;
                if (!this.needsStoring(name, rows)) {
                    this.storing.delete(name);
                    continue;
                }
                try {
                    await this.readStoring(name);
                } catch {
                    // Not known: the rows are refused, not passed over, and `resolve` asks again and says why.
                }
                this.sayPassedOver(name);
            }
        };
        await Promise.all(Array.from({ length: Math.min(STORING_READS_AT_ONCE, flows.length) }, reader));
        return true;
    }

    /** Index the ACTIVE rows of `flowName`: `rows` are all of them. */
    private setIndexed(flowName: string, rows: readonly ChannelRow[]): void {
        if (rows.length === 0) this.activeIndex.delete(flowName);
        else this.activeIndex.set(flowName, rows);
    }

    /** Index the ACTIVE rows of `flowName` after a write of the flow, which can change who stores it. */
    private setWritten(flowName: string, rows: readonly ChannelRow[]): void {
        this.setIndexed(flowName, rows);
        this.storing.delete(flowName);
    }

    /**
     * {@link FlowCredentialSource.holds}: does the channel hold this ACTIVE
     * position? A row nobody can place counts, and so does one the store has
     * not answered for: {@link resolve} refuses it, and it is never read as
     * "no credential".
     */
    holds(flowName: string, nodeId: string, key: string, flowPackage?: string): boolean {
        const held = this.answeringRead(flowName, this.activeIndex.get(flowName) ?? [], flowPackage).has(positionKey(nodeId, key));
        if (!held && flowPackage === undefined) this.sayPassedOver(flowName, { nodeId, key });
        return held;
    }

    /** {@link FlowCredentialSource.held}: every ACTIVE position the channel holds for a flow. */
    held(flowName: string, flowPackage?: string): Array<{ nodeId: string; key: string }> {
        const rows = [...this.answeringRead(flowName, this.activeIndex.get(flowName) ?? [], flowPackage).values()];
        const unread = rows.filter((row) => row.standing === 'unread');
        if (unread.length > 0) throw unreadStoringRefusal(flowName, unread.map((row) => row.credential_key));
        const unplaced = rows.filter((row) => row.standing === 'unplaced');
        if (unplaced.length > 0) throw unplacedRowRefusal(flowName, flowPackage, unplaced.map((row) => row.credential_key));
        return rows.map((row) => ({ nodeId: row.node_id, key: row.credential_key }));
    }

    // ── reads ──────────────────────────────────────────────────────────────

    private requireEngine(flowName: string): FlowCredentialEngine {
        const engine = this.resolveEngine();
        if (engine) return engine;
        throw new FlowCredentialChannelRefusal(
            `Flow '${flowName}' cannot have its credentials stored: no data engine is available to the automation `
                + 'service, and a flow credential is kept only in the encrypted flow credential store. Nothing was '
                + 'written. Compose the ObjectQL engine with the automation service.',
        );
    }

    /** Every row of `flowName` in one state, whoever's it is. */
    private async readRows(engine: FlowCredentialEngine, flowName: string, state: FlowCredentialState): Promise<ChannelRow[]> {
        const found = await engine.find(FLOW_CREDENTIAL_OBJECT, {
            where: { flow_name: flowName, state },
            fields: ROW_FIELDS,
            context: SYSTEM_CONTEXT,
        });
        return rowsOf(found).flatMap((raw) => channelRowOf(raw) ?? []);
    }

    /**
     * {@link FlowCredentialSource.resolve}: the plaintext of one ACTIVE
     * position, read at the moment of use. `undefined` for exactly one fact —
     * the channel holds no row there. Throws {@link FlowCredentialUnresolvableError}
     * when a row exists and does not come back (no crypto provider, a missing
     * ciphertext row, an engine without the privileged dereference), and when
     * whose it is depends on the stored flows and those cannot be read.
     */
    async resolve(flowName: string, nodeId: string, key: string, flowPackage?: string): Promise<string | undefined> {
        const engine = this.resolveEngine();
        if (!engine) {
            throw new FlowCredentialUnresolvableError(
                `Flow '${flowName}': ${flowCredentialClassList([key])} cannot be read — no data engine is available.`,
            );
        }
        const rows = await this.readRows(engine, flowName, 'active');
        // Keep the index honest with what the store says right now.
        this.setIndexed(flowName, rows);
        let unreadCause: unknown;
        if (flowPackage === undefined && !this.storing.has(flowName) && this.needsStoring(flowName, rows)) {
            try {
                await this.readStoring(flowName);
            } catch (err) {
                unreadCause = err;
            }
        }
        const row = this.answeringRead(flowName, rows, flowPackage).get(positionKey(nodeId, key));
        if (!row) {
            if (flowPackage === undefined) this.sayPassedOver(flowName, { nodeId, key });
            return undefined;
        }
        if (row.standing === 'unread') throw unreadStoringRefusal(flowName, [key], unreadCause);
        if (row.standing === 'unplaced') throw unplacedRowRefusal(flowName, flowPackage, [key]);
        if (typeof engine.resolveSecretField !== 'function') {
            throw new FlowCredentialUnresolvableError(
                `Flow '${flowName}': ${flowCredentialClassList([key])} is stored encrypted, but this data engine `
                    + 'cannot dereference an encrypted field, so it cannot be read.',
            );
        }
        let plain: string | null;
        try {
            plain = await engine.resolveSecretField(FLOW_CREDENTIAL_OBJECT, row.id, FLOW_CREDENTIAL_VALUE_FIELD);
        } catch (err) {
            throw new FlowCredentialUnresolvableError(
                `Flow '${flowName}': ${flowCredentialClassList([key])} is stored but could not be decrypted `
                    + `(${(err as Error)?.message ?? String(err)}). Register the crypto provider it was written with.`,
            );
        }
        if (typeof plain === 'string' && plain.length > 0) return plain;
        throw new FlowCredentialUnresolvableError(
            `Flow '${flowName}': ${flowCredentialClassList([key])} is stored but resolved to nothing — its `
                + 'ciphertext row is missing. Set a new one by saving the flow with an explicit value.',
        );
    }

    // ── the rows an earlier release wrote ─────────────────────────────────

    /**
     * Every package that holds the flow `name` in one of `state`'s readings:
     * the registry's holders, and the packages that store it, since a draft
     * holds no name in the registry, and a package missing from one boot is
     * missing from it too. `[]`: nobody has the flow. `undefined` when nothing
     * can say.
     */
    private async holdersIn(name: string, state: FlowCredentialState): Promise<readonly string[] | undefined> {
        const holders = this.holdersOf(name);
        if (holders === undefined) return undefined;
        const storedIn = async (states: readonly FlowCredentialState[]) => await this.ownership?.storedPackagesOf?.(name, states) ?? [];
        let stored = await storedIn(state === 'active' ? ['active'] : ['active', 'draft']);
        if (state === 'active' && holders.length === 0 && stored.length === 0) stored = await storedIn(['draft']);
        return [...new Set([...holders, ...stored.map((packageId) => this.writtenFor(name, packageId) ?? packageId)])];
    }

    /**
     * The rows of `name` in one state, each `earlier` one marked `unplaced` for
     * good when two or more packages hold the name: its value may be any of
     * theirs, and one of them leaving does not say whose. So too when nobody
     * holds it, so that no later holder is taken for its owner. Run at boot
     * ({@link settleStoredRows}) and by a write that lands. ⛔ Never by a read
     * or a judgement: those ask {@link standingOf}, which refuses the same rows
     * and leaves them as they are.
     *
     * @param holders the packages that hold the name ({@link holdersIn}).
     * @param first the one pass that also gives a row to its one holder: every
     *   package that has the flow in any state, so a package with only a draft of
     *   it keeps the row from being given to the other. Under it a `placed` row is judged again: of two processes that boot at once
     *   and see different packages, the one that sees two holders is right.
     */
    private async marked(
        engine: FlowCredentialEngine,
        name: string,
        state: FlowCredentialState,
        holders: readonly string[] | undefined,
        first?: readonly string[],
    ): Promise<ChannelRow[]> {
        const rows = await this.readRows(engine, name, state);
        if (holders === undefined || this.ownership?.isComplete?.() === false) return rows;
        const beside = (row: ChannelRow, claim: RowClaim, flowPackage: string) =>
            rows.some((other) => other.claim === claim && other.flow_package === flowPackage && keyOf(other) === keyOf(row));
        const only = holders.length === 1 ? holders[0] : undefined;
        const given = only !== undefined && first?.length === 1 && this.isSettledHolder(name, only);
        let wrote = false;
        for (const row of rows) {
            if (row.claim !== 'earlier' && !(first && row.claim === 'placed')) continue;
            if (only === undefined) {
                // A second one at a position keeps its digest: it is as refused, and nothing is removed for it.
                if (beside(row, 'unplaced', row.flow_package)) continue;
                await this.fileUnder(engine, row, row.flow_package, unplacedDigest(row.flow_package, row.node_id, row.credential_key));
                wrote = true;
            } else if (given && row.claim === 'earlier' && standingOf(row, only, holders) === 'own' && !beside(row, 'owned', only)) {
                await this.fileUnder(engine, row, only, placedDigest(only, row.node_id, row.credential_key));
                wrote = true;
            }
        }
        // Read back: another process may have judged a row first.
        return wrote ? await this.readRows(engine, name, state) : rows;
    }

    /**
     * Is `holder`, the one holder of `name`, known to be the package whose flow
     * it is? Not when all that is found is a customization package's stored
     * row: the package it customizes is missing from this boot. Nor when it is
     * a stored flow that names no package: the package that ships the name may
     * be missing, or come later, and that flow is then its customization.
     */
    private isSettledHolder(name: string, holder: string): boolean {
        if (holder === '') return false;
        return customizationBasePackageId(holder) === null || this.holdersOf(name)?.includes(holder) === true;
    }

    /** File `row` under another digest, if it still stands where it was read. The value is never touched. */
    private async fileUnder(engine: FlowCredentialEngine, row: ChannelRow, flowPackage: string, position: string): Promise<void> {
        await engine.update(
            FLOW_CREDENTIAL_OBJECT,
            { flow_package: flowPackage || null, position },
            { where: { id: row.id, position: row.position }, multi: true, context: SYSTEM_CONTEXT },
        );
    }

    private async deleteRow(engine: FlowCredentialEngine, row: ChannelRow): Promise<void> {
        await engine.delete(FLOW_CREDENTIAL_OBJECT, { where: { id: row.id }, context: SYSTEM_CONTEXT });
    }

    /**
     * The boot pass, once every package of the boot has registered. Every boot
     * marks the rows nobody can place ({@link marked}). The first one also
     * gives each `earlier` row of a name one package holds, a draft counted, to
     * that package for good, and leaves a record in the deployment ledger: a row that looks
     * `earlier` after that was written beside or after this rule, by an older
     * release, and is given to nobody. A name two packages held at that boot is
     * never given later, also when one of them has gone.
     *
     * Who holds each name is read before anything is written: when one cannot
     * be read this throws, nothing is marked, and the next boot tries again.
     *
     * `asksFor` says whether the package's flow reads this position from the
     * channel.
     */
    async settleStoredRows(asksFor: (name: string, flowPackage: string, nodeId: string, key: string) => boolean): Promise<StoredRowsReport> {
        const report: StoredRowsReport = { unplaced: [], unheld: [], undecided: [] };
        const engine = this.resolveEngine();
        if (!engine || this.ownership?.isComplete?.() === false) return report;
        const found = rowsOf(await engine.find(FLOW_CREDENTIAL_OBJECT, { fields: ['id', 'flow_name', 'state'], context: SYSTEM_CONTEXT }));
        const names = [...new Set(found.flatMap((row) => (typeof row.flow_name === 'string' ? [row.flow_name] : [])))].sort();
        const held = new Map<string, Record<FlowCredentialState, readonly string[]>>();
        for (const name of names) {
            const draft = await this.holdersIn(name, 'draft');
            const active = await this.holdersIn(name, 'active');
            if (draft === undefined || active === undefined) throw new Error(`which packages hold the flow '${name}' could not be read`);
            held.set(name, { draft, active });
        }
        const first = await this.isFirstPass(engine);
        for (const [name, holders] of held) {
            const drafts = await this.marked(engine, name, 'draft', holders.draft, first ? holders.draft : undefined);
            const rows = await this.marked(engine, name, 'active', holders.active, first ? holders.draft : undefined);
            this.setIndexed(name, rows);
            const packages = new Set<string>();
            const keys = new Set<string>();
            for (const flowPackage of this.holdersOf(name) ?? []) {
                for (const row of answering(rows, (row) => this.standingForRead(name, row, flowPackage, this.holdersOf(name))).values()) {
                    if (row.standing !== 'unplaced' || !asksFor(name, flowPackage, row.node_id, row.credential_key)) continue;
                    packages.add(flowPackage);
                    keys.add(row.credential_key);
                }
            }
            if (packages.size > 0) report.unplaced.push({ name, packages: [...packages], keys: [...keys] });
            if (!first) continue;
            if (holders.draft.length === 0 && holders.active.length === 0) report.unheld.push(name);
            // A flow that names no package keeps its row as it is, and there is nothing to do about it.
            else if (holders.draft.length === 1 && holders.draft[0] === '') continue;
            else if (packages.size === 0 && [...drafts, ...rows].some((row) => row.claim === 'earlier')) report.undecided.push(name);
        }
        if (first) await this.recordFirstPass(engine);
        for (const name of held.keys()) this.sayPassedOver(name);
        return report;
    }

    /** Has no boot of this rule settled the stored rows yet? `false` where there is no ledger to say. */
    private async isFirstPass(engine: FlowCredentialEngine): Promise<boolean> {
        if (this.ownership === undefined || !engine.getObject?.(DATA_MIGRATION_FLAG_OBJECT)) return false;
        const found = await engine.find(DATA_MIGRATION_FLAG_OBJECT, { where: { id: FLOW_CREDENTIAL_OWNERS_MIGRATION_ID }, fields: ['id'], context: SYSTEM_CONTEXT });
        return rowsOf(found).length === 0;
    }

    private async recordFirstPass(engine: FlowCredentialEngine): Promise<void> {
        const now = new Date().toISOString();
        const row: DataMigrationFlag & Record<string, unknown> = {
            id: FLOW_CREDENTIAL_OWNERS_MIGRATION_ID, last_run_at: now, applied_at: now, verified_at: null, blocking: 0, advisory: 0,
            created_at: now, updated_at: now,
        };
        try {
            await engine.insert(DATA_MIGRATION_FLAG_OBJECT, row, { context: SYSTEM_CONTEXT });
        } catch (err) {
            // Another process that booted at the same time recorded it first.
            if (await this.isFirstPass(engine)) throw err;
        }
    }

    // ── the write door ─────────────────────────────────────────────────────

    /**
     * The metadata save door's channel step, run immediately before the put:
     * move every explicit credential of `body` into the channel for
     * `(package, name, state)`, reconcile that package's rows the body no
     * longer positions, and return the body WITHOUT any credential — what is
     * stored. No other package's row is read, written or removed.
     *
     * Throws {@link FlowCredentialChannelRefusal} (503) when a value cannot be
     * stored safely; nothing is written in that case.
     *
     * [ADR-0150 D8 row R9, #31696] A save that names no package, under a name
     * two or more hold, is no holder's: one that sets a credential, clears one
     * where a row stands, or would delete a row naming no package is refused
     * with {@link PackageScopedNameRefusedError} (409), naming every holder,
     * before anything is written. A save that touches no row still saves.
     */
    async store(args: { name: string; state: FlowCredentialState; body: unknown; packageId?: string | null }): Promise<unknown> {
        const positions = flowCredentialPositions(args.body);
        const explicit = positions.filter((p) => p.form === 'value');
        const owner = this.writtenFor(args.name, args.packageId);
        const engine = this.resolveEngine();
        if (owner !== undefined && !engine) {
            // Nothing to write and nothing held: a body with no credential keeps
            // the composition's old behaviour; one WITH a credential is refused.
            if (explicit.length > 0) this.requireEngine(args.name);
            return stripFlowCredentialValues(args.body);
        }
        const live = keptPositions(positions);
        if (owner === undefined) {
            const rows = engine ? await this.readRows(engine, args.name, args.state) : [];
            const cleared = new Set(positions.filter((p) => p.form === 'cleared').map((p) => positionKey(p.nodeId, p.key)));
            if (explicit.length > 0 || rows.some((row) => cleared.has(keyOf(row)) || (row.flow_package === '' && !live.has(keyOf(row))))) {
                throw this.sharedNameWriteRefusal(args.name);
            }
            return stripFlowCredentialValues(args.body);
        }
        const holders = await this.holdersIn(args.name, args.state);
        const own = this.ownRows(await this.readRows(engine!, args.name, args.state), owner, holders);

        // 1. Every explicit value FIRST. With no crypto provider the engine
        //    refuses the first write before any row exists, so a refused save
        //    leaves the channel exactly as it was.
        for (const position of explicit) {
            const existing = own.get(positionKey(position.nodeId, position.key));
            try {
                if (existing) {
                    await engine!.update(
                        FLOW_CREDENTIAL_OBJECT,
                        {
                            id: existing.id,
                            // From here on the row is this rule's: this package's, whoever joins the name.
                            ...(existing.claim === 'owned' || this.ownership === undefined ? {} : {
                                flow_package: owner || null,
                                position: ownedDigest(owner, position.nodeId, position.key),
                            }),
                            [FLOW_CREDENTIAL_VALUE_FIELD]: position.value,
                        },
                        { context: SYSTEM_CONTEXT },
                    );
                } else {
                    await engine!.insert(
                        FLOW_CREDENTIAL_OBJECT,
                        {
                            flow_name: args.name,
                            // [ADR-0150 D8 row R9, #31696] The package whose flow it is, beside its name.
                            ...(owner === '' ? {} : { flow_package: owner }),
                            state: args.state,
                            node_id: position.nodeId,
                            credential_key: position.key,
                            position: ownedDigest(owner, position.nodeId, position.key),
                            [FLOW_CREDENTIAL_VALUE_FIELD]: position.value,
                        },
                        { context: SYSTEM_CONTEXT },
                    );
                }
            } catch (err) {
                if (isSecretProtectionFailure(err)) {
                    throw new FlowCredentialChannelRefusal(
                        `Flow '${args.name}' was not saved: it carries ${flowCredentialClassList(explicit.map((p) => p.key))}, `
                            + 'and a flow credential is kept only in the encrypted flow credential store, which needs a '
                            + 'crypto provider this deployment has not registered. Nothing was written. Register one '
                            + "on the data engine (setCryptoProvider — LocalCryptoProvider in development, a KMS-backed "
                            + 'provider in production) and save the flow again.',
                    );
                }
                throw err;
            }
        }

        // 2. This flow's rows whose position no longer holds a credential the
        //    channel keeps: cleared on purpose, replaced by something unusable,
        //    or gone. And the unplaced rows this save settles: the value it
        //    sets, or drops, at a position nobody else can claim.
        const set = new Set(explicit.map((p) => positionKey(p.nodeId, p.key)));
        for (const [k, row] of own) if (!live.has(k)) await this.deleteRow(engine!, row);
        // Marked only now: a save refused above leaves every row as it was.
        const rows = await this.marked(engine!, args.name, args.state, holders);
        for (const row of rows) {
            if (this.isSpentBy(row, owner, holders) && (set.has(keyOf(row)) || !live.has(keyOf(row)))) await this.deleteRow(engine!, row);
        }

        if (args.state === 'active') this.setWritten(args.name, await this.readRows(engine!, args.name, 'active'));
        return stripFlowCredentialValues(args.body);
    }

    /** The rows of `rows` that are `owner`'s own, by position. */
    private ownRows(rows: readonly ChannelRow[], owner: string, holders: readonly string[] | undefined): Map<string, ChannelRow> {
        // Before every package has arrived one holder may be only the first: no earlier row is taken for its own.
        const partial = this.ownership?.isComplete?.() === false;
        const own = new Map<string, ChannelRow>();
        for (const row of rows) {
            if (partial && !isGiven(row)) continue;
            const standing = this.ownership === undefined ? 'own' : standingOf(row, owner, holders);
            if (standing === 'own' && (row.claim === 'owned' || !own.has(keyOf(row)))) own.set(keyOf(row), row);
        }
        return own;
    }

    /** Is `row` an unplaced one that no holder but `owner` can still claim, so `owner`'s next save replaces it? */
    private isSpentBy(row: ChannelRow, owner: string, holders: readonly string[] | undefined): boolean {
        if (row.claim !== 'unplaced') return false;
        return row.flow_package === '' ? holders?.every((holder) => holder === owner) === true : row.flow_package === owner;
    }

    /**
     * The runtime authoring gate's half: the positions of `item` whose
     * credential is withheld (absent) and HELD by the channel for the package
     * whose flow it is — read as present, exactly as the carry-forward's
     * restored positions are. For a draft being published (`state: 'draft'`) a
     * draft row or the active row it would keep both count, each judged by the
     * packages that hold the name in its own state: a package with only a draft
     * is no holder of a live credential. Path spelling: `redactedKeys`'
     * (`nodes.0.config.secret`). Judges only: writes nothing.
     *
     * A withheld position whose only row nobody can place is refused, so the
     * author is told to save the credential again rather than that the flow
     * never had one.
     */
    async heldPaths(args: { name: string; state: FlowCredentialState; item: unknown; packageId?: string | null }): Promise<string[]> {
        const absent = flowCredentialPositions(args.item).filter((p) => p.form === 'absent');
        if (absent.length === 0) return [];
        const engine = this.resolveEngine();
        if (!engine) return [];
        const owner = this.writtenFor(args.name, args.packageId);
        const states: readonly FlowCredentialState[] = args.state === 'draft' ? ['draft', 'active'] : ['active'];
        const judged: Array<{ row: ChannelRow; holders: readonly string[] | undefined }> = [];
        for (const state of states) {
            const holders = await this.holdersIn(args.name, state);
            for (const row of await this.readRows(engine, args.name, state)) judged.push({ row, holders });
        }
        const rows = judged.map(({ row }) => row);
        if (owner === undefined || this.ownership === undefined) {
            const any = new Set(rows.map(keyOf));
            return absent.filter((p) => any.has(positionKey(p.nodeId, p.key))).map((p) => p.path);
        }
        const holdersOfRow = new Map(judged.map(({ row, holders }) => [row.id, holders]));
        const answers = answering(rows, (row) => standingOf(row, owner, holdersOfRow.get(row.id)));
        const held = absent.filter((p) => answers.has(positionKey(p.nodeId, p.key)));
        const unplaced = held.filter((p) => answers.get(positionKey(p.nodeId, p.key))!.standing === 'unplaced');
        if (unplaced.length > 0) throw new FlowCredentialSaveAgainRefusal(args.name, owner, unplaced.map((p) => p.key));
        return held.map((p) => p.path);
    }

    /**
     * R2 — the body a restore (rollback, revert) stores: every credential
     * removed, and NOTHING written here. The channel keeps its current
     * credential, so a restore never puts an exposed value back at rest and
     * never appends a history copy of one.
     */
    strip(body: unknown): unknown {
        return stripFlowCredentialValues(body);
    }

    /**
     * Publish: promote the draft's rows into the live ones, for the body just
     * promoted to active, of the package whose draft it was. Per position: a
     * draft row replaces the active one; an absent position with no draft row
     * keeps the active one; a cleared, unusable or vanished position loses its
     * active row. The draft rows are consumed either way.
     *
     * [ADR-0150 D8 row R9, #31696] A publish that names no package, under a
     * name two or more hold, is no holder's: one that would promote, consume or
     * remove a row naming no package is refused (409), as {@link store} is.
     */
    async promote(args: { name: string; body: unknown; packageId?: string | null }): Promise<{ promoted: number; removed: number }> {
        const engine = this.requireEngine(args.name);
        const positions = flowCredentialPositions(args.body);
        const kept = keptPositions(positions);
        const owner = this.writtenFor(args.name, args.packageId);
        if (owner === undefined) {
            const unnamed = (rows: ChannelRow[]) => rows.filter((row) => row.flow_package === '');
            const draft = unnamed(await this.readRows(engine, args.name, 'draft'));
            const active = unnamed(await this.readRows(engine, args.name, 'active'));
            if (draft.length > 0 || active.some((row) => !kept.has(keyOf(row)))) throw this.sharedNameWriteRefusal(args.name);
            return { promoted: 0, removed: 0 };
        }
        // Each state's rows by that state's holders: a draft beside this one holds no live name.
        const holders = await this.holdersIn(args.name, 'active');
        const rows = await this.marked(engine, args.name, 'active', holders);
        const drafting = await this.holdersIn(args.name, 'draft');
        const draft = this.ownRows(await this.marked(engine, args.name, 'draft', drafting), owner, drafting);
        const active = this.ownRows(rows, owner, holders);
        const set = new Set<string>();
        let promoted = 0;
        let removed = 0;
        for (const position of positions) {
            if (position.form !== 'absent') continue;
            const k = positionKey(position.nodeId, position.key);
            const pending = draft.get(k);
            if (!pending) continue;
            const current = active.get(k);
            if (current) await this.deleteRow(engine, current);
            await engine.update(FLOW_CREDENTIAL_OBJECT, { id: pending.id, state: 'active' }, { context: SYSTEM_CONTEXT });
            draft.delete(k);
            active.delete(k);
            set.add(k);
            promoted++;
        }
        for (const [k, row] of active) {
            if (kept.has(k)) continue;
            await this.deleteRow(engine, row);
            removed++;
        }
        for (const row of draft.values()) await this.deleteRow(engine, row);
        for (const row of rows) {
            if (this.isSpentBy(row, owner, holders) && (set.has(keyOf(row)) || !kept.has(keyOf(row)))) await this.deleteRow(engine, row);
        }
        this.setWritten(args.name, await this.readRows(engine, args.name, 'active'));
        return { promoted, removed };
    }

    /**
     * A stored row was deleted: drop its package's channel rows of every state
     * that package no longer stores, so a credential never outlives the flow it
     * belonged to — and a later flow of the same name never inherits it. An
     * `earlier` row that stands as that package's own goes with them: the flow
     * that remains under the name is not the one it was saved on. The last
     * holder's delete drops every row of the name.
     *
     * `deletedState: 'draft'` says that only a draft went. Its package was no
     * holder of the live name by it, so the live rows stay as they are. Absent:
     * the caller cannot say, and the package is taken for a live holder.
     */
    async prune(args: {
        name: string;
        liveStates: ReadonlySet<FlowCredentialState>;
        packageId?: string | null;
        deletedState?: FlowCredentialState;
    }): Promise<number> {
        const engine = this.resolveEngine();
        if (!engine) return 0;
        const owner = this.writtenFor(args.name, args.packageId);
        let removed = 0;
        for (const state of ['draft', 'active'] as const) {
            if (args.liveStates.has(state)) continue;
            const holders = await this.holdersIn(args.name, 'draft');
            const last = holders === undefined || holders.length === 0;
            if (state === 'active' && args.deletedState === 'draft' && !last) continue;
            // The deleted flow held the name beside whoever holds it now.
            const among = owner === undefined ? holders : [...new Set([...holders ?? [], owner])];
            for (const row of await this.marked(engine, args.name, state, among)) {
                const ofOwner = owner !== undefined && (row.claim === 'unplaced'
                    ? owner !== '' && row.flow_package === owner
                    : standingOf(row, owner, among) === 'own');
                if (!last && !ofOwner) continue;
                await this.deleteRow(engine, row);
                removed++;
            }
            if (state === 'active') this.setWritten(args.name, await this.readRows(engine, args.name, 'active'));
        }
        return removed;
    }

    /**
     * [ADR-0150 D8 row R9, #31696] The save door's refusal of a credential write
     * that names no package under a flow name two or more hold: the ADR-0150
     * refusal (409 `RESOURCE_CONFLICT`), every holder named, prefixed with what
     * was refused.
     */
    private sharedNameWriteRefusal(name: string): PackageScopedNameRefusedError {
        const refusal = this.ownership!.resolutionOf(name) as PackageScopedRefusal;
        return new PackageScopedNameRefusedError({
            ...refusal,
            message: `Flow '${name}' was not saved: it sets or clears a flow credential, and a flow credential belongs to `
                + 'one package\'s flow, but this save names no package. Nothing was written. ' + refusal.message,
        });
    }
}

/** The columns every read of a channel row asks for. */
const ROW_FIELDS = ['id', 'flow_name', 'flow_package', 'node_id', 'credential_key', 'position'];

function channelRowOf(raw: Record<string, unknown>): ChannelRow | undefined {
    if (typeof raw.node_id !== 'string' || typeof raw.credential_key !== 'string') return undefined;
    if (typeof raw.id !== 'string' && typeof raw.id !== 'number') return undefined;
    const at = { node_id: raw.node_id, credential_key: raw.credential_key };
    const flowPackage = rowPackage(raw);
    return { id: String(raw.id), ...at, flow_package: flowPackage, position: String(raw.position ?? ''), claim: rowClaimOf({ ...at, position: raw.position }, flowPackage) };
}

function keyOf(row: ChannelRow): string {
    return positionKey(row.node_id, row.credential_key);
}

/** The positions whose credential the channel keeps for this body: withheld, or set by it. */
function keptPositions(positions: readonly FlowCredentialPosition[]): Set<string> {
    return new Set(positions.filter((p) => p.form === 'absent' || p.form === 'value').map((p) => positionKey(p.nodeId, p.key)));
}

/** What to do about a credential nobody can place, as every refusal and the boot's warning say it. */
export const SAVE_FLOW_CREDENTIAL_AGAIN =
    'Set it again on the flow and save, or save it empty if the flow needs none.';

/** The save and publish doors' refusal: this flow's credential has to be saved again first. */
class FlowCredentialSaveAgainRefusal extends Error {
    readonly code = 'RESOURCE_CONFLICT';
    readonly status = 409;
    readonly statusCode = 409;
    constructor(name: string, flowPackage: string, keys: string[]) {
        super(
            `Flow '${name}'${ofPackage(flowPackage)} was not saved: ${flowCredentialClassList(keys)} was saved before a flow `
                + `credential belonged to one flow of one package, and more than one package has held a flow named '${name}', `
                + `so it is not used. Nothing was written. ${SAVE_FLOW_CREDENTIAL_AGAIN}`,
        );
        this.name = 'FlowCredentialSaveAgainRefusal';
    }
}

/** The refusal of a read that meets a stored row nobody can place. */
function unplacedRowRefusal(name: string, flowPackage: string | undefined, keys: string[]): FlowCredentialUnresolvableError {
    return new FlowCredentialUnresolvableError(
        `Flow '${name}'${flowPackage === undefined ? '' : ofPackage(flowPackage)}: ${flowCredentialClassList(keys)} was saved before `
            + `a flow credential belonged to one flow of one package, and more than one package has held a flow named '${name}', `
            + `so it is not used. ${SAVE_FLOW_CREDENTIAL_AGAIN}`,
    );
}

/** The refusal of a read that cannot tell whether a stored row is this flow's: the stored flows could not be read. */
function unreadStoringRefusal(name: string, keys: string[], cause?: unknown): FlowCredentialUnresolvableError {
    return new FlowCredentialUnresolvableError(
        `Flow '${name}': ${flowCredentialClassList(keys)} is not used, because the stored flows of this name could not be read`
            + `${cause === undefined ? '' : ` (${(cause as Error)?.message ?? String(cause)})`}, so whose credential it is cannot be told. `
            + 'It is read again at the next use.',
    );
}

function ofPackage(flowPackage: string): string {
    return flowPackage ? ` of package "${flowPackage}"` : ' (no package)';
}

/** The packages that store a flow `name`, by lifecycle state (`null`: a row bound to none). Never reads a body. */
export async function storedFlowPackages(
    engine: Pick<FlowCredentialEngine, 'find'>,
    name: string,
): Promise<Array<{ state: FlowCredentialState; packageId: string | null }>> {
    const found = await engine.find('sys_metadata', {
        where: { type: FLOW_METADATA_TYPE, name },
        fields: ['state', 'package_id'],
        context: SYSTEM_CONTEXT,
    });
    const out: Array<{ state: FlowCredentialState; packageId: string | null }> = [];
    for (const row of rowsOf(found)) {
        if (row.state !== 'draft' && row.state !== 'active') continue;
        out.push({ state: row.state, packageId: typeof row.package_id === 'string' && row.package_id !== '' ? row.package_id : null });
    }
    return out;
}

/**
 * Which lifecycle states of the flow `name` still have a stored row — read
 * after a delete, so {@link FlowCredentialChannel.prune} drops only the rows
 * whose stored row is gone. Given `packageId` (`null`: bound to none), only
 * that package's rows count.
 */
export async function storedFlowStates(
    engine: Pick<FlowCredentialEngine, 'find'>,
    name: string,
    packageId?: string | null,
): Promise<Set<FlowCredentialState>> {
    const rows = await storedFlowPackages(engine, name);
    return new Set(rows.filter((row) => packageId === undefined || row.packageId === packageId).map((row) => row.state));
}

/** The positions of a definition that hold an explicit credential — what a migration moves. */
export function explicitFlowCredentials(definition: unknown): FlowCredentialPosition[] {
    return flowCredentialPositions(definition).filter((p) => p.form === 'value');
}

/** Re-exported so a caller reaches the channel's metadata type through one import. */
export { FLOW_METADATA_TYPE };
