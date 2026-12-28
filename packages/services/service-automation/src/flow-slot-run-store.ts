// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D8 row R8, #31696] The engine's view of an attached
 * {@link SuspendedRunStore}: what the engine hands it and reads back carries
 * the flow's slot KEY (./flow-slots.ts) as `flowName`, as every record the
 * engine keeps does; what the store holds carries the flow's NAME and, beside
 * it, its PACKAGE (`sys_automation_run.flow_name` / `flow_package`).
 *
 * So every row the engine writes names the package whose flow the run is,
 * and a stored run resumes on the slot `(flow_name, flow_package)` names — on
 * no other package's flow of that name. A row that names no package (an
 * environment-authored flow, a row written before the column was stamped)
 * reads as the bare name, as before. [#42773] Where two packages hold the name,
 * the bare name is neither's: such a row reads as the one flow whose body it
 * ran (`flow_checksum`), and as no flow when none or more than one is that body.
 *
 * The view is transparent where it can be: a record whose key is its name and
 * whose flow no package holds passes through unchanged, and an optional
 * method the store does not implement is not implemented here either, so the
 * engine's own capability checks (`typeof store.claimSuspension`) read the
 * store's answer.
 */

import type { ServedOrganizations } from '@objectstack/core';
import type { RunRecord, SuspendedRun, SuspendedRunStore } from './engine.js';
import { bindCalledRunMarks, calledRunMarksOf } from './called-run-mark.js';
import type { ParksSuspensionIfAbsent, TakesConsumedSuspension } from './suspension-park-if-absent.js';

/** How the view maps a key to the stored pair and back. */
export interface FlowSlotRunCoordinates {
    /** The stored `(name, package)` of the run of the flow filed under `key`. */
    readonly stored: (key: string, flowPackage: string | undefined) => { flowName: string; flowPackage?: string };
    /** The key a stored `(name, package)` names now; `flowChecksum` is the body the run ran, where recorded. */
    readonly key: (flowName: string, flowPackage: string | undefined, flowChecksum: string | undefined) => string;
}

/**
 * What the view keeps beside the store's members: the terminal writes this
 * engine has handed to the store and not heard of yet. `recordTerminal` is not
 * awaited by the run it records, so a strand's row can still be on its way when
 * the run is restored, and would then land AFTER the restore, with the
 * snapshot the restore has already used.
 */
export interface SettlesTerminalWrites {
    /** Resolves once every terminal write of `runId` handed over so far has landed or failed. Never rejects. */
    terminalWritesSettled(runId: string): Promise<void>;
}

/** Wait for this engine's own terminal writes of `runId` ({@link SettlesTerminalWrites}); at once over any other store. */
export async function terminalWritesSettled(store: SuspendedRunStore | undefined, runId: string): Promise<void> {
    await (store as (SuspendedRunStore & Partial<SettlesTerminalWrites>) | undefined)?.terminalWritesSettled?.(runId);
}

function toStored<T extends { flowName: string; flowPackage?: string }>(record: T, coordinates: FlowSlotRunCoordinates): T {
    const stored = coordinates.stored(record.flowName, record.flowPackage);
    if (stored.flowName === record.flowName && stored.flowPackage === record.flowPackage) return record;
    const { flowPackage: _dropped, ...rest } = record;
    return { ...rest, flowName: stored.flowName, ...(stored.flowPackage ? { flowPackage: stored.flowPackage } : {}) } as T;
}

function fromStored<T extends { flowName: string; flowPackage?: string; flowChecksum?: string }>(record: T, coordinates: FlowSlotRunCoordinates): T {
    const key = coordinates.key(record.flowName, record.flowPackage, record.flowChecksum);
    return key === record.flowName ? record : { ...record, flowName: key };
}

/**
 * The engine's slot-keyed view of `inner` — see the module doc. A proxy, so
 * every member is read off the store at the moment of use: a method the store
 * gains, loses or replaces later is the view's too.
 */
export function flowSlotRunStore(inner: SuspendedRunStore, coordinates: FlowSlotRunCoordinates): SuspendedRunStore {
    const newestOfSlot = async <T extends SuspendedRun | RunRecord>(key: string, limit: number, rowsIn: (window: number) => Promise<T[]>): Promise<T[]> => {
        for (let window = limit; ; window *= 2) {
            const rows = await rowsIn(window);
            const mine = rows.map((record) => fromStored(record, coordinates)).filter((record) => record.flowName === key);
            if (mine.length >= limit || rows.length < window || !(window > 0)) return mine.slice(0, limit);
        }
    };
    const read = <T extends SuspendedRun | RunRecord>(record: T | null): T | null =>
        record ? fromStored(record, coordinates) : record;
    const nameOf = (key: string): string => coordinates.stored(key, undefined).flowName;
    const writing = new Map<string, Promise<void>>();
    const noteWrite = (runId: string, write: Promise<void>): Promise<void> => {
        const settled = Promise.allSettled([writing.get(runId), write]).then(() => {
            if (writing.get(runId) === settled) writing.delete(runId);
        });
        writing.set(runId, settled);
        return write;
    };
    const own: SettlesTerminalWrites = { terminalWritesSettled: async (runId) => { await writing.get(runId); } };
    type Viewed = SuspendedRunStore & Partial<ParksSuspensionIfAbsent & TakesConsumedSuspension>;
    const views: Partial<Record<keyof Viewed, (store: Viewed) => unknown>> = {
        save: (store) => (run: SuspendedRun) => store.save(toStored(run, coordinates)),
        // [#43798] The only-if-absent park writes the row `save` writes, so it is handed the stored pair too.
        parkIfAbsent: (store) => (run: SuspendedRun) => store.parkIfAbsent!(toStored(run, coordinates)),
        // The row it takes from is named by the record's end, never by its flow; it is mapped back like any other.
        takeConsumed: (store) => (run: SuspendedRun, from: RunRecord) =>
            store.takeConsumed!(toStored(run, coordinates), toStored(from, coordinates)),
        load: (store) => async (runId: string) => read(await store.load(runId)),
        loadMany: (store) => async (runIds: readonly string[]) =>
            (await store.loadMany!(runIds)).map((run) => fromStored(run, coordinates)),
        list: (store) => async () => (await store.list()).map((run) => fromStored(run, coordinates)),
        listByFlow: (store) => async (keys: readonly string[]) => {
            const wanted = new Set(keys);
            const names = [...new Set(keys.map(nameOf))];
            return (await store.listByFlow!(names))
                .map((run) => fromStored(run, coordinates))
                .filter((run) => wanted.has(run.flowName));
        },
        recordTerminal: (store) => (record: RunRecord) =>
            noteWrite(record.runId, store.recordTerminal!(toStored(record, coordinates))),
        // [N2] The store's window is by name and the slot filter runs after it: widen the window until the
        // slot's `limit` rows are in it or the store has no more, so another slot's newer rows hide none.
        listHistory: (store) => (key: string, limit: number, organizations?: ServedOrganizations) =>
            newestOfSlot(key, limit, (window) => organizations === undefined
                ? store.listHistory!(nameOf(key), window)
                : store.listHistory!(nameOf(key), window, organizations)),
        listPausedWithin: (store) => (key: string, limit: number, organizations: ServedOrganizations) =>
            newestOfSlot(key, limit, (window) => store.listPausedWithin!(nameOf(key), window, organizations)),
        loadTerminal: (store) => async (runId: string) => read(await store.loadTerminal!(runId)),
    };
    const view = new Proxy(inner, {
        get(target, property, receiver) {
            if (property === 'terminalWritesSettled') return own.terminalWritesSettled;
            const value = Reflect.get(target, property, receiver);
            const member = views[property as keyof Viewed];
            if (member === undefined || typeof value !== 'function') {
                return typeof value === 'function' ? value.bind(target) : value;
            }
            return member(target);
        },
    });
    // The marks the store keeps are the view's too; a mark row names its flow as every stored row does.
    const marks = calledRunMarksOf(inner);
    if (marks) bindCalledRunMarks(view, { ...marks, take: (run) => marks.take(toStored(run, coordinates)) });
    return view;
}
