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
 */

/** The name this rule judges the value of. */
export const META_ITEM_STATE_PARAM = 'state';

/**
 * The values `?state=` may carry on the item read, lowercase, sorted: the
 * members of `GetMetaItemRequestSchema.state`'s enum.
 */
export const META_ITEM_STATE_VALUES: readonly string[] = Object.freeze(
    [...(GetMetaItemRequestSchema.shape.state.unwrap().options as readonly string[])].sort(),
);

/** A value as the sentence shows it: quoted, or named when it is no string at all. */
function shownValue(value: unknown): string {
    return typeof value === 'string' ? JSON.stringify(value) : 'a value that is not a single string';
}

/**
 * The located sentence for a `?state=` value the item read does not
 * understand, or `undefined` when `state` is absent or names a member of
 * {@link META_ITEM_STATE_VALUES} (in any case). A blank value is refused like
 * any other unrecognised one: absent and `active` are the two spellings of the
 * live read, and an empty `?state=` is neither.
 *
 * Asked AFTER the arity rule, which unwraps a name supplied once as a
 * one-element array in place — so the value judged here is the one every later
 * read of the query sees.
 */
export function metaItemStateValueRefusalMessage(
    query: Readonly<Record<string, unknown>>,
): string | undefined {
    if (!Object.prototype.hasOwnProperty.call(query, META_ITEM_STATE_PARAM)) return undefined;
    const value = query[META_ITEM_STATE_PARAM];
    if (value === undefined) return undefined;
    if (typeof value === 'string' && META_ITEM_STATE_VALUES.includes(value.toLowerCase())) return undefined;
    return `The "${META_ITEM_STATE_PARAM}" query parameter names which lifecycle row to read, and `
        + `${shownValue(value)} is not one this endpoint reads. This endpoint will not read an unrecognised value as `
        + 'an absent one — the active item would be answered as if it were the row asked for. '
        + `Accepted values: ${META_ITEM_STATE_VALUES.join(', ')}.`;
}
