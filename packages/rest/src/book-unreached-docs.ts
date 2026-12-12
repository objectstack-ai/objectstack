// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { UnreachedBookDoc } from '@objectstack/spec/system';
import { logWarn } from './log.js';

/**
 * The serving-side diagnostic of a public book's reach (ADR-0046 §6.7).
 *
 * A `'public'` book's rules and a doc's own `group` placement reach only the
 * docs owned as the book is owned; any other doc enters it only where the book
 * pins its exact name. A doc a rule or a placement names but does not reach
 * keeps the audience the other books give it (`'org'` when none claims it), so
 * it is read signed in and is absent from the public book. The resolver lists
 * each such doc (`BookPlacement.unreached`); this says so once, naming the
 * environment, the book, the doc, the group and how it named the doc, with the
 * fix, so the book's author can tell a page that is missing on purpose from
 * one that is missing by accident.
 *
 * Once per `environment|book|package|doc|group|by` per process: the tree is
 * read on every navigation, and an unthrottled line would bury the first one.
 * The environment is in the key, so every environment a process serves is told
 * of its own book.
 */
const told = new Set<string>();

export function warnUnreachedBookDocs(
    environmentId: string | undefined,
    bookName: string,
    unreached: readonly UnreachedBookDoc[],
): void {
    for (const { doc, group, by } of unreached) {
        const owner = doc.packageId ? `package '${doc.packageId}'` : 'no package';
        const key = JSON.stringify([environmentId ?? null, bookName, doc.packageId ?? null, doc.name, group, by]);
        if (told.has(key)) continue;
        told.add(key);
        const where = environmentId ? `environment '${environmentId}'` : 'no named environment';
        logWarn(
            `[REST] ${where}: doc '${doc.name}' (${owner}) is not in public book '${bookName}': `
                + (by === 'include'
                    ? `group '${group}' names it by its rule`
                    : `its own \`group\` names the book's group '${group}'`)
                + ', and a public book\'s rules and placements reach only the docs owned as the book is owned. '
                + 'It is read signed in, as the other books that claim it say. To publish it in this book, pin '
                + `its exact name in the group's \`pages\`, and keep \`'...'\` there to keep the group's rule members `
                + `(a group with \`pages\` keeps its rule members only through \`'...'\`).`,
        );
    }
}
