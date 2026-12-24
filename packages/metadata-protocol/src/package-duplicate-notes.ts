// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43598, #43631] What `duplicatePackage` changes in a copied item because the copy
 * stands beside its original, and how the answer says so.
 *
 *  - {@link withoutPublicLink} — a public form's address belongs to one form
 *    of the deployment (ADR-0159, ruled question 3), so the copy of a form that
 *    names one does not carry it. The original keeps it; the copy is reachable
 *    at no public address until its author gives it one. Judged on the link
 *    alone, never on whether the form is switched on: a form holds its address
 *    switched on or off, so a copy that kept the link of a switched-off form
 *    would leave the original refused when it is switched on again.
 *  - {@link switchedOffWebhook} — a copied webhook names the original's
 *    receiver, so switched on it would send the copy's test records there from
 *    the first save. It arrives switched off, and its author switches it on.
 *  - {@link copiedAppNaming} — a package is named by its app (ADR-0084,
 *    amendment of 2026-11-26, item 2). The one app of a copy takes the name the
 *    caller gave the copy; a copied translation gives up its label for that
 *    app, or it would answer the original's name in that language.
 *
 * {@link besideOriginal} is the one door to the first two. Each answers new
 * bodies and leaves what it was handed as it was.
 */

import type { DuplicatePackageResponse } from '@objectstack/spec/api';
import { pluralToSingular } from '@objectstack/spec/shared';

/** One entry of the duplicate answer's `notes[]`. */
export type DuplicatePackageNote = NonNullable<DuplicatePackageResponse['notes']>[number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** A copied item as it is handed to a judge below: its type as stored, singular or plural, and its name in the copy. */
interface CopiedItem { type: string; name: string; body: unknown }
/** The body to store in place of the source's, and what the answer says of it. */
interface ChangedCopy { body: Record<string, unknown>; note: DuplicatePackageNote }

/**
 * What the copy changes in an item because its original stands beside it, and
 * the note that says so; `undefined` when the item is copied as it is.
 */
export function besideOriginal(item: CopiedItem): ChangedCopy | undefined {
    return withoutPublicLink(item) ?? switchedOffWebhook(item);
}

/**
 * The body of a copied form without its public link, and the note that says
 * so; `undefined` when the item is no form, or names no link.
 *
 * Only `publicLink` goes. `enabled` and `allowAnonymous` stay as authored: the
 * anonymous intake needs all three, so without the link nothing is open, and
 * giving the form a new link is the one step that opens it again.
 */
export function withoutPublicLink(item: CopiedItem): ChangedCopy | undefined {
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
 * The body of a copied webhook switched off, and the note that says so;
 * `undefined` when the item is no webhook, or already says it is off.
 *
 * Judged on the body alone, where an absent `isActive` is on (the schema's
 * default). A switch of the original in the activation ledger is not read: it
 * is kept under the original's package and switches no other package's webhook
 * (ADR-0150 D4), so the copy's own body decides whether it sends. The note
 * leaves the `url` out, which can carry a token.
 */
export function switchedOffWebhook(item: CopiedItem): ChangedCopy | undefined {
    if (pluralToSingular(item.type) !== 'webhook' || !isRecord(item.body) || item.body.isActive === false) return undefined;
    const label = item.body.label as DuplicatePackageNote['label'];
    return {
        body: { ...item.body, isActive: false },
        note: { type: item.type, name: item.name, ...(label ? { label } : {}), code: 'webhook_switched_off' },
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
