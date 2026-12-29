// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `create_record` with a `collection`: one record per item of a list, in one
 * step.
 *
 * ## What the step promises
 *
 *  - Every record passes the permissions, field security, hooks, validation,
 *    reference checks and audit a record created alone passes. The records are
 *    handed to the engine in groups (`IDataEngine.insertMany`), which runs all
 *    of that per record and saves the trips to the store.
 *  - A record the engine REFUSES (a throw that declares a 4xx status,
 *    `declaresRefusal`) is a result, not a failure: the others are created,
 *    and the flow reads which was refused and why. That holds when all are.
 *    The step reports it as `refusedWrites`, for whoever started the run.
 *  - Anything else is a FAULT and fails the step where it is met. What may be
 *    stored is never written again.
 *  - The list is not a transaction: what was created before a fault stays.
 *
 * ## Why a group has a unit of its own
 *
 * `insertMany` refuses the WHOLE call for a unique violation and for a
 * `beforeInsert` or `afterInsert` hook that throws, and such a throw says
 * nothing about what was stored. So a group runs in a transaction, or in a
 * savepoint inside one that is open. When it does not go through, it has been
 * rolled back, and its records go one by one, and that pass decides. ⛔ A
 * group that was rolled back is never the final word, whatever its error: the
 * error may belong to the group and not to any of its records.
 *
 * Where no unit covers the object there is no group ({@link writerFor}).
 *
 * ## Limits, as measured
 *
 *  - Both kinds of hook may run twice for the records of a group that was
 *    refused.
 *  - Inside an open unit, work an `async` after-hook queued for the commit still
 *    runs when its group was undone (see `runInSavepoint`).
 *  - The engine keeps a rollback that failed to itself and answers the original
 *    error. No COMMIT was sent then, so nothing of the group is stored.
 */

import { canRunInSavepoint, openTransactionKind, runInSavepoint } from '@objectstack/objectql';
import { StoredRows } from '@objectstack/metadata-protocol';
import { engineCanRollBack } from '@objectstack/core';
import type { AutomationContext, IDataEngine, InsertManyOutcome, ISecurityService, SecurityContext } from '@objectstack/spec/contracts';
import type { DroppedFieldsEvent } from '@objectstack/spec/data';
import type { CreateRecordConfigParsed, FlowRefusedWrites } from '@objectstack/spec/automation';
import { StandardErrorCode } from '@objectstack/spec/api';
import { isSummaryRecomputeRefusal, staleSummaryAnswerLines } from '@objectstack/types';
import type { AutomationEngine, NodeExecutionResult } from '../engine.js';
import { dryRunActive } from '../dry-run.js';
import { isGuardRefusal } from '../guard-refusal.js';
import { declaresRefusal, refusalCarriedBy } from '../inner-refusal.js';
import { foldDropEvents } from '../run-dropped-fields.js';
import type { RunDataContext } from '../runtime-identity.js';
import type { VariableMap } from './template.js';
import { collectionNotAList, copyLiteral, resolveCollectionSlot } from './value-slot-map.js';

/** The most items one step takes: a `map`'s number, and not authorable. */
export const MAX_CREATE_RECORD_ITEMS = 10_000;

/** The refusals the flow is handed; `refused` counts all of them. */
const MAX_LISTED_REFUSALS = 200;

/**
 * Records per group. Not part of any contract: chosen by measurement. Of 25,
 * 50, 100 and 200, larger groups gained nothing over 50, and one refused record
 * cost more in them.
 */
const GROUP_SIZE = 50;

/** One refused record, as the flow reads it. `index` is its position in the list. */
interface ListRefusal { index: number; message: string; code?: string }

type Row = Record<string, unknown>;
type Logger = { warn(message: string): void; error(message: string): void };

/** What the node hands over: the single form's own steps, so the two cannot drift. */
export interface CreateRecordListDeps {
    readonly engine: AutomationEngine;
    readonly logger: Logger;
    /** `undefined` with no data engine registered. */
    readonly data: IDataEngine | undefined;
    readonly security: () => Pick<ISecurityService, 'canWriteObject'> | undefined;
    /** The run's data context; asked once, before the first write. */
    readonly dataContext: () => RunDataContext | undefined;
    /** The node's `fields`, computed in `scope`. */
    readonly resolveFields: (scope: VariableMap) => Promise<{ fields: Row } | { error: string }>;
    /** The platform stamps a system run's new row gets. */
    readonly stamp: (fields: Row, dataCtx: RunDataContext | undefined) => void;
    readonly droppedFieldsWarning: (event: DroppedFieldsEvent) => string;
}

/** The body of `create_record`'s executor for a config that declares `collection`. */
export async function createRecordList(
    node: { id: string },
    cfg: CreateRecordConfigParsed & { objectName: string },
    variables: VariableMap,
    context: AutomationContext,
    deps: CreateRecordListDeps,
): Promise<NodeExecutionResult> {
    const { objectName } = cfg;
    // Bound here and not from the step's output, so a `fault` path reads it too,
    // and never an earlier pass's result.
    const bind = (tally: ListTally): void => {
        if (cfg.outputVariable) variables.set(cfg.outputVariable, tally.result());
    };
    let collection: unknown;
    try {
        collection = resolveCollectionSlot(deps.engine, cfg.collection, variables, context);
    } catch (error) {
        // Not before the expression, which may read that very variable.
        bind(new ListTally(0));
        throw error;
    }
    if (!Array.isArray(collection)) {
        bind(new ListTally(0));
        return { success: false, error: `create_record '${node.id}': ${collectionNotAList(cfg.collection, collection)}` };
    }
    const tally = new ListTally(collection.length);
    if (collection.length > MAX_CREATE_RECORD_ITEMS) {
        bind(tally);
        return {
            success: false,
            error: `create_record '${node.id}': collection length ${collection.length} exceeds the ${MAX_CREATE_RECORD_ITEMS} cap`,
        };
    }

    // Every value before the first write, so a faulting expression writes nothing.
    const computed = await computeRows(node.id, cfg, collection, variables, deps);
    if ('error' in computed) {
        bind(tally);
        return { success: false, error: computed.error };
    }
    const rows = computed.rows;

    if (!deps.data) {
        deps.logger.warn(`[create_record] no data engine; skipping ${rows.length} ${objectName}`);
        // Placeholders, as the single form binds one; `acted` counts no row.
        const stamp = Date.now();
        rows.forEach((_, i) => tally.create({ id: `mock-${objectName}-${stamp}-${i}` }));
        bind(tally);
        return { success: true, output: tally.counts(), metrics: { acted: 0 } };
    }

    const dataCtx = deps.dataContext();
    for (const row of rows) deps.stamp(row, dataCtx);

    let fault: ListFault | undefined;
    try {
        if (dryRunActive()) {
            // One call for the whole list, and no unit: the stand-in makes no
            // write and judges the permission itself, so the step reports one
            // write.
            for (const outcome of await deps.data.insertMany!(objectName, rows, { context: dataCtx })) tally.settle(outcome);
        } else if (rows.length > 0) {
            await assertMayCreate(deps.security, objectName, dataCtx);
            fault = await writeRows(deps.data, objectName, rows, dataCtx, tally, deps.logger);
        }
    } catch (error) {
        fault = { error };
    }

    bind(tally);
    const droppedFields = foldDropEvents([tally.dropped]);
    const advisories = [
        ...(droppedFields ?? []).map((e) => deps.droppedFieldsWarning(e)),
        ...(!fault && tally.total > 0 && tally.created === 0
            ? [
                `create_record(${objectName}): none of the ${tally.total} records was created, all were refused. `
                + `The first (item ${tally.refusals[0]!.index}): ${tally.refusals[0]!.message}`,
            ]
            : []),
    ];
    const reported = {
        metrics: { acted: tally.created },
        ...(advisories.length > 0 ? { warnings: advisories } : {}),
        ...(droppedFields ? { droppedFields } : {}),
        ...tally.refusedWrites(objectName),
    };
    if (fault) {
        const code = codeOf(fault.error);
        return {
            success: false,
            error: faultText(objectName, fault, tally),
            ...(code === StandardErrorCode.enum.DUPLICATE_RECORD || code === StandardErrorCode.enum.PERMISSION_DENIED ? { code } : {}),
            ...refusalCarriedBy(fault.error),
            ...reported,
        };
    }
    return { success: true, output: tally.counts(), ...reported };
}

/**
 * The values of each record. The item (and index) is bound in a copy of the
 * run's variables, so the names exist for `fields` alone: an enclosing loop's
 * `item` stays what it is, and so does what a `parallel` branch beside this one
 * reads meanwhile.
 */
async function computeRows(
    nodeId: string,
    cfg: CreateRecordConfigParsed,
    collection: readonly unknown[],
    variables: VariableMap,
    deps: CreateRecordListDeps,
): Promise<{ rows: Row[] } | { error: string }> {
    const scope: VariableMap = new Map(variables);
    const rows: Row[] = [];
    for (const [index, item] of collection.entries()) {
        scope.set(cfg.iteratorVariable || 'item', item);
        if (cfg.indexVariable) scope.set(cfg.indexVariable, index);
        try {
            const resolved = await deps.resolveFields(scope);
            if ('error' in resolved) return resolved;
            rows.push(resolved.fields);
        } catch (err) {
            // Wrong metadata stays the guard refusal it is.
            if (isGuardRefusal(err)) throw err;
            return { error: `create_record '${nodeId}': item ${index}: ${messageOf(err)} (nothing was written)` };
        }
    }
    return { rows };
}

/**
 * May the run's identity create this object at all? Asked once, of the object
 * and not of a record: without the right every record would be refused alike,
 * and a flow that nobody may run would read as one that created nothing.
 * Nothing is asked where no service judges it.
 */
async function assertMayCreate(
    security: CreateRecordListDeps['security'],
    objectName: string,
    dataCtx: RunDataContext | undefined,
): Promise<void> {
    const svc = security();
    if (typeof svc?.canWriteObject !== 'function') return;
    let allowed = false;
    // The check's own contract: a throw is a denial.
    try { allowed = await svc.canWriteObject(objectName, 'insert', dataCtx as SecurityContext | undefined); } catch { allowed = false; }
    if (!allowed) {
        throw Object.assign(
            new Error(`This run may not create '${objectName}' records (object-level write check).`),
            { status: 403, code: StandardErrorCode.enum.PERMISSION_DENIED },
        );
    }
}

/** Why the step stopped, and at which record. */
interface ListFault {
    error: unknown;
    /** The item it was met at; absent when it was met before any write. */
    index?: number;
    /** What is known of the records whose answer is missing. */
    unsettled?: string;
}

/** What has been answered so far, in list order. */
class ListTally {
    created = 0;
    refused = 0;
    /** The first refusal that carries a code, as a failed run would answer it. */
    first: FlowRefusedWrites['first'];
    readonly ids: unknown[] = [];
    readonly refusals: ListRefusal[] = [];
    readonly dropped: DroppedFieldsEvent[] = [];

    constructor(readonly total: number) {}

    /** The position in the list of the next record to be answered. */
    get next(): number { return this.created + this.refused; }

    create(record: unknown, droppedFields?: readonly DroppedFieldsEvent[]): void {
        this.created++;
        this.ids.push(record !== null && typeof record === 'object' ? (record as Row).id : record);
        if (droppedFields) this.dropped.push(...droppedFields);
    }

    refuse(error: unknown): void {
        const listed = this.refusals.length < MAX_LISTED_REFUSALS;
        if (listed || !this.first) {
            const { userMessage, innerRefusal } = refusalCarriedBy(error);
            if (innerRefusal) this.first ??= { ...innerRefusal, ...(userMessage !== undefined ? { userMessage } : {}) };
            if (listed) {
                const code = codeOf(error) === StandardErrorCode.enum.DUPLICATE_RECORD
                    ? StandardErrorCode.enum.DUPLICATE_RECORD
                    : innerRefusal?.code;
                this.refusals.push({ index: this.next, message: userMessage ?? messageOf(error), ...(code ? { code } : {}) });
            }
        }
        this.refused++;
    }

    settle(outcome: InsertManyOutcome): void {
        if (outcome.ok) this.create(outcome.record, outcome.droppedFields);
        else this.refuse(outcome.error);
    }

    counts(): { total: number; created: number; refused: number } {
        return { total: this.total, created: this.created, refused: this.refused };
    }

    /** What the step reports to whoever started the run; nothing when no record was refused. */
    refusedWrites(object: string): { refusedWrites?: FlowRefusedWrites[] } {
        if (this.refused === 0) return {};
        const { total, created: written, refused, first } = this;
        return { refusedWrites: [{ object, total, written, refused, ...(first ? { first } : {}) }] };
    }

    result(): Row {
        return {
            ...this.counts(),
            ids: this.ids,
            refusals: this.refusals,
            ...(this.refused > this.refusals.length ? { refusalsTruncated: true } : {}),
        };
    }
}

/** How the records reach the store from where the step runs. */
type Writer =
    /** Each group in a transaction of its own; a record alone needs none. */
    | 'transaction'
    /** In the open transaction: each group, then each record, in a savepoint. */
    | 'savepoint'
    /** One by one, each its own write. */
    | 'single'
    /** One by one in an open unit a refused statement may have ended. */
    | 'bound';

/**
 * A group needs a unit that covers the object: `engine.transaction()` opens one
 * on the default datasource only, and refuses a write elsewhere.
 */
function writerFor(data: IDataEngine, objectName: string, dataCtx: RunDataContext | undefined): Writer {
    const open = openTransactionKind(data, (dataCtx as { transaction?: unknown } | undefined)?.transaction);
    if (open === 'joined' && canRunInSavepoint(data)) return 'savepoint';
    if (open !== 'none') return 'bound';
    return typeof data.insertMany === 'function' && engineCanRollBack(data) && onDefaultDriver(data, objectName) ? 'transaction' : 'single';
}

function onDefaultDriver(data: unknown, objectName: string): boolean {
    const e = data as {
        getDriverForObject?: (object: string) => unknown;
        getDefaultDriverName?: () => string | undefined;
        getDriverByName?: (name: string) => unknown;
    };
    try {
        const name = e.getDefaultDriverName?.();
        const driver = name ? e.getDriverByName?.(name) : undefined;
        return driver != null && e.getDriverForObject?.(objectName) === driver;
    } catch {
        return false;
    }
}

/** Write every row, in list order; answers the fault that stopped it, if one did. */
async function writeRows(
    data: IDataEngine,
    objectName: string,
    rows: readonly Row[],
    dataCtx: RunDataContext | undefined,
    tally: ListTally,
    logger: Logger,
): Promise<ListFault | undefined> {
    const call = new EngineCalls(data, objectName, dataCtx, logger);
    let writer = writerFor(data, objectName, dataCtx);
    for (let at = 0; at < rows.length;) {
        const group = rows.slice(at, at + GROUP_SIZE);
        if (typeof data.insertMany === 'function' && (writer === 'transaction' || writer === 'savepoint')) {
            const answer = writer === 'transaction' ? await groupInTransaction(call, group) : await groupInSavepoint(call, group);
            if ('settled' in answer) {
                for (const outcome of answer.settled) tally.settle(outcome);
                at += group.length;
                continue;
            }
            if ('ended' in answer) return { index: at, error: answer.ended };
            if ('commitFailed' in answer) {
                const unsettled = `the commit of items ${at} to ${at + group.length - 1} failed, so it is not known whether they are stored`;
                return { index: at, error: answer.commitFailed, unsettled };
            }
            if (answer.noUnits) writer = 'single';
        }
        for (const row of group) {
            const fault = await writeOne(call, writer, row, tally);
            if (fault) return { index: at, ...fault };
            at++;
        }
    }
    return undefined;
}

/** The engine's `transaction`, which {@link engineCanRollBack} vouched for and `IDataEngine` does not declare. */
interface TransactionalEngine {
    transaction<T>(body: (trxCtx: unknown) => Promise<T>, baseContext: unknown, options: { require: true }): Promise<T>;
}

type GroupAnswer =
    | { settled: InsertManyOutcome[] }
    /** Nothing of the group is stored: its records go one by one. */
    | { undone: true; noUnits?: boolean }
    /** The commit failed and does not say what became of the group. */
    | { commitFailed: unknown }
    /** The open transaction is over: nothing more can be written in it. */
    | { ended: unknown };

async function groupInTransaction(call: EngineCalls, rows: readonly Row[]): Promise<GroupAnswer> {
    const engine = call.data as IDataEngine & TransactionalEngine;
    let bodyEntered = false;
    let bodyReturned = false;
    try {
        const settled = await engine.transaction(async (trxCtx) => {
            bodyEntered = true;
            // A handle with no savepoints may be no transaction of the
            // database: the in-memory store restores a snapshot of ALL its
            // rows, other writers' included. Nothing is written in one, so
            // there is nothing to roll back.
            const outcomes = canRunInSavepoint(call.data) ? await call.many(rows, trxCtx as RunDataContext) : undefined;
            bodyReturned = true;
            return outcomes;
        }, call.dataCtx, { require: true });
        return settled ? { settled } : { undone: true, noUnits: true };
    } catch (error) {
        if (!bodyEntered && isTransactionUnsupported(error)) return { undone: true, noUnits: true };
        // The body threw, or never ran: the engine sent no COMMIT.
        if (!bodyReturned || saysNothingStored(error)) return { undone: true };
        return { commitFailed: error };
    }
}

async function groupInSavepoint(call: EngineCalls, rows: readonly Row[]): Promise<GroupAnswer> {
    try {
        return { settled: await runInSavepoint(call.data, () => call.many(rows, call.dataCtx)) };
    } catch (error) {
        // MySQL ended the whole transaction: no later record can be stored in it.
        if (codeOf(error) === LOCK_CONFLICT) return { ended: error };
        return { undone: true };
    }
}

/** Write one record and settle it, or answer why the step stops at it. */
async function writeOne(call: EngineCalls, writer: Writer, row: Row, tally: ListTally): Promise<Omit<ListFault, 'index'> | undefined> {
    try {
        tally.settle(writer === 'savepoint' ? await runInSavepoint(call.data, () => call.one(row)) : await call.one(row));
        return undefined;
    } catch (error) {
        if (writer === 'savepoint') {
            if (codeOf(error) === LOCK_CONFLICT || !declaresRefusal(error)) return { error };
        } else {
            if (call.stored(row)) return { error, unsettled: 'that record is stored: what failed runs after its write' };
            if (!declaresRefusal(error)) return { error, unsettled: 'it is not known whether that record is stored' };
            // An engine that is not the platform's cannot say whether a record
            // it refuses is stored all the same.
            if (!call.answersStored) return { error, unsettled: 'it is not known whether that record is stored' };
            // PostgreSQL ends a transaction on a refused statement.
            if (writer === 'bound') return { error, unsettled: 'the step runs in a transaction that takes no savepoint, so nothing can be written after a refusal' };
        }
        tally.refuse(error);
        return undefined;
    }
}

/** The two engine calls, each on a copy of the values so that a hook's change never reaches a second attempt. */
class EngineCalls {
    private readonly storedRows = new StoredRows();

    constructor(
        readonly data: IDataEngine,
        private readonly objectName: string,
        readonly dataCtx: RunDataContext | undefined,
        private readonly logger: Logger,
    ) {}

    /** `StoredRows` asks the platform's own engine, the one with `insertMany`. */
    get answersStored(): boolean { return typeof this.data.insertMany === 'function'; }

    /** Was `row` stored by {@link one}, although that threw? */
    stored(row: Row): boolean { return this.storedRows.has(row); }

    /**
     * A record that failed for no reason of its own ends the group: undone, it
     * is tried alone, where the fault is certain to be this record's.
     */
    async many(rows: readonly Row[], dataCtx: RunDataContext | undefined): Promise<InsertManyOutcome[]> {
        const outcomes = await this.landed(
            () => this.data.insertMany!(this.objectName, rows.map((row) => copyLiteral(row) as Row), { context: dataCtx }),
        ) as InsertManyOutcome[];
        for (const outcome of outcomes) if (!outcome.ok && !declaresRefusal(outcome.error)) throw outcome.error;
        return outcomes;
    }

    async one(row: Row): Promise<InsertManyOutcome> {
        const droppedFields: DroppedFieldsEvent[] = [];
        const options = { context: this.dataCtx, onFieldsDropped: (e: DroppedFieldsEvent) => { droppedFields.push(e); } };
        const answer = await this.storedRows.insertOne(row, options, (asking) =>
            this.landed(() => this.data.insert(this.objectName, copyLiteral(row), asking)));
        return { ok: true, record: (Array.isArray(answer) ? answer[0] : answer) as Row, droppedFields };
    }

    /**
     * Records that are stored while a parent's roll-up could not be recomputed
     * are created, as in the single form: the answer they earned, and the stale
     * column said in the log. Caught here, inside the unit, so that it commits.
     */
    private async landed(write: () => Promise<unknown>): Promise<unknown> {
        try {
            return await write();
        } catch (e) {
            if (!isSummaryRecomputeRefusal(e)) throw e;
            for (const line of staleSummaryAnswerLines(e, this.objectName)) this.logger.error(`[create_record] ${line}`);
            return e.written;
        }
    }
}

const LOCK_CONFLICT = 'LOCK_CONFLICT';

function codeOf(error: unknown): unknown {
    return error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** The engine opened no unit: the driver declares none, or refused to begin one for that reason. */
function isTransactionUnsupported(error: unknown): boolean {
    return codeOf(error) === 'ERR_TRANSACTION_UNSUPPORTED' || (error as { status?: unknown } | null)?.status === 501;
}

/**
 * Does the answer to a failed COMMIT say that nothing was stored? The SQL
 * driver says it in two ways: the transaction lost to another one, or the
 * database rolled back what it was asked to commit. Every other answer, a lost
 * connection among them, leaves it open.
 */
function saysNothingStored(error: unknown): boolean {
    return codeOf(error) === LOCK_CONFLICT
        || (codeOf(error) === StandardErrorCode.enum.DATABASE_ERROR
            && messageOf(error).startsWith('The database rolled this transaction back instead of committing it'));
}

function faultText(objectName: string, fault: ListFault, tally: ListTally): string {
    const what = messageOf(fault.error);
    if (fault.index === undefined) return `create_record(${objectName}) failed: ${what}`;
    const { total, created, refused } = tally;
    return `create_record(${objectName}) failed at item ${fault.index}: ${what}${fault.unsettled ? ` (${fault.unsettled})` : ''}. `
        + `Of ${total} records, ${created} were created and ${refused} refused; ${total - created - refused} have no result.`;
}
