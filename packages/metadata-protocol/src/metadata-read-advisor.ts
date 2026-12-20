// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A host's advisories on a served metadata read, folded into
 * `_diagnostics.warnings` (`IMetadataReadAdvisor`, `@objectstack/spec/contracts`;
 * that contract's docblock is the authority on what each side owes).
 *
 * Two served reads ask the advisor, each through one function here:
 *
 *  - the by-name read (`getMetaItem`, the served face), its draft read
 *    (`state: 'draft'`) included: {@link withServedItemReadAdvisories}, on the
 *    envelope the read answers, judged on the served `item`. The fold sits in
 *    `getMetaItem` itself, so every caller of the served face is a reader
 *    that asks: the REST item read, and the in-process readers of the same
 *    face (the MCP `get_metadata_item` tool, a seed publish's object lookups,
 *    the publish-time build probes);
 *  - the layered read (`getMetaItemLayered`): {@link withLayeredReadAdvisories},
 *    judged on `effective`.
 *
 * Both hand the advisor the request's `userTextLocales` when the reader
 * states them (the REST door and the runtime dispatcher do, on the active,
 * draft and layered reads alike; the cached REST read through
 * `getMetaItemCached`, which delegates to `getMetaItem`). The advisories sit
 * outside the compiled-answer cache and inside the item the cached read
 * hashes, so a body composed in another language answers another validator.
 *
 * The execution face and the list read never reach here, and no save,
 * publish or MCP draft-door verdict reads an advisory: it is never a gate. A
 * publish whose own reads ask an advisor answers what it answers without one;
 * only its time can grow, by at most {@link READ_ADVISOR_TIMEOUT_MS} per type
 * before the cool-down below stops the asking.
 *
 * The advisor is looked up in the services registry on every read, as the
 * draft door reads `automation` for its connector advisories, is handed an
 * isolated, frozen copy of the body (it cannot change what the read serves),
 * and is fail-open: a throw (its `types` included), a malformed answer or no
 * answer within {@link READ_ADVISOR_TIMEOUT_MS} serves the read as it was,
 * logged once per advisor and type, and that advisor is not asked about that
 * type again for {@link READ_ADVISOR_COOLDOWN_MS}.
 *
 * `code`: an advisory's rule id is served as the warning's `code`
 * (`MetadataValidationResult.warnings[]`); an advisory without one is served
 * without one. Dedupe stays on path and message: the first entry for a path
 * and message wins as it is, `code` and all, so a later advisory that differs
 * only in its `code` is dropped and its `code` is not merged in.
 */

import {
    METADATA_READ_ADVISOR_SERVICE,
    type IMetadataReadAdvisor,
    type MetadataReadAdvisory,
} from '@objectstack/spec/contracts';
import { stripReadDecorations } from '@objectstack/spec/kernel';
import { pluralToSingular } from '@objectstack/spec/shared';
import type { MetadataDiagnostics } from './metadata-diagnostics.js';

/** How long a read waits for the advisor before it serves without it. */
export const READ_ADVISOR_TIMEOUT_MS = 1500;

/** How long an advisor that failed for a type is not asked about that type again. */
export const READ_ADVISOR_COOLDOWN_MS = 30_000;

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The registered advisor, when one is registered and has the contract's
 * shape. `types` is read by the caller, inside the read's fail-open `try`.
 */
function readAdvisorOf(registry: Map<string, unknown> | undefined): IMetadataReadAdvisor | undefined {
    const advisor = registry?.get(METADATA_READ_ADVISOR_SERVICE);
    if (!isRec(advisor) || typeof advisor.advise !== 'function') return undefined;
    return advisor as unknown as IMetadataReadAdvisor;
}

/** The types each advisor's failure was already logged for: once per advisor and type. */
const failureLogged = new WeakMap<object, Set<string>>();
/** Until when each advisor is not asked about a type it failed for. */
const coolingUntil = new WeakMap<object, Map<string, number>>();

function isCooling(advisor: object, type: string): boolean {
    const until = coolingUntil.get(advisor)?.get(type);
    return until !== undefined && Date.now() < until;
}

function recordAdvisorFailure(advisor: object, type: string, reason: string): void {
    let cooling = coolingUntil.get(advisor);
    if (!cooling) {
        cooling = new Map();
        coolingUntil.set(advisor, cooling);
    }
    cooling.set(type, Date.now() + READ_ADVISOR_COOLDOWN_MS);
    let logged = failureLogged.get(advisor);
    if (!logged) {
        logged = new Set();
        failureLogged.set(advisor, logged);
    }
    if (logged.has(type)) return;
    logged.add(type);
    console.warn(
        `[Protocol] the metadata read advisor gave no answer for a "${type}" read: ${reason}. `
        + `The read is served without its advisories; it is not asked about "${type}" again for `
        + `${READ_ADVISOR_COOLDOWN_MS} ms, and further failures for "${type}" are not logged.`,
    );
}

/**
 * A deep copy of the body's plain objects and arrays, each frozen, so nothing
 * the advisor does reaches the body the read serves. Other values (a
 * function on a code-registered item, a `Date`) are kept by reference.
 */
function isolatedCopy(value: unknown): unknown {
    if (Array.isArray(value)) return Object.freeze(value.map(isolatedCopy));
    if (isRec(value)) {
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) return value;
        const copy: Rec = {};
        for (const [key, member] of Object.entries(value)) copy[key] = isolatedCopy(member);
        return Object.freeze(copy);
    }
    return value;
}

const TIMED_OUT = Symbol('timed-out');

/**
 * Ask the registered advisor about one served item. `[]` when no advisor is
 * registered, it does not list the type, it is cooling down after a failure
 * for the type, or it fails (see the module header).
 */
export async function askReadAdvisor(
    registry: Map<string, unknown> | undefined,
    input: { type: string; name: string; body: unknown; packageId: string | null; userTextLocales?: readonly string[] },
): Promise<readonly MetadataReadAdvisory[]> {
    const type = pluralToSingular(input.type);
    let advisor: IMetadataReadAdvisor | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        advisor = readAdvisorOf(registry);
        if (!advisor || isCooling(advisor, type)) return [];
        // Read here, inside the `try`: a throwing `types` getter fails the
        // ask (logged and cooled like any other failure), never the read.
        const types: unknown = advisor.types;
        if (!Array.isArray(types) || !types.includes(type)) return [];
        const stripped = stripReadDecorations(input.body);
        if (!isRec(stripped)) return [];
        const body = isolatedCopy(stripped) as Record<string, unknown>;
        const asked = advisor;
        const answer = await Promise.race([
            Promise.resolve().then(() => asked.advise({
                type,
                name: input.name,
                body,
                packageId: input.packageId,
                ...(input.userTextLocales !== undefined ? { userTextLocales: input.userTextLocales } : {}),
            })),
            new Promise<typeof TIMED_OUT>((resolve) => {
                timer = setTimeout(() => resolve(TIMED_OUT), READ_ADVISOR_TIMEOUT_MS);
                (timer as { unref?: () => void }).unref?.();
            }),
        ]);
        if (answer === TIMED_OUT) {
            recordAdvisorFailure(advisor, type, `no answer within ${READ_ADVISOR_TIMEOUT_MS} ms`);
            return [];
        }
        if (!Array.isArray(answer)) {
            recordAdvisorFailure(advisor, type, 'its answer is not a list');
            return [];
        }
        return answer.flatMap((entry): MetadataReadAdvisory[] => {
            if (!isRec(entry) || typeof entry.path !== 'string' || typeof entry.message !== 'string'
                || entry.message.trim() === '') return [];
            // A `code` that is not a non-empty string is left off; the
            // advisory itself is still served.
            const code = typeof entry.code === 'string' && entry.code.trim() !== '' ? entry.code : undefined;
            return [{ path: entry.path, message: entry.message, ...(code !== undefined ? { code } : {}) }];
        });
    } catch (error) {
        const reason = (error as { message?: string } | null)?.message ?? String(error);
        if (advisor) recordAdvisorFailure(advisor, type, reason);
        // A registry that throws on lookup names no advisor: it is not this
        // seam's to log, and the read is served as it was.
        return [];
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

/**
 * Fold advisories into a verdict's `warnings`, as `withPublishAdvisories` folds
 * the gate's: `valid` and `errors` untouched (`valid: true` when there was no
 * verdict), an advisory's `code` served on its entry, an entry whose path and
 * message a warning already carries not repeated whatever its `code` (the
 * first one wins as it is), and `diagnostics` itself returned when nothing is
 * added.
 */
export function withReadAdvisories(
    diagnostics: MetadataDiagnostics | undefined,
    advisories: readonly MetadataReadAdvisory[],
): MetadataDiagnostics | undefined {
    if (advisories.length === 0) return diagnostics;
    const findingKey = (entry: { path: string; message: string }) => JSON.stringify([entry.path, entry.message]);
    const prior = diagnostics?.warnings ?? [];
    const seen = new Set(prior.map(findingKey));
    const added: Array<{ path: string; message: string; code?: string }> = [];
    for (const advisory of advisories) {
        const entry = {
            path: advisory.path,
            message: advisory.message,
            ...(advisory.code !== undefined ? { code: advisory.code } : {}),
        };
        const key = findingKey(entry);
        if (seen.has(key)) continue;
        seen.add(key);
        added.push(entry);
    }
    if (added.length === 0) return diagnostics;
    return { ...diagnostics, valid: diagnostics?.valid ?? true, warnings: [...prior, ...added] };
}

/**
 * The by-name read's envelope (`{ type, name, item, … }`) with the advisor's
 * answer on `item._diagnostics`. Judged on the served item, read decorations
 * removed; its package is the item's `_packageId`, else the envelope's. An
 * envelope with no item, or nothing to add, is returned as it was.
 */
export async function withServedItemReadAdvisories<T>(
    registry: Map<string, unknown> | undefined,
    request: { type: string; name: string; userTextLocales?: readonly string[] },
    envelope: T,
): Promise<T> {
    if (!isRec(envelope) || !isRec(envelope.item)) return envelope;
    const item = envelope.item;
    const packageId = typeof item._packageId === 'string'
        ? item._packageId
        : typeof envelope.packageId === 'string' ? envelope.packageId : null;
    const advisories = await askReadAdvisor(registry, {
        type: request.type,
        name: request.name,
        body: item,
        packageId,
        ...(request.userTextLocales !== undefined ? { userTextLocales: request.userTextLocales } : {}),
    });
    const before = item._diagnostics as MetadataDiagnostics | undefined;
    const after = withReadAdvisories(before, advisories);
    if (after === before) return envelope;
    return { ...envelope, item: { ...item, _diagnostics: after } } as T;
}

/**
 * The layered read's `_diagnostics` with the advisor's answer on `effective`
 * (the served, redacted body). No `effective`, or nothing to add: the verdict
 * as it was.
 */
export async function withLayeredReadAdvisories(
    registry: Map<string, unknown> | undefined,
    request: { type: string; name: string; userTextLocales?: readonly string[] },
    effective: unknown,
    packageId: string | null,
    diagnostics: MetadataDiagnostics | undefined,
): Promise<MetadataDiagnostics | undefined> {
    if (!isRec(effective)) return diagnostics;
    const advisories = await askReadAdvisor(registry, {
        type: request.type,
        name: request.name,
        body: effective,
        packageId,
        ...(request.userTextLocales !== undefined ? { userTextLocales: request.userTextLocales } : {}),
    });
    return withReadAdvisories(diagnostics, advisories);
}
