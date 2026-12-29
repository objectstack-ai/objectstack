// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47009] The `items` a package publish names: which of the package's pending
 * drafts it publishes, each with the version pins of the per-item publish. The
 * shape is `PublishPackageDraftsRequestSchema.items` in `@objectstack/spec/api`.
 */
import { PublishPackageDraftsRequestSchema, type PublishPackageDraftsRequest } from '@objectstack/spec/api';
import type { MetadataIssueEntry } from './protocol-metadata-issues.js';
import { canonicalMetaType } from './protocol-meta-type-schema.js';

export type PublishItem = NonNullable<PublishPackageDraftsRequest['items']>[number];

/** One key per item, whatever spelling of its type a caller or a stored draft carries. */
const keyOf = (item: { type: string; name: string }): string => `${canonicalMetaType(item.type)}/${item.name}`;

/**
 * The shape half, read before any server state: `undefined` when the request
 * names no list, which publishes every draft. A list that is empty, malformed
 * or names an item twice refuses the whole request, so a caller that meant a
 * few drafts never publishes all of them.
 */
export function readPublishItemsRequest(packageId: string, items: unknown): PublishItem[] | undefined {
    if (items === undefined) return undefined;
    const parsed = PublishPackageDraftsRequestSchema.shape.items.safeParse(items);
    const issues: MetadataIssueEntry[] = parsed.success ? [] : parsed.error.issues.map((issue) => ({
        path: ['items', ...issue.path].map(String).join('.'), message: issue.message, code: issue.code,
    }));
    const entries = parsed.data ?? [];
    const seen = new Set<string>();
    entries.forEach((item, i) => {
        if (seen.has(keyOf(item))) issues.push({ path: `items.${i}`, message: `'${keyOf(item)}' is named more than once.`, code: 'custom' });
        seen.add(keyOf(item));
    });
    if (issues.length > 0) {
        const first = issues[0]!;
        throw Object.assign(new Error(
            `Nothing was published: the items named for package '${packageId}' cannot be read `
            + `(${issues.length} ${issues.length === 1 ? 'problem' : 'problems'}; first at ${first.path}: ${first.message}) `
            + 'Name each draft once by type and name, or leave `items` out to publish every draft of the package.',
        ), { code: 'VALIDATION_ERROR', status: 400, issues });
    }
    return entries;
}

/**
 * The drafts a request publishes, each with the pins it was named with, and
 * the named items that hold no pending draft. A name whose identity is a pair
 * (`email_template`) reaches its canonical member's draft only.
 */
export function draftsNamedByItems<D extends { type: string; name: string; member?: string }>(
    drafts: readonly D[],
    items: readonly PublishItem[],
): { chosen: Map<D, PublishItem>; missing: PublishItem[] } {
    const byKey = new Map(drafts.filter((d) => d.member === undefined).map((d) => [keyOf(d), d]));
    const chosen = new Map<D, PublishItem>();
    const missing: PublishItem[] = [];
    for (const item of items) {
        const draft = byKey.get(keyOf(item));
        if (draft) chosen.set(draft, item);
        else missing.push(item);
    }
    return { chosen, missing };
}

/** The pins of one named item, as the promotion takes them: a present `parentVersion: null` stays a pin. */
export function publishPinsOf(item: PublishItem | undefined): { draftVersion?: string; parentVersion?: string | null } {
    return {
        ...(item?.draftVersion !== undefined ? { draftVersion: item.draftVersion } : {}),
        ...(item?.parentVersion !== undefined ? { parentVersion: item.parentVersion } : {}),
    };
}
