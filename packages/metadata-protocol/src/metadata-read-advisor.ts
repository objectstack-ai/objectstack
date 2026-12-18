// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A host's advisories on a served metadata read, folded into
 * `_diagnostics.warnings` (`IMetadataReadAdvisor`, `@objectstack/spec/contracts`;
 * that contract's docblock is the authority on what each side owes).
 *
 * Three served reads ask the advisor, each through one function here:
 *
 *  - the by-name read (`getMetaItem`, the served face), its draft read
 *    (`state: 'draft'`) included: {@link withServedItemReadAdvisories}, on the
 *    envelope the read answers, judged on the served `item`;
 *  - the layered read (`getMetaItemLayered`): {@link withLayeredReadAdvisories},
 *    judged on `effective`.
 *
 * The execution face, the list read and every write door never reach here, so
 * no save, publish or MCP draft-door verdict reads an advisory: it is never a
 * gate. The advisor is looked up in the services registry on every read, as
 * the draft door reads `automation` for its connector advisories, and is
 * fail-open: a throw, a malformed answer or no answer within
 * {@link READ_ADVISOR_TIMEOUT_MS} serves the read as it was, logged once per
 * advisor and type.
 *
 * `code`: the spec's `MetadataValidationResult.warnings[]` entry is
 * `{ path, message }` today, so the served entry carries those two only; an
 * advisory's `code` is not served until that entry admits one.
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

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The registered advisor, when one is registered and has the contract's shape. */
function readAdvisorOf(registry: Map<string, unknown> | undefined): IMetadataReadAdvisor | undefined {
    let advisor: unknown;
    try {
        advisor = registry?.get(METADATA_READ_ADVISOR_SERVICE);
    } catch {
        return undefined;
    }
    if (!isRec(advisor) || !Array.isArray(advisor.types) || typeof advisor.advise !== 'function') return undefined;
    return advisor as unknown as IMetadataReadAdvisor;
}

/** The types each advisor's failure was already logged for: once per advisor and type. */
const failureLogged = new WeakMap<object, Set<string>>();

function logAdvisorFailureOnce(advisor: IMetadataReadAdvisor, type: string, reason: string): void {
    let logged = failureLogged.get(advisor);
    if (!logged) {
        logged = new Set();
        failureLogged.set(advisor, logged);
    }
    if (logged.has(type)) return;
    logged.add(type);
    console.warn(
        `[Protocol] the metadata read advisor gave no answer for a "${type}" read: ${reason}. `
        + `The read is served without its advisories; further failures for "${type}" are not logged.`,
    );
}

const TIMED_OUT = Symbol('timed-out');

/**
 * Ask the registered advisor about one served item. `[]` when no advisor is
 * registered, it does not list the type, or it fails (see the module header).
 */
export async function askReadAdvisor(
    registry: Map<string, unknown> | undefined,
    input: { type: string; name: string; body: unknown; packageId: string | null; userTextLocales?: readonly (string | undefined)[] },
): Promise<readonly MetadataReadAdvisory[]> {
    const advisor = readAdvisorOf(registry);
    if (!advisor) return [];
    const type = pluralToSingular(input.type);
    if (!advisor.types.includes(type)) return [];
    const stripped = stripReadDecorations(input.body);
    if (!isRec(stripped)) return [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const answer = await Promise.race([
            Promise.resolve().then(() => advisor.advise({
                type,
                name: input.name,
                body: stripped,
                packageId: input.packageId,
                ...(input.userTextLocales !== undefined ? { userTextLocales: input.userTextLocales } : {}),
            })),
            new Promise<typeof TIMED_OUT>((resolve) => {
                timer = setTimeout(() => resolve(TIMED_OUT), READ_ADVISOR_TIMEOUT_MS);
                (timer as { unref?: () => void }).unref?.();
            }),
        ]);
        if (answer === TIMED_OUT) {
            logAdvisorFailureOnce(advisor, type, `no answer within ${READ_ADVISOR_TIMEOUT_MS} ms`);
            return [];
        }
        if (!Array.isArray(answer)) {
            logAdvisorFailureOnce(advisor, type, 'its answer is not a list');
            return [];
        }
        return answer.filter((entry): entry is MetadataReadAdvisory =>
            isRec(entry) && typeof entry.path === 'string' && typeof entry.message === 'string' && entry.message.trim() !== '');
    } catch (error) {
        logAdvisorFailureOnce(advisor, type, (error as { message?: string } | null)?.message ?? String(error));
        return [];
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

/**
 * Fold advisories into a verdict's `warnings`, as `withPublishAdvisories` folds
 * the gate's: `valid` and `errors` untouched (`valid: true` when there was no
 * verdict), an entry whose path and message a warning already carries not
 * repeated, and `diagnostics` itself returned when nothing is added.
 */
export function withReadAdvisories(
    diagnostics: MetadataDiagnostics | undefined,
    advisories: readonly MetadataReadAdvisory[],
): MetadataDiagnostics | undefined {
    if (advisories.length === 0) return diagnostics;
    const findingKey = (entry: { path: string; message: string }) => JSON.stringify([entry.path, entry.message]);
    const prior = diagnostics?.warnings ?? [];
    const seen = new Set(prior.map(findingKey));
    const added: Array<{ path: string; message: string }> = [];
    for (const advisory of advisories) {
        const entry = { path: advisory.path, message: advisory.message };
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
    request: { type: string; name: string },
    effective: unknown,
    packageId: string | null,
    diagnostics: MetadataDiagnostics | undefined,
): Promise<MetadataDiagnostics | undefined> {
    if (!isRec(effective)) return diagnostics;
    const advisories = await askReadAdvisor(registry, { type: request.type, name: request.name, body: effective, packageId });
    return withReadAdvisories(diagnostics, advisories);
}
