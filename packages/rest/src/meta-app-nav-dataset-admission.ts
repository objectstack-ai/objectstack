// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42700, ruling 7999306345] The dataset arm of the app navigation filter: a
 * `dashboard` entry, or a `report` entry that names its report, is left out of
 * the app a caller is served when the server refuses THIS caller every dataset
 * behind it. Before it, a member who may read none of a dashboard's data was
 * served the entry and opened a page that said "You don't have access".
 *
 * ## The rule
 *
 * The parts of a dashboard are its widgets, the parts of a `joined` report are
 * its blocks, and any other report is one part. The entry goes only when there
 * is a part, every part names a dataset, and every one of those datasets is
 * refused for this caller. So the entry STAYS when one part is readable, when
 * one part needs no data, and when anything at all could not be decided: the
 * dashboard, report or dataset is missing or does not parse, several packages
 * hold the name and the reader's package picks none, the analytics service is
 * off, or a read or a gate threw. Unlike the docs arm beside it, this arm fails
 * OPEN: the entry's label is no secret (the dashboard document is served to
 * the same caller), and the query door still refuses the data.
 *
 * A widget whose `requiresService` names a service that is not registered is
 * no part: the served dashboard does not carry it (ADR-0057 D10).
 *
 * The report INDEX entry (`report` with no `reportName`) opens no one report
 * and is never judged. A direct link is not judged here either: it opens the
 * page, which says there is no access.
 *
 * What an entry opens is read as PUBLISHED, under `?preview=draft` as well: a
 * draft that moves a dashboard to another dataset changes the menu once it is
 * published.
 *
 * ## The verdict is the query door's own
 *
 * `AnalyticsService#isDatasetReadRefused` (`@objectstack/service-analytics`)
 * asks the gates every query of a dataset passes, and answers `true` only for a
 * read this caller is denied: a dataset nobody can query is an author's defect
 * and is no reason to change a member's menu. The service is read structurally,
 * as `./analytics-dataset-admission-order.ts` reads its admission.
 *
 * Each name is resolved as its reader resolves it: the dashboard or report as
 * the console picks it (the app's own package's, else the bare name's), and a
 * dataset from the package that dashboard or report belongs to, as
 * `?callerPackage=` on the query door does (ADR-0150 D3).
 *
 * ## Cost
 *
 * Nothing when no app in the answer carries such an entry. Otherwise the
 * dashboards, reports and datasets are read once per state of the metadata, all
 * of them at once ({@link partsOf}), on the protocol's execution face (no schema
 * diagnostic is computed, and no byte of what is read here is served). Each
 * dataset is judged at most once per request, a dashboard with a part already
 * known to be open asks nothing more, and a caller's verdicts are used again
 * until anything is written ({@link verdictsOf}).
 */

import { stripReadDecorations } from '@objectstack/spec/kernel';
import { callerMemoKey, sameReadings } from './meta-validator-memo.js';

/**
 * The dataset arm as `filterAppForUser` asks it: `true` keeps the entry. Built
 * over the very entries the filter walks, and answers for those objects.
 */
export type NavDatasetAdmissionGate = (entry: any) => boolean;

/** What the arm reads, supplied by the transport. */
export interface NavDatasetReads {
    /** This request's metadata protocol, read structurally ({@link NavDatasetProtocol}). */
    readonly protocol: unknown;
    /** The environment the reads are scoped to, where the transport scopes them. */
    readonly environmentId?: string;
    /** The analytics service of this request's environment, or `undefined` when it has none. */
    resolveAnalyticsService(): Promise<unknown>;
    /** The `security` service and the data engine whose write epoch its answers stand on ({@link verdictsOf}). */
    resolveSecurityService(): Promise<unknown>;
    resolveDataEngine(): Promise<unknown>;
}

type MetaItemRead = (request: { type: string; name: string; packageId?: string; environmentId?: string }) => Promise<unknown>;

/** The protocol faces the arm reads, each feature-detected. */
interface NavDatasetProtocol {
    getMetaItemForExecution?: MetaItemRead;
    getMetaItem?: MetaItemRead;
    resolveCallerPackageAddress?(request: { type: string; name: string; callerPackageId: string }):
        | { readonly kind: 'package'; readonly packageId: string }
        | { readonly kind: 'environment' };
    readServedAnswerStamp?(): MetadataStamp | undefined;
}

/** The verdict face of the analytics service. */
interface DatasetReadVerdict {
    isDatasetReadRefused(dataset: unknown, context?: unknown): Promise<boolean>;
}

/** `_packageId` values that name no package: the environment's own items. */
const PACKAGELESS_STAMPS: ReadonlySet<unknown> = new Set(['sys_metadata', '__runtime__']);

function packageOf(item: any): string | undefined {
    const stamp = item?._packageId;
    return typeof stamp === 'string' && stamp !== '' && !PACKAGELESS_STAMPS.has(stamp) ? stamp : undefined;
}

const nameOf = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** What judged entries open, for an app of one package, and the entries that open it. */
interface NavTarget {
    readonly type: 'dashboard' | 'report';
    readonly name: string;
    /** The app's package: a name can mean another item for an app of another package. */
    readonly from: string | undefined;
    readonly entries: unknown[];
}

/** Every target the apps' navigation opens, in every tree the filter walks, by a key of its own. */
function targetsOf(apps: readonly any[]): Map<string, NavTarget> {
    const found = new Map<string, NavTarget>();
    for (const app of apps) {
        const from = packageOf(app);
        const walk = (entries: unknown): void => {
            if (!Array.isArray(entries)) return;
            for (const entry of entries) {
                const type = entry?.type;
                const name = type === 'dashboard' ? nameOf(entry.dashboardName) : type === 'report' ? nameOf(entry.reportName) : undefined;
                if (name !== undefined) {
                    const key = `${type}|${name}|${from ?? ''}`;
                    const target = found.get(key);
                    if (target) target.entries.push(entry);
                    else found.set(key, { type, name, from, entries: [entry] });
                }
                walk(entry?.children);
            }
        };
        walk(app?.navigation);
        if (Array.isArray(app?.areas)) for (const area of app.areas) walk(area?.navigation);
    }
    return found;
}

/** One part of a dashboard or report. */
interface Part {
    /** The dataset it reads, parsed; `undefined` when it names none or the name could not be resolved. */
    readonly dataset: unknown;
    /** The kernel service a widget is served with, when it names one. */
    readonly requiresService: string | undefined;
}

/** The parts of what an entry opens; `undefined` when they could not be read. */
type Parts = readonly Part[] | undefined;

/** Resolve what one entry opens, and the dataset behind each of its parts. No caller is asked about here. */
async function readParts(
    protocol: NavDatasetProtocol,
    environmentId: string | undefined,
    { type, name, from: own }: NavTarget,
    datasets: Map<string, Promise<unknown>>,
): Promise<Parts> {
    const read = protocol.getMetaItemForExecution ?? protocol.getMetaItem;
    const itemOf = async (itemType: string, itemName: string, packageId?: string): Promise<any> => {
        const answer = await read!.call(protocol, {
            type: itemType, name: itemName,
            ...(packageId !== undefined ? { packageId } : {}),
            ...(environmentId ? { environmentId } : {}),
        });
        return (answer as { item?: unknown } | null | undefined)?.item;
    };

    // The dashboard or report the console opens: the app's own package's, else
    // the bare name's. A name the app's package does not hold is refused there.
    const document = (own === undefined ? undefined : await itemOf(type, name, own).catch(() => undefined))
        ?? await itemOf(type, name);

    /** The dataset `named` as a reader in package `from` names it, parsed as the query door parses it. */
    const datasetOf = (named: string, from: string | undefined): Promise<unknown> => {
        const key = JSON.stringify([environmentId ?? null, named, from ?? null]);
        let dataset = datasets.get(key);
        if (!dataset) {
            dataset = (async () => {
                let packageId: string | undefined;
                if (from !== undefined) {
                    if (typeof protocol.resolveCallerPackageAddress !== 'function') return undefined;
                    const address = protocol.resolveCallerPackageAddress({ type: 'dataset', name: named, callerPackageId: from });
                    packageId = address.kind === 'package' ? address.packageId : undefined;
                }
                const { DatasetSchema } = await import('@objectstack/spec/ui');
                return DatasetSchema.safeParse(stripReadDecorations(await itemOf('dataset', named, packageId))).data;
            })().catch(() => undefined);
            datasets.set(key, dataset);
        }
        return dataset;
    };

    const parts = type === 'dashboard' ? document?.widgets : document?.type === 'joined' ? document.blocks : [document];
    if (!Array.isArray(parts)) return undefined;
    return Promise.all(parts.map(async (part: any): Promise<Part> => {
        const named = nameOf(part?.dataset);
        return {
            dataset: named === undefined ? undefined : await datasetOf(named, packageOf(document)),
            requiresService: nameOf(part?.requiresService),
        };
    }));
}

/** What a protocol says its metadata stands at (`readServedAnswerStamp`, `@objectstack/metadata-protocol`). */
interface MetadataStamp {
    readonly readings: readonly unknown[];
    readonly boundMs: number;
}

/** The parts already read from one protocol at one state of its metadata. */
interface PartsMemo {
    readonly readings: readonly unknown[];
    readonly since: number;
    readonly parts: Map<string, Parts>;
    readonly datasets: Map<string, Promise<unknown>>;
    /** Each caller's verdicts, by the parsed dataset ({@link verdictsOf}). */
    readonly verdicts: Map<string, { readonly readings: readonly unknown[]; readonly judged: Map<unknown, boolean> }>;
}

const PARTS_MEMOS = new WeakMap<object, PartsMemo>();

function stampOf(protocol: NavDatasetProtocol): MetadataStamp | undefined {
    try {
        return protocol.readServedAnswerStamp?.();
    } catch {
        return undefined;
    }
}

/**
 * The parts behind every target, read again only when the metadata moved: a
 * protocol that counts its changes is asked its readings, and what was read at
 * the same readings, inside the protocol's own time bound, is used again.
 */
async function partsOf(
    protocol: NavDatasetProtocol,
    environmentId: string | undefined,
    targets: ReadonlyMap<string, NavTarget>,
): Promise<{ readonly parts: ReadonlyMap<string, Parts>; readonly memo: PartsMemo }> {
    const stamp = stampOf(protocol);
    const held = PARTS_MEMOS.get(protocol);
    const memo: PartsMemo = held && stamp && sameReadings(held.readings, stamp.readings) && Date.now() - held.since < stamp.boundMs
        ? held
        : { readings: stamp?.readings ?? [], since: Date.now(), parts: new Map(), datasets: new Map(), verdicts: new Map() };
    const environment = environmentId ?? '';
    const memoKeyOf = (key: string): string => `${environment}|${key}`;
    const unread = [...targets].filter(([key]) => !memo.parts.has(memoKeyOf(key)));
    // All at once: one after another, a database a network hop away costs every
    // dashboard in the menu its own round trips, on the first request after each bound.
    await Promise.all(unread.map(async ([key, target]) => {
        memo.parts.set(memoKeyOf(key), await readParts(protocol, environmentId, target, memo.datasets).catch(() => undefined));
    }));
    const found = new Map<string, Parts>();
    for (const key of targets.keys()) found.set(key, memo.parts.get(memoKeyOf(key)));
    if (unread.length > 0) {
        // Kept only when nothing moved while it was read.
        const after = stampOf(protocol);
        if (stamp && after && sameReadings(after.readings, stamp.readings)) PARTS_MEMOS.set(protocol, memo);
        else PARTS_MEMOS.delete(protocol);
    }
    return { parts: found, memo };
}

/** How many callers' verdicts one memo holds; the oldest goes first. */
const MAX_CALLERS = 1_000;

/**
 * The verdicts already reached for this caller, on the terms the doors' own
 * `304` stands on (`./meta-validator-memo-state.ts`): the same resolved caller,
 * the same `security`, analytics and engine, and no engine write since, the
 * epoch the permission answers themselves are kept under. So a grant, a revoke
 * or an approval step is a new question on the next request. The memo they hang
 * on adds the metadata readings and the time bound. Whatever has no such
 * reading is asked afresh on every request.
 */
async function verdictsOf(
    memo: PartsMemo,
    reads: NavDatasetReads,
    analytics: unknown,
    caller: unknown,
): Promise<Map<unknown, boolean>> {
    const key = callerMemoKey(caller);
    if (key === undefined) return new Map();
    let readings: readonly unknown[];
    try {
        const security = await reads.resolveSecurityService();
        const engine = await reads.resolveDataEngine();
        const epoch = (engine as { writeEpoch?: { current?: unknown } } | null | undefined)?.writeEpoch?.current;
        if (!security || typeof epoch !== 'number') return new Map();
        readings = [analytics, security, engine, epoch];
    } catch {
        return new Map();
    }
    const held = memo.verdicts.get(key);
    if (held && sameReadings(held.readings, readings)) return held.judged;
    const judged = new Map<unknown, boolean>();
    memo.verdicts.delete(key);
    memo.verdicts.set(key, { readings, judged });
    if (memo.verdicts.size > MAX_CALLERS) memo.verdicts.delete(memo.verdicts.keys().next().value!);
    return judged;
}

/**
 * Build the dataset arm for one request, over every app the answer carries.
 * `undefined` when there is nothing to judge, or nothing to judge it with: the
 * filter then keeps every such entry. `caller` is the resolved context of a
 * signed-in user; ⛔ never asked for an anonymous or a system caller, whose
 * navigation the filter does not touch.
 */
export async function resolveNavDatasetAdmission(
    reads: NavDatasetReads | undefined,
    caller: unknown,
    apps: readonly any[],
    probeService: ((name: string) => Promise<boolean>) | null,
): Promise<NavDatasetAdmissionGate | undefined> {
    const targets = targetsOf(apps);
    const protocol = reads?.protocol as NavDatasetProtocol | null | undefined;
    if (!reads || !protocol || targets.size === 0) return undefined;
    if (typeof (protocol.getMetaItemForExecution ?? protocol.getMetaItem) !== 'function') return undefined;
    let service: Partial<DatasetReadVerdict> | null | undefined;
    try {
        service = await reads.resolveAnalyticsService() as typeof service;
    } catch {
        return undefined;
    }
    if (typeof service?.isDatasetReadRefused !== 'function') return undefined;
    const verdicts = service as DatasetReadVerdict;

    const { parts: partsByTarget, memo } = await partsOf(protocol, reads.environmentId, targets);
    // One verdict per dataset: every part that reads it holds the same object.
    const judged = await verdictsOf(memo, reads, service, caller);
    const isRefused = async (dataset: unknown): Promise<boolean> => {
        let answer = judged.get(dataset);
        if (answer === undefined) {
            try {
                answer = await verdicts.isDatasetReadRefused(dataset, caller) === true;
            } catch {
                answer = false;
            }
            judged.set(dataset, answer);
        }
        return answer;
    };
    const services = new Map<string, boolean>();
    const isServed = async (needs: string): Promise<boolean> => {
        if (!services.has(needs)) services.set(needs, await probeService!(needs));
        return services.get(needs)!;
    };
    /** Every part names a dataset and every one of them is refused for this caller. */
    const isWhollyRefused = async (parts: Parts): Promise<boolean> => {
        const datasets = new Set<unknown>();
        for (const { dataset, requiresService: needs } of parts ?? []) {
            if (needs !== undefined && probeService && !(await isServed(needs))) continue;
            // Undecided, or already known to be open: nothing more to ask.
            if (dataset === undefined || judged.get(dataset) === false) return false;
            datasets.add(dataset);
        }
        for (const dataset of datasets) if (!(await isRefused(dataset))) return false;
        return datasets.size > 0;
    };
    const withheld = new Set<unknown>();
    for (const [key, parts] of partsByTarget) {
        if (await isWhollyRefused(parts)) for (const entry of targets.get(key)!.entries) withheld.add(entry);
    }
    return withheld.size === 0 ? undefined : (entry) => !withheld.has(entry);
}
