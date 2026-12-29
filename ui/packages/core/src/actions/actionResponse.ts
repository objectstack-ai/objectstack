/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ONE place a `POST /api/v1/actions/...` response is interpreted.
 *
 * This existed twice — `useConsoleActionRuntime.serverActionHandler` and
 * `RecordDetailView`'s copy of the same handler — and the two drifted, which is
 * the whole reason objectstack#3913 was filed against the console: one copy
 * learned to inspect the inner envelope and the other did not, so a failed
 * action fired a green "completed" toast on every list/page surface. Two copies
 * of a subtle envelope rule is a bug generator; this is the rule, once.
 *
 * Moved from `@object-ui/app-shell` (`utils/actionResponse`) into core by
 * objectui#2904: `createServerActionHandler` — the dispatch every consumer
 * registers as its `script` handler — lives here and must apply the rule, so
 * the rule lives beside it.
 *
 * ## The legacy envelope was DOUBLE, and that was the trap (pre-objectstack#3962)
 *
 * ```
 * {                          ← transport envelope
 *   success: true,
 *   data: {                  ← action envelope
 *     success: true,
 *     data: { … }            ← what the handler actually returned
 *   }
 * }
 * ```
 *
 * Unlike `/api/v1/<anything-else>`, which wraps ONCE, `/actions` wraps twice —
 * the route's own `{success, data}` sits inside the dispatcher's. Reading one
 * level (the natural instinct, and what the other handlers correctly do) lands
 * on the action envelope, not the payload.
 *
 * ## Failure has three shapes, and `res.ok` alone catches only one
 *
 * - **dispatch failure** — 404 no such action, 403 denied, 400 wrong action
 *   type, 503 unavailable, 500 the handler crashed. `res.ok` is false.
 * - **business rejection** — the handler ran and said no. HTTP **200** with
 *   `data.success === false`. `res.ok` is TRUE; only the inner envelope shows
 *   it. This is the one that got missed.
 * - **transport-level `success: false`** — the outer envelope reporting a
 *   failure directly.
 */

import { errorCodeIs, type ActionFieldError, type ActionRefusalLine } from '@object-ui/types';
import { actionErrorDetail } from './actionErrorDetail.js';

export interface ActionResponseOutcome {
    ok: boolean;
    /** Human-readable failure text. Always a string when `ok` is false. */
    error?: string;
    /**
     * The locale-pack key of {@link SERVER_FAULT}, when `error` is that
     * sentence (see {@link isWithheldFault}). Only on a failure.
     */
    errorKey?: string;
    /**
     * The refusal's per-field entries (`error.details.fields`), when it carried
     * any with a usable `field`. Only on a failure.
     */
    fieldErrors?: ActionFieldError[];
    /**
     * The refusal's producer-marked user-facing text (`error.userMessage`),
     * when it carried one. Only on a failure; `error` stays the whole text.
     */
    userMessage?: string;
    /**
     * The reasons of a refusal that names several (`error.details.refusals`),
     * when it carried such a list. Only on a failure.
     */
    refusals?: ActionRefusalLine[];
    /** The refusal's code was `RECORD_NOT_FOUND`. Only on a failure. */
    recordNotFound?: true;
    /**
     * The ACTION ENVELOPE (`body.data`) — `{ success, data }`. Kept as-is
     * because `ActionResult.data` has always carried this level and
     * `resultDialog` field paths in the wild may compensate for it; see the
     * note in {@link readActionPayload}.
     */
    envelope?: unknown;
    /** What the handler actually returned (`body.data.data`). */
    payload?: unknown;
}

/**
 * The handler's own return value — one level deeper than the action envelope.
 *
 * `body.data` is `{ success, data }`; the handler's value is `body.data.data`.
 * Reading the shallower level is why an action returning `{ redirectUrl }` was
 * silently ignored: `body.data.redirectUrl` is never set by anything, because
 * that level is constructed by the server and only ever holds `success`/`data`.
 */
export function readActionPayload(envelope: unknown): unknown {
    // objectstack#3962 servers single-wrap: `body.data` IS the handler value,
    // so most of the time this is the identity function. Only the exact LEGACY
    // action envelope (pre-objectstack-ai/objectstack#3962: a boolean `success` and no keys beyond the
    // envelope's own) is unwrapped one more level — a handler value that
    // merely contains a `success` key passes through untouched.
    if (isLegacyActionEnvelope(envelope)) {
        return (envelope as { data?: unknown }).data;
    }
    return envelope;
}

const LEGACY_ENVELOPE_KEYS = new Set(['success', 'data', 'error', 'code', 'fields']);

/** The pre-objectstack#3962 inner envelope, detected narrowly. */
export function isLegacyActionEnvelope(v: unknown): boolean {
    return !!v && typeof v === 'object' && !Array.isArray(v)
        && typeof (v as any).success === 'boolean'
        && Object.keys(v).every((k) => LEGACY_ENVELOPE_KEYS.has(k));
}

/**
 * What a person reads when an action crashed on the server and the answer
 * says nothing more (objectstack#42846). `key` names the locale-pack entry
 * (`@object-ui/i18n`'s packs define it), `defaultValue` is the English source.
 */
const SERVER_FAULT = {
    key: 'actions.serverFault',
    defaultValue: 'The action did not finish because of an error on the server. Try again. If it keeps happening, contact your administrator.',
} as const;

/** The fixed phrases the server answers in place of a crash it withholds, by code. */
const WITHHELD_FAULT_PHRASES: ReadonlyMap<string, string> = new Map([
    ['INTERNAL_ERROR', 'Internal server error'],
    ['DATABASE_ERROR', 'Internal data error'],
]);

/**
 * Whether the answer is a server crash that carries only the fixed phrase of
 * its code. The same codes also carry real sentences (an action that ran out
 * of time names itself), and those are kept: the phrase is the one text that
 * tells a person nothing.
 */
function isWithheldFault(status: number, body: unknown): boolean {
    const err = (body as { error?: { code?: unknown; message?: unknown } } | null | undefined)?.error;
    if (status < 500 || !err || typeof err !== 'object' || typeof err.code !== 'string') return false;
    const phrase = WITHHELD_FAULT_PHRASES.get(err.code);
    return phrase !== undefined && err.message === phrase;
}

/**
 * Classify an `/actions` response. `label` names the action for the fallback
 * message (e.g. `Action "log_call" failed`).
 *
 * `json` is the parsed body, or `null` when it could not be parsed.
 */
export function interpretActionResponse(
    res: { ok: boolean; status: number },
    json: any,
    label: string,
): ActionResponseOutcome {
    const envelope = json?.data;
    // Pre-objectstack-ai/objectstack#3962 servers reported a rejection as HTTP 200 with the inner
    // `{success:false, error}`; current servers answer a real status, which
    // `res.ok` catches first. Detected narrowly so a handler value that merely
    // contains `success: false` is not misread as a failure.
    const innerFailed = isLegacyActionEnvelope(envelope) && (envelope as any).success === false;

    if (!res.ok || (json && json.success === false) || innerFailed) {
        // A business rejection carries its message on the INNER envelope; a
        // dispatch failure carries it on the outer one (as a nested
        // `{message, code}` object, which `actionErrorDetail` resolves to a
        // string — handing that object to `toast.error()` as a React child
        // crashes the page, React #31).
        const fieldErrors = refusalFieldErrors(innerFailed ? envelope : json);
        const userMessage = refusalUserMessage(innerFailed ? envelope : json);
        const refusals = refusalLines(innerFailed ? envelope : json);
        // A marked `userMessage` says more than the console can (the action's
        // write is stored, say), so it keeps the answer as it is.
        const withheld = userMessage === undefined && isWithheldFault(res.status, json);
        return {
            ok: false,
            error: innerFailed
                ? actionErrorDetail(envelope, `${label} failed`)
                : withheld
                    ? SERVER_FAULT.defaultValue
                    : actionErrorDetail(json, `${label} failed (HTTP ${res.status})`),
            ...(withheld ? { errorKey: SERVER_FAULT.key } : {}),
            ...(fieldErrors ? { fieldErrors } : {}),
            ...(userMessage !== undefined ? { userMessage } : {}),
            ...(refusals ? { refusals } : {}),
            ...(errorCodeIs(json?.error, 'RECORD_NOT_FOUND') ? { recordNotFound: true as const } : {}),
        };
    }

    return { ok: true, envelope, payload: readActionPayload(envelope) };
}

/**
 * The producer-marked user-facing text of a refusal body
 * (`ApiErrorSchema.userMessage`), as `ActionResult.userMessage` carries it.
 * The ADR-0112 envelope carries it beside `message` on the `error` object —
 * the `/actions` door answers a thrown `userMessage`, from a script body or a
 * server action's handler alike, there. Presence is the marking: a blank or
 * non-string value is no marking, and nothing else is promoted into it (the
 * same predicate `@objectstack/client` applies when it lifts the field).
 * Returned verbatim, untrimmed.
 */
export function refusalUserMessage(body: unknown): string | undefined {
    const b = body as { error?: { userMessage?: unknown } } | null | undefined;
    const raw = b?.error && typeof b.error === 'object' ? b.error.userMessage : undefined;
    return typeof raw === 'string' && raw.trim() ? raw : undefined;
}

/**
 * The reasons of a refusal that names several (objectstack#36877), as
 * `ActionResult.refusals` carries them: `error.details.refusals`, each element
 * `{ reason, message }` with both members strings, the reason's sentence
 * already rendered in the request's locale. The list is read whole or not at
 * all: an empty list, or one with any element of another shape, is no list.
 * That is the element rule the server's own reader (`declaredRefusalLines`)
 * applies before it answers one; the server also requires a declared
 * `userMessage` beside the list, which this reader does not re-check because
 * it reads only what the server answered. Each element is copied to exactly
 * those two members.
 */
export function refusalLines(body: unknown): ActionRefusalLine[] | undefined {
    const b = body as { error?: { details?: { refusals?: unknown } } } | null | undefined;
    const raw = b?.error && typeof b.error === 'object' ? b.error.details?.refusals : undefined;
    if (!Array.isArray(raw) || raw.length === 0) return undefined;
    const out: ActionRefusalLine[] = [];
    for (const entry of raw) {
        const e = entry as { reason?: unknown; message?: unknown } | null;
        if (!e || typeof e !== 'object' || typeof e.reason !== 'string' || typeof e.message !== 'string') return undefined;
        out.push({ reason: e.reason, message: e.message });
    }
    return out;
}

/**
 * The `fields` list of a refusal body, as `ActionResult.fieldErrors` carries
 * it. The ADR-0112 envelope carries the list in one of two members, both on
 * the spec's `EnhancedApiErrorSchema`: `error.details.fields`, where the data
 * and action doors put a thrown validation failure, and `error.fields`, where
 * a door that builds its own refusal names it (plugin-auth's Create User, a
 * `type: 'api'` target whose envelope the action door relays whole). The
 * legacy inner envelope carries it as `fields`. Entries with no string
 * `field` are dropped rather than guessed at; the rest keep the server's own
 * `code`, `message` and `label`.
 */
export function refusalFieldErrors(body: unknown): ActionFieldError[] | undefined {
    const b = body as { error?: { details?: { fields?: unknown }; fields?: unknown }; fields?: unknown } | null | undefined;
    const raw = b?.error?.details?.fields ?? b?.error?.fields ?? b?.fields;
    if (!Array.isArray(raw)) return undefined;
    const out: ActionFieldError[] = [];
    for (const entry of raw) {
        const e = entry as Record<string, unknown> | null;
        if (!e || typeof e !== 'object' || typeof e.field !== 'string' || e.field === '') continue;
        out.push({
            field: e.field,
            ...(typeof e.code === 'string' ? { code: e.code } : {}),
            ...(typeof e.message === 'string' ? { message: e.message } : {}),
            ...(typeof e.label === 'string' ? { label: e.label } : {}),
        });
    }
    return out.length > 0 ? out : undefined;
}
