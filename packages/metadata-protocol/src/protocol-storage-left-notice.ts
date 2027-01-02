// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48252] What a delete that was asked to remove an object's data says when
 * the object's table stayed. The definition is gone by then and the delete
 * cannot be taken back, so it answers success, with this one `warning` on its
 * `advisories`: which table, in which datasource, and where it can be removed.
 *
 * Not said for a table nobody asked to drop: storage that is kept
 * (`keepData`) and an external datasource's table (ADR-0015).
 */

import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { resolveI18nLabel, type I18nLabel } from '@objectstack/spec/ui';
import { clientFacingFailureText } from './protocol-client-failures.js';
import { storageLeftUserMessage, storageLeftUserTextLocale, storagePlace } from './protocol-storage-left-notice.user-text.js';

/** The rule id of the notice: the key a client groups or suppresses it by. Stable across releases. */
export const OBJECT_STORAGE_LEFT = 'object-storage-left';

/** Where the engine says an object's records are (`ObjectQL.objectStorageOf`), read structurally and handed back to it whole. */
export interface ObjectStorage {
    readonly object: string;
    readonly table: string;
    /** Absent for the default database. */
    readonly datasource?: string;
    /** It may be in the default database instead. */
    readonly placeUnknown?: true;
}

/** What the delete door knows of the object whose table it drops, read before its row was removed. */
export interface DroppedObjectStorage {
    readonly storage?: ObjectStorage;
    /** The removed row's body: its label names the object to the person. */
    readonly definition?: unknown;
    readonly locales?: readonly (string | undefined)[];
}

/** The notice, and the operator's `error` line beside it, which carries the driver's text whole. */
export function objectStorageLeftNotice(name: string, from: DroppedObjectStorage, err: unknown): RuntimeAuthoringIssue {
    const { table = name, datasource, placeUnknown } = from.storage ?? {};
    const place = storagePlace({ datasource, placeUnknown }, 'en').replace(/"/g, "'");
    const locales = from.locales ?? [];
    const locale = storageLeftUserTextLocale(locales);
    const label = resolveI18nLabel((from.definition as { label?: I18nLabel } | undefined)?.label, locale);
    const left = `table '${table}' of object '${name}' was NOT dropped: it and its records are still in ${place}`;
    const fix = 'Drop the table in that database with a database client once it can be reached. Until then, an object '
        + 'of that name created there again is served the old records.';
    console.error(`[Protocol] The ${left}, while the delete answered success. ${fix}`, (err as Error)?.message ?? err);
    return {
        rule: OBJECT_STORAGE_LEFT,
        severity: 'warning',
        where: `object "${name}"`,
        path: '',
        message: `The ${left} (${clientFacingFailureText(err, 'the reason is in the server log')}).`,
        hint: fix,
        userMessage: storageLeftUserMessage({
            object: typeof label === 'string' && label.trim() ? label : name,
            table,
            place: storagePlace({ datasource, placeUnknown }, locale),
        }, locales),
    };
}
