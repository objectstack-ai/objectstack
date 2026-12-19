// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { GetMetaItemRequestSchema } from '@objectstack/spec/api';

/**
 * [#41943] The VALUE of `?state=` on the by-name item read
 * (`GET /meta/:type/:name`) — rule 5 of `metaItemQueryRefusal`
 * (`./meta-item-read-gate.ts`), the one query decision `RestServer`'s item read
 * and the runtime dispatcher's item read both ask (ruling 6138588561).
 *
 * ## The defect this exists for
 *
 * Recognition (AGENTS.md route rule 5) refuses a NAME the door does not read,
 * so `?mode=draft` is a located `400`. `state` is a name the door reads — and
 * each transport read only one value of it, `draft`, and answered every other
 * value as if no `state` had been sent: `?state=drafts`, `?state=published` or
 * `?state=` was the ACTIVE item (or its `404`), indistinguishable from the
 * draft a caller who mistyped the switch believed it had asked for. That is
 * the recognition rule's defect one level down — an ignored value is
 * indistinguishable from one that was honoured — and it is refused the same
 * way, in the same nested `400 VALIDATION_ERROR`.
 *
 * ## The vocabulary is the spec's, read from its declaration
 *
 * The values are the closed lifecycle vocabulary
 * `GetMetaItemRequestSchema.state` declares (`'active' | 'draft'`: `draft`
 * reads the pending draft row, `active` the live published row, as absent
 * does), read off that member here rather than restated, so the door cannot
 * accept a value the contract does not declare, nor refuse one it does.
 * Matched case-insensitively, as both transports have always parsed the
 * switch (`?state=DRAFT` is the draft read): the door judges whether it
 * UNDERSTANDS the value, and a value it maps to one member is understood.
 *
 * ## What this does not judge
 *
 * Admission. A caller who may not read pending drafts (`mayReadPendingDrafts`)
 * and sends `?state=draft` is still answered the published item, as if the
 * switch were absent (#20338) — that fallback is deliberate and is decided
 * after this rule, on a value this rule has already understood. The refusal
 * here depends on the query alone, never on the caller or the item, so it
 * answers every name alike and says nothing about whether one exists.
 *
 * ## The family ([#42057], ruling 7859154276)
 *
 * The same defect sat on two more switches, and one rule now covers them, in
 * one sentence ({@link switchValueRefusalMessage}):
 *  - `?state=` on the reset door (`DELETE /meta/:type/:name`), where a
 *    mistyped `?state=drafts` reset the ACTIVE item when the caller asked to
 *    discard the draft, and answered `200`;
 *  - `?preview=` on the item read, the list, the qualified item route and the
 *    analytics dataset doors, where any value but `draft` was a plain read.
 *    Every door matches `draft` in any case ({@link isPreviewDraftValue}); the
 *    dataset doors compared it case-sensitively before.
 */

/** The name this rule judges the value of. */
export const META_ITEM_STATE_PARAM = 'state';

/**
 * The values `?state=` may carry on the item read, lowercase, sorted: the
 * members of `GetMetaItemRequestSchema.state`'s enum. [#42057] The reset door
 * (`DELETE /meta/:type/:name`) judges its `?state=` against the same list:
 * `DeleteMetaItemRequestSchema.state` declares the same two members, and a pin
 * holds the two declarations equal.
 */
export const META_ITEM_STATE_VALUES: readonly string[] = Object.freeze(
    [...(GetMetaItemRequestSchema.shape.state.unwrap().options as readonly string[])].sort(),
);

/**
 * [#42057] The draft-overlay switch, `?preview=`, on the item read, the list,
 * the qualified item route and the analytics dataset doors.
 */
export const META_PREVIEW_PARAM = 'preview';

/**
 * [#42057] The values `?preview=` may carry, lowercase. `draft` is the one
 * value every door that reads the switch has ever understood: the switch is the
 * query-string spelling of the boolean `previewDrafts` request member, so no
 * spec enum lists its values, and an absent switch is the only other answer.
 * Matched in any case on every door (the ruling for this family, recorded as
 * comment 7859154276).
 */
export const META_PREVIEW_VALUES: readonly string[] = Object.freeze(['draft']);

/** A value as the sentence shows it: quoted, or named when it is no string at all. */
function shownValue(value: unknown): string {
    return typeof value === 'string' ? JSON.stringify(value) : 'a value that is not a single string';
}

/**
 * The ONE sentence of this family: a switch whose value the door does not
 * understand. `role` says what the switch selects, `consequence` what reading
 * the value as absent would have done instead.
 */
function switchValueRefusalMessage(
    query: Readonly<Record<string, unknown>>,
    param: string,
    accepted: readonly string[],
    role: string,
    consequence: string,
): string | undefined {
    if (!Object.prototype.hasOwnProperty.call(query, param)) return undefined;
    const value = query[param];
    if (value === undefined) return undefined;
    if (typeof value === 'string' && accepted.includes(value.toLowerCase())) return undefined;
    return `The "${param}" query parameter ${role}, and ${shownValue(value)} is not a value this endpoint `
        + `understands. This endpoint will not read an unrecognised value as an absent one: ${consequence}. `
        + `Accepted values: ${accepted.join(', ')}.`;
}

/**
 * The located sentence for a `?state=` value the door does not understand, or
 * `undefined` when `state` is absent or names a member of
 * {@link META_ITEM_STATE_VALUES} (in any case). A blank value is refused like
 * any other unrecognised one: absent and `active` are the two spellings of the
 * live row, and an empty `?state=` is neither.
 *
 * Asked by the item read (rule 5 of `metaItemQueryRefusal`) and [#42057] by the
 * reset door, each AFTER its arity rule, which unwraps a name supplied once as
 * a one-element array in place — so the value judged here is the one every
 * later read of the query sees.
 */
export function metaItemStateValueRefusalMessage(
    query: Readonly<Record<string, unknown>>,
): string | undefined {
    return switchValueRefusalMessage(
        query, META_ITEM_STATE_PARAM, META_ITEM_STATE_VALUES,
        'names which lifecycle row the request reads or resets',
        'the request would act on the active item as if it were the row asked for',
    );
}

/**
 * [#42057] The located sentence for a `?preview=` value the door does not
 * understand, or `undefined` when `preview` is absent or `draft` (in any case).
 * A blank value is refused like any other. Asked after each door's arity rule,
 * as {@link metaItemStateValueRefusalMessage} is.
 *
 * ⛔ It judges the value, never the caller: a caller who may not read drafts
 * and sends `?preview=draft` is still answered the published data
 * (`mayReadPendingDrafts`), as before.
 */
export function metaPreviewValueRefusalMessage(
    query: Readonly<Record<string, unknown>>,
): string | undefined {
    return switchValueRefusalMessage(
        query, META_PREVIEW_PARAM, META_PREVIEW_VALUES,
        'asks for pending drafts to be overlaid on the answer',
        'the request would be answered from published metadata as if no preview had been asked for',
    );
}

/**
 * [#42057] Whether a `?preview=` value asks for the draft overlay — the one
 * reading of the switch, in any case, for every door that reads it.
 */
export function isPreviewDraftValue(value: unknown): boolean {
    return typeof value === 'string' && META_PREVIEW_VALUES.includes(value.toLowerCase());
}
