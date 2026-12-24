// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44074] What an undone save left of an item's stored credentials.
 *
 * A type with a write-only credential channel (`flow`) keeps its credentials
 * outside the item's row. The save writes them BEFORE the row: a value the
 * body carries takes the place of the stored one, and one whose place the body
 * no longer has, or clears, is deleted. The channel never gives a value back,
 * and none is read into memory to put it back later, so what is gone stays
 * gone: it is NAMED, with the item, and has to be entered again.
 *
 * The one thing done here is to clear a credential the save added where the
 * item had none, so that the item put back does not run with it.
 *
 * Which credentials are held is asked of the channel by place alone
 * (`heldPaths`). A place is compared by the ids on its path, not by its
 * indexes: the same node may stand elsewhere in the other body.
 */

import type { MetadataCredentialChannel } from './protocol-authoring-channel.js';

/** What became of a credential an item had. */
export type CredentialLeft =
    /** It is no longer stored. */
    | 'credential_removed'
    /** The one the saved body carried is stored in its place. */
    | 'credential_replaced'
    /** It could not be told which one is stored. */
    | 'credential_unknown';

/** The item's credentials right before its save. */
export interface CredentialsBefore {
    /** The earlier body without its credentials; `null` for an item that is new. */
    readonly body: unknown;
    /** The places that held one; `undefined` when they could not be read. */
    readonly held: ReadonlySet<string> | undefined;
    /** The body to save, without its credentials. */
    readonly saved: unknown;
    /** The places the body to save carries one at. */
    readonly given: ReadonlySet<string>;
}

interface CredentialItem { readonly name: string; readonly packageId: string }

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A dotted path with each index spelled as the id of what stands there, where it has one. */
function placeOf(body: unknown, path: string): string {
    let at: unknown = body;
    return path.split('.').map((step) => {
        const list = Array.isArray(at);
        at = list ? (at as unknown[])[Number(step)] : isRecord(at) ? at[step] : undefined;
        return list && isRecord(at) && typeof at.id === 'string' ? `#${at.id}` : step;
    }).join('.');
}

/** The leaf paths of `body` that `stripped` lacks. */
function strippedPaths(body: unknown, stripped: unknown, path: string[] = []): string[] {
    if (Array.isArray(body)) return body.flatMap((item, at) => strippedPaths(item, Array.isArray(stripped) ? stripped[at] : undefined, [...path, String(at)]));
    if (isRecord(body)) return Object.keys(body).flatMap((key) => strippedPaths(body[key], isRecord(stripped) ? stripped[key] : undefined, [...path, key]));
    return body === stripped || body === undefined ? [] : [path.join('.')];
}

/** `body` with a cleared credential (`''`) at each path. */
function clearedAt(body: unknown, paths: readonly string[]): unknown {
    const out = structuredClone(body);
    for (const path of paths) {
        const steps = path.split('.');
        const key = steps.pop()!;
        let at: any = out;
        for (const step of steps) at = at?.[step] ?? (isRecord(at) ? (at[step] = {}) : undefined);
        if (at !== null && typeof at === 'object') at[key] = '';
    }
    return out;
}

/** The places of `body` (its credentials taken out) that hold one, each with its path. */
async function heldIn(channel: MetadataCredentialChannel, item: CredentialItem, body: unknown): Promise<Map<string, string>> {
    const paths = await channel.heldPaths({ name: item.name, state: 'active', item: body, packageId: item.packageId });
    return new Map(paths.map((path) => [placeOf(body, path), path]));
}

/** Asked before the save, which moves the credentials out of the body. */
export async function credentialsBefore(
    channel: MetadataCredentialChannel, item: CredentialItem, before: unknown, body: unknown,
): Promise<CredentialsBefore> {
    const saved = channel.strip(structuredClone(body));
    const earlier = before === null ? null : channel.strip(structuredClone(before));
    return {
        body: earlier,
        held: earlier === null ? new Set() : await heldIn(channel, item, earlier).then((held) => new Set(held.keys()), () => undefined),
        saved,
        given: new Set(strippedPaths(body, saved).map((path) => placeOf(body, path))),
    };
}

/**
 * What became of the credentials `before` found, once the item's row is back
 * as it was (`rowIsBack`) or stays as somebody left it. `stored`: whether the
 * save is known to have written its credentials, `undefined` when it failed at
 * a point nobody can tell.
 */
export async function credentialsLeft(
    channel: MetadataCredentialChannel, item: CredentialItem, before: CredentialsBefore, rowIsBack: boolean, stored: boolean | undefined,
): Promise<CredentialLeft[]> {
    const { held, given } = before;
    if (held === undefined) return ['credential_unknown'];
    try {
        const body = before.body ?? before.saved;
        const now = await heldIn(channel, item, body);
        const added = [...now].filter(([place]) => given.has(place) && !held.has(place)).map(([, path]) => path);
        // Carries no value: the channel deletes what it holds there, and keeps the rest.
        if (rowIsBack && added.length > 0) {
            await channel.store({ name: item.name, state: 'active', body: clearedAt(body, added), packageId: item.packageId });
        }
        const removed = [...held].some((place) => !now.has(place));
        const replaced = [...given].some((place) => held.has(place) && now.has(place));
        return [
            ...(removed ? ['credential_removed' as const] : []),
            // One it had none for, on an item somebody else wrote since, may be theirs: it stays, and is told.
            ...(replaced && stored ? ['credential_replaced' as const] : replaced || (!rowIsBack && added.length > 0) ? ['credential_unknown' as const] : []),
        ];
    } catch {
        return ['credential_unknown'];
    }
}
