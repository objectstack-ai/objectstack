// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The per-form, per-client-address limit of the two anonymous form doors
 * (`GET {basePath}/forms/:slug` and `POST {basePath}/forms/:slug/submit`,
 * `form-routes.ts`).
 *
 * ## The rule
 *
 * A door that admits an anonymous caller carries a per-address limit
 * (ADR-0121 D6; ADR-0138 D7). The form doors carry it BUILT IN and ALWAYS ON,
 * with the fixed platform numbers below: no authorable key and no
 * configuration switch turns it off or moves it. Over the limit a door answers
 * `429` with `Retry-After` (whole seconds).
 *
 * - **Keyed by the form and the address.** One counter per
 *   (door, environment, form slug, client address), so one address exhausting
 *   one form neither limits another address on that form nor that address on
 *   another form.
 * - **Counted before validation.** A door spends the budget as soon as it has
 *   resolved the form, before it reads, validates or writes anything the
 *   caller sent, so a refused submission costs the same as an accepted one.
 * - **The address is the platform's one client-address trust rule**
 *   (`IAuthService.resolveClientAddress`, reached through
 *   `credentialUseClientFor` in `@objectstack/core`): forwarded headers count
 *   only where the deployment declared a trusted proxy. A request whose
 *   address the server cannot establish is counted under ONE shared
 *   `unestablished` key — it over-throttles rather than fail open, the same
 *   choice the invitation preview and the inbound limiter make.
 *
 * ## The numbers
 *
 * {@link PUBLIC_FORM_RATE_LIMIT}: 20 requests per door, per form, per address,
 * per 60-second fixed window. The precedent for an anonymous door is 10 per
 * 60 s (the invitation preview, `INVITATION_PREVIEW_RATE_LIMIT` in
 * `@objectstack/plugin-auth`). A public form is filled by many people, and an
 * office behind one shared address is an ordinary reader of one, so the form
 * doors take twice the precedent. Each door counts on its own, so loading a
 * form does not spend its submit budget.
 *
 * ## Where it counts, and what that does not cover
 *
 * In memory, in this process — the per-process store the precedents fall back
 * to. Several server processes behind one balancer each count on their own,
 * so the effective limit is the per-process number times the processes a
 * caller's requests reach; ADR-0069 D2 states the same limit of a per-process
 * counter. The store is bounded ({@link PUBLIC_FORM_RATE_LIMIT_MAX_KEYS}):
 * expired windows are pruned before a new key is admitted, and past the bound
 * the oldest windows are dropped, never the whole map.
 */

/** At most `max` requests per door, per form, per client address, per `window` seconds. */
export const PUBLIC_FORM_RATE_LIMIT = { window: 60, max: 20 } as const;

/** The most live windows the per-process store keeps (see the module header). */
export const PUBLIC_FORM_RATE_LIMIT_MAX_KEYS = 10_000;

/** The key a request whose client address the server cannot establish counts under. */
export const PUBLIC_FORM_UNESTABLISHED_ADDRESS = 'unestablished';

/** The door a request arrived at: each counts on its own. */
export type PublicFormDoor = 'resolve' | 'submit';

/** What one request is counted against. */
export interface PublicFormRateLimitSubject {
    door: PublicFormDoor;
    /** The environment the door is mounted for; `undefined` on the unscoped base. */
    environmentId: string | undefined;
    /** The form's slug, as the door resolved it. */
    slug: string;
    /** The address the server established for the caller; `undefined` when it could not. */
    clientAddress: string | undefined;
}

/** The limiter's answer for one request. */
export type PublicFormRateLimitVerdict =
    | { admitted: true }
    | { admitted: false; retryAfterSeconds: number };

/** The `429` a door answers when the verdict is not admitted. */
export interface PublicFormRateLimitRefusal {
    status: 429;
    headers: { 'Retry-After': string };
    body: { code: 'RATE_LIMIT_EXCEEDED'; error: string };
}

export interface PublicFormRateLimiterOptions {
    /** The clock, in epoch milliseconds. */
    now?: () => number;
    /** The store bound; defaults to {@link PUBLIC_FORM_RATE_LIMIT_MAX_KEYS}. */
    maxKeys?: number;
}

interface Window {
    count: number;
    /** Epoch ms at which this window ends. */
    resetAt: number;
}

/**
 * The fixed-window counter behind the form doors. One instance per mounted
 * registrar; every count is synchronous, so two requests in one process never
 * interleave between the read and the write of one window.
 */
export class PublicFormRateLimiter {
    private readonly windows = new Map<string, Window>();
    private readonly now: () => number;
    private readonly maxKeys: number;

    constructor(options: PublicFormRateLimiterOptions = {}) {
        this.now = options.now ?? Date.now;
        this.maxKeys = Math.max(1, Math.floor(options.maxKeys ?? PUBLIC_FORM_RATE_LIMIT_MAX_KEYS));
    }

    /** Count one request against its subject's window, and say whether it is admitted. */
    take(subject: PublicFormRateLimitSubject): PublicFormRateLimitVerdict {
        const nowMs = this.now();
        const key = publicFormRateLimitKey(subject);
        let window = this.windows.get(key);
        if (!window || window.resetAt <= nowMs) {
            this.windows.delete(key);
            this.makeRoom(nowMs);
            window = { count: 0, resetAt: nowMs + PUBLIC_FORM_RATE_LIMIT.window * 1000 };
            this.windows.set(key, window);
        }
        window.count += 1;
        if (window.count <= PUBLIC_FORM_RATE_LIMIT.max) return { admitted: true };
        return { admitted: false, retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - nowMs) / 1000)) };
    }

    /** @internal test seam: the live windows the store holds. */
    get size(): number {
        return this.windows.size;
    }

    /** Prune expired windows; past the bound, drop the oldest until one more fits. */
    private makeRoom(nowMs: number): void {
        if (this.windows.size < this.maxKeys) return;
        for (const [k, w] of this.windows) if (w.resetAt <= nowMs) this.windows.delete(k);
        // A Map iterates in insertion order, and a window is re-inserted when
        // it restarts, so the first keys are the oldest windows.
        for (const k of this.windows.keys()) {
            if (this.windows.size < this.maxKeys) break;
            this.windows.delete(k);
        }
    }
}

/** The counter key of one subject. The parts are joined unambiguously. */
export function publicFormRateLimitKey(subject: PublicFormRateLimitSubject): string {
    return JSON.stringify([
        subject.door,
        subject.environmentId ?? '',
        subject.slug,
        subject.clientAddress || PUBLIC_FORM_UNESTABLISHED_ADDRESS,
    ]);
}

/** The `429` answer for a refused verdict, in the form doors' own `{ code, error }` shape. */
export function publicFormRateLimitRefusal(retryAfterSeconds: number): PublicFormRateLimitRefusal {
    return {
        status: 429,
        headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))) },
        body: {
            code: 'RATE_LIMIT_EXCEEDED',
            error: 'Too many requests for this form from this address. Try again after the interval in the Retry-After header.',
        },
    };
}
