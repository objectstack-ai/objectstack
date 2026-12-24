// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43598] What `duplicatePackage` changes in a copied item because the copy
 * stands beside its original, and how the answer says so.
 *
 *  - {@link withoutPublicLink} — a public form's address belongs to one form
 *    of the deployment (ADR-0159, ruled question 3), so the copy of a form that
 *    names one does not carry it. The original keeps it; the copy is reachable
 *    at no public address until its author gives it one. Judged on the link
 *    alone, never on whether the form is switched on: a form holds its address
 *    switched on or off, so a copy that kept the link of a switched-off form
 *    would leave the original refused when it is switched on again.
 *  - {@link copiedAppNaming} — a package is named by its app (ADR-0084,
 *    amendment of 2026-11-26, item 2). The one app of a copy takes the name the
 *    caller gave the copy; a copied translation gives up its label for that
 *    app, or it would answer the original's name in that language.
 *
 * Both answer new bodies and leave what they were handed as it was.
 */

import type { DuplicatePackageResponse } from '@objectstack/spec/api';
import { pluralToSingular } from '@objectstack/spec/shared';

/** One entry of the duplicate answer's `notes[]`. */
export type DuplicatePackageNote = NonNullable<DuplicatePackageResponse['notes']>[number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The body of a copied form without its public link, and the note that says
 * so; `undefined` when the item is no form, or names no link.
 *
 * Only `publicLink` goes. `enabled` and `allowAnonymous` stay as authored: the
 * anonymous intake needs all three, so without the link nothing is open, and
 * giving the form a new link is the one step that opens it again.
 */
export function withoutPublicLink(
    item: { type: string; name: string; body: unknown },
): { body: Record<string, unknown>; note: DuplicatePackageNote } | undefined {
    if (pluralToSingular(item.type) !== 'form' || !isRecord(item.body) || !isRecord(item.body.sharing)) return undefined;
    const { publicLink, ...sharing } = item.body.sharing;
    if (typeof publicLink !== 'string' || publicLink === '') return undefined;
    const label = (item.body.title || item.body.label) as DuplicatePackageNote['label'];
    return {
        body: { ...item.body, sharing },
        note: {
            type: item.type,
            name: item.name,
            ...(label ? { label } : {}),
            code: 'form_public_link_removed',
            publicLink,
        },
    };
}

/**
 * How the copy's app is named: a function that answers the body to store for a
 * copied item, the same body when naming does not touch it.
 *
 * Names nothing when the caller gave no name, or when the source holds no app
 * or several: which of several apps the name is for is not this door's to say.
 */
export function copiedAppNaming(plan: {
    rows: ReadonlyArray<{ type?: unknown; name?: unknown }>;
    targetName: string | undefined;
    copyName: (type: string, name: string) => string;
}): (type: string, name: string, body: unknown) => unknown {
    const apps = plan.rows.filter((row) => pluralToSingular(String(row?.type)) === 'app' && typeof row?.name === 'string');
    const { targetName } = plan;
    if (!targetName || apps.length !== 1) return (_type, _name, body) => body;
    const appName = plan.copyName(String(apps[0]!.type), apps[0]!.name as string);
    return (type, name, body) => {
        if (!isRecord(body)) return body;
        const singular = pluralToSingular(type);
        if (singular === 'app' && name === appName) return { ...body, label: targetName };
        if (singular === 'translation' && isRecord(body.apps) && isRecord(body.apps[appName])) {
            const { label: _original, ...rest } = body.apps[appName];
            return { ...body, apps: { ...body.apps, [appName]: rest } };
        }
        return body;
    };
}
