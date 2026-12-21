// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42127, ADR-0156 D3 as amended] What every `/meta` door's validator memo
 * reads, beside the door's own facts: the key (the whole resolved caller,
 * the environment, the locale) and the readings (the protocol's change
 * counters, the engine, the `security` service and the write epoch its
 * permission memo keys on, the i18n service and its `revision`). The store
 * itself is `./meta-validator-memo.ts`; each door keeps its own closed port
 * table and calls {@link readMetaMemoState} with the request facts only it
 * knows (route, query, its own extra readings).
 *
 * ⛔ Nothing here caches a caller: the caller is resolved through the door's
 * own port on every request (memoised per request), a hit included.
 */

import { ifNoneMatchHits, REVALIDATE_PRIVATE_CACHE_CONTROL } from '@objectstack/types';
import type { MetaItemReadGateSources, MetaReadGateCaller } from './meta-item-read-gate.js';
import { callerMemoKey, sameReadings, type MetaValidatorMemo, type MetaValidatorMemoEntry } from './meta-validator-memo.js';
import type { RestServer } from './rest-server.js';

/**
 * The `RestServer` members a door's memo reads that no build port hands
 * over: the request's environment, its translation service and its data
 * engine, the ones the build's ports resolve.
 */
export interface MetaMemoHost {
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveI18nService: RestServer['resolveI18nService'];
    objectQLProvider: RestServer['objectQLProvider'];
}

/** The build ports {@link readMetaMemoState} reads: the caller, `security`, the locale. */
export type MetaMemoSources =
    Pick<MetaItemReadGateSources, 'resolveCaller' | 'resolveSecurityService' | 'resolveAudienceSystemPermissions' | 'serviceProbe'>
    & { requestLocale(i18n?: unknown): string | undefined };

/** How a door's validator memo holds one input of its build. */
export type MetaMemoPortKind =
    /** Part of the memo key: a different value is a different entry. */
    | 'key'
    /** Covered by a change reading: a moved reading is a build. */
    | 'stamp'
    /** No counter; its answer is recorded during the build and read again on a hit. */
    | 'witness'
    /** No counter and not cheap to read again: when the build reaches it, nothing is remembered. */
    | 'declines'
    /** Read by no served answer: refusal text, log de-duplication, or the constructor of the ports above. */
    | 'not-read';

/** One row of a door's closed port table. */
export interface MetaMemoPort {
    readonly kinds: readonly MetaMemoPortKind[];
    /** Which reading covers it, or why it needs none. */
    readonly by: string;
}

/** The protocol face {@link readMetaMemoState} feature-detects (`@objectstack/metadata-protocol`). */
interface ServedAnswerStampReader {
    readServedAnswerStamp?(): {
        readonly readings: readonly unknown[];
        readonly boundMs: number;
        readonly confirmedUntil?: number;
        readonly maxAgeMs?: number;
        readonly confirm?: () => Promise<void>;
    } | undefined;
}

/** The key and readings one request's memo entry is held under. */
export interface MetaMemoState {
    readonly key: string;
    readonly readings: readonly unknown[];
    readonly boundMs: number;
    /** [ADR-0156 D5] Until when the compiled-answer cache's last confirmation stands at these readings, if one does. */
    readonly confirmedUntil: number | undefined;
    /** The age cap no entry outlives, confirmed or not. */
    readonly maxAgeMs: number | undefined;
    readonly caller: MetaReadGateCaller;
    readonly security: unknown;
    readonly engine: unknown;
}

/**
 * [#42127] The memo key and readings for one request, or `undefined` when
 * the memo declines: no protocol readings (a source with no counter, or a
 * bound of `0`), no resolved user, a security service whose permission
 * answers have no epoch to read, a translation service with no `revision`,
 * an audience source with no counter, or a door reading of `undefined`
 * (`request.readings`: the door's own extra sources, each `undefined` when it
 * cannot be read).
 *
 * `request.door` is the door's own key facts (its route name and
 * parameters, its normalised query); the environment, the `Accept-Language`
 * header, the resolved locale and the caller are added here.
 */
export async function readMetaMemoState(
    host: MetaMemoHost,
    sources: MetaMemoSources,
    p: unknown,
    request: {
        environmentId: string | undefined;
        req: any;
        door: readonly unknown[];
        readings?: () => Promise<readonly unknown[] | undefined>;
    },
): Promise<MetaMemoState | undefined> {
    try {
        const reader = p as ServedAnswerStampReader | null;
        let stamp = reader?.readServedAnswerStamp?.();
        // [ADR-0156 D5] Past the cache's bound, its confirmation runs first
        // (one store reading per bound, shared with every reader crossing it),
        // and the readings are taken after it: an entry is renewed only by
        // what that confirmation looked at.
        if (stamp?.confirm !== undefined) {
            await stamp.confirm();
            stamp = reader?.readServedAnswerStamp?.();
        }
        if (stamp === undefined || !(stamp.boundMs > 0)) return undefined;
        if (typeof sources.resolveAudienceSystemPermissions === 'function') return undefined;
        const caller = await sources.resolveCaller();
        const callerKey = callerMemoKey(caller);
        if (caller === undefined || callerKey === undefined) return undefined;
        const { environmentId, req } = request;
        const envId = await host.resolveRequestEnvironmentId(environmentId, req);
        const engine = await host.objectQLProvider?.(envId);
        const security = await sources.resolveSecurityService();
        let writeEpoch: unknown;
        if (security !== undefined && security !== null) {
            writeEpoch = (engine as { writeEpoch?: { current?: unknown } } | null | undefined)?.writeEpoch?.current;
            if (typeof writeEpoch !== 'number') return undefined;
        }
        const i18n = await host.resolveI18nService(environmentId, req);
        let i18nRevision: unknown;
        if (i18n !== undefined && i18n !== null) {
            i18nRevision = (i18n as { revision?: unknown }).revision;
            if (typeof i18nRevision !== 'number') return undefined;
        }
        const doorReadings = request.readings ? await request.readings() : [];
        if (doorReadings === undefined) return undefined;
        const acceptLanguage = req?.headers?.['accept-language'];
        const key = JSON.stringify([
            ...request.door, environmentId ?? null, envId ?? null,
            typeof acceptLanguage === 'string' ? acceptLanguage : null,
            sources.requestLocale(i18n) ?? null,
            callerKey,
        ]);
        return {
            key,
            readings: [p, ...stamp.readings, engine, security, writeEpoch, i18n, i18nRevision, ...doorReadings],
            boundMs: stamp.boundMs,
            confirmedUntil: stamp.confirmedUntil,
            maxAgeMs: stamp.maxAgeMs,
            caller,
            security,
            engine,
        };
    } catch {
        // Any reading that cannot be taken is a decline: the build answers,
        // and answers whatever fault there is, as it always has.
        return undefined;
    }
}

/**
 * The query a door's key carries: every parameter, by sorted name, each value
 * as sent (repeated values in order). The door has already refused what its
 * closed set refuses, so this only tells two admitted queries apart.
 */
export function memoQueryKey(query: unknown): readonly unknown[] {
    if (!query || typeof query !== 'object') return [];
    return Object.keys(query as Record<string, unknown>).sort().map((name) => {
        const value = (query as Record<string, unknown>)[name];
        return [name, Array.isArray(value) ? value.map(String) : String(value)];
    });
}

/** A service probe that records every answer it gives (name → answer). */
export function recordingProbe(
    probe: ((name: string) => Promise<boolean>) | null,
    witnesses: Map<string, unknown>,
): ((name: string) => Promise<boolean>) | null {
    if (probe === null) return null;
    return async (name) => {
        const answer = await probe(name);
        const key = `probe:${name}`;
        // Two different answers within one build: nothing can be remembered.
        if (witnesses.has(key) && witnesses.get(key) !== answer) witnesses.set(key, Symbol('unsettled'));
        else witnesses.set(key, answer);
        return answer;
    };
}

/** Whether a build's witnesses all settled (no probe answered two ways). */
export function witnessesSettled(witnesses: ReadonlyMap<string, unknown>): boolean {
    for (const value of witnesses.values()) if (typeof value === 'symbol') return false;
    return true;
}

/** Whether every witness of an entry answers now as it did during its build. */
export async function witnessesHold(
    witnesses: ReadonlyMap<string, unknown>,
    sources: Pick<MetaItemReadGateSources, 'serviceProbe'>,
    caller: MetaReadGateCaller,
): Promise<boolean> {
    if (witnesses.size === 0) return true;
    const probe = sources.serviceProbe(caller);
    for (const [key, answer] of witnesses) {
        if (!key.startsWith('probe:') || probe === null) return false;
        if (await probe(key.slice('probe:'.length)) !== answer) return false;
    }
    return true;
}

/**
 * [decision 6840464379] Whether the masker consulted an object's
 * `schemaReadDelegate` for this caller: the object declares one and the
 * caller's own read check refuses it. That answer has no counter, so such a
 * build is not remembered.
 */
export async function consultedSchemaReadDelegate(
    engine: unknown,
    security: unknown,
    caller: MetaReadGateCaller,
    objects: Iterable<string>,
): Promise<boolean> {
    const registry = engine as { getSchema?: (name: string) => unknown } | null | undefined;
    const canRead = (security as { canReadObject?: (name: string, context: unknown) => unknown } | null | undefined)?.canReadObject;
    for (const name of objects) {
        const declared = typeof registry?.getSchema === 'function'
            ? (registry.getSchema(name) as { schemaReadDelegate?: unknown } | null | undefined)?.schemaReadDelegate
            : undefined;
        if (typeof declared !== 'string' || declared === '') continue;
        if (typeof canRead !== 'function') continue;
        try {
            if (await canRead.call(security, name, caller) !== true) return true;
        } catch {
            return true;
        }
    }
    return false;
}

/**
 * The remembered entry that answers this request, or `undefined`: the key's
 * entry inside its bound, every reading unmoved, `If-None-Match` naming its
 * validator, and every witness answering as it did.
 */
export async function memoHit(
    memo: MetaValidatorMemo,
    state: MetaMemoState,
    req: any,
    sources: Pick<MetaItemReadGateSources, 'serviceProbe'>,
): Promise<MetaValidatorMemoEntry | undefined> {
    const entry = memo.get(state.key, { boundMs: state.boundMs, confirmedUntil: state.confirmedUntil, maxAgeMs: state.maxAgeMs }, Date.now());
    if (entry === undefined
        || !sameReadings(entry.readings, state.readings)
        || !ifNoneMatchHits(req.headers?.['if-none-match'], entry.etag)
        || !await witnessesHold(entry.witnesses, sources, state.caller)) {
        return undefined;
    }
    return entry;
}

/** The bodiless `304` a hit answers: the same headers a build's own `304` carries. */
export function sendMemoHit(res: { header(name: string, value: string): unknown; status(code: number): { send(): unknown } }, etag: string): void {
    res.header('Vary', 'Accept-Language');
    res.header('Cache-Control', REVALIDATE_PRIVATE_CACHE_CONTROL);
    res.header('ETag', etag);
    res.status(304).send();
}

/**
 * Remember what a build issued, or forget the key: remembered only when the
 * same key and every reading hold after the build as before it, a validator
 * was issued, every witness settled, and no answer without a counter was
 * reached (`declined`).
 */
export function rememberBuild(
    memo: MetaValidatorMemo,
    before: MetaMemoState,
    after: MetaMemoState | undefined,
    build: { etag: string | undefined; witnesses: ReadonlyMap<string, unknown>; builtAt: number; declined: boolean },
): void {
    const remember = build.etag !== undefined
        && !build.declined
        && after !== undefined
        && after.key === before.key
        && sameReadings(after.readings, before.readings)
        && witnessesSettled(build.witnesses);
    if (remember) memo.set(before.key, { etag: build.etag!, readings: before.readings, witnesses: build.witnesses, builtAt: build.builtAt });
    else memo.delete(before.key);
}
