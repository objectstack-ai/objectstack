// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { AudienceCaller, BookAudience, DocAudienceReader, ResolverDoc, UnreachedBookDoc } from '@objectstack/spec/system';
import { logWarn } from './log.js';

/**
 * The serving-side diagnostics of what a book lists (ADR-0046 §6.7), read
 * by the book-tree read so the book's author can tell a page that is missing
 * or closed on purpose from one that is missing or closed by accident.
 *
 * Two lines, one throttle:
 *
 *  - REACH ({@link warnUnreachedBookDocs}). A `'public'` book's rules and a
 *    doc's own `group` placement reach only the docs owned as the book is
 *    owned; any other doc enters it only where the book pins its exact name.
 *    A doc a rule or a placement names but does not reach is absent from the
 *    book (`BookPlacement.unreached`).
 *  - LISTED, NOT OPENED ({@link warnUnopenedBookDocs}). A doc's readers are
 *    decided by its governing books, the books of its own package and the
 *    environment's own. A book that lists a doc it does not govern is a
 *    pointer: a `'public'` book's entry is refused to anonymous readers, an
 *    `'org'` book's entry to a member outside the doc's own gate.
 *
 * Each line names the environment, the book and the doc, with the routes that
 * publish such a page ({@link PUBLISHING_ROUTES}). Once per
 * `environment|book|package|doc|kind` per process: the tree is read on every
 * navigation, and an unthrottled line would bury the first one. The
 * environment is in the key, so every environment a process serves is told
 * of its own book.
 */
const told = new Set<string>();

/** The three ways a page is published or opened, each its owner's own act. */
const PUBLISHING_ROUTES =
    'claim it with that audience from a book of its own package; for a page bound to no package, move it into a '
    + 'package you own (Studio\'s package menu) and claim it from that package\'s book; for a page of a package you '
    + 'customize, declare an override of that package\'s book in its customization package.';

function firstTime(key: unknown[]): boolean {
    const k = JSON.stringify(key);
    if (told.has(k)) return false;
    told.add(k);
    return true;
}

const ownerOf = (doc: ResolverDoc): string => (doc.packageId ? `package '${doc.packageId}'` : 'no package');
const whereOf = (environmentId: string | undefined): string =>
    environmentId ? `environment '${environmentId}'` : 'no named environment';

/**
 * The docs of `unreached` that mean `book`: all but a doc whose own `group`
 * names a group of a book owned as the doc is owned. Group keys are plain words
 * (`guides`), so two packages' books share them; such a doc is placed in its
 * own package's book, and says nothing about this one.
 */
export function meantForBook(
    unreached: readonly UnreachedBookDoc[],
    book: { name: string; _packageId?: string },
    books: readonly any[],
): readonly UnreachedBookDoc[] {
    const owner = (id: unknown): string | undefined => (typeof id === 'string' && id ? id : undefined);
    return unreached.filter(({ doc, group, by }) => by !== 'group' || !books.some((other) =>
        other && Array.isArray(other.groups)
        && !(other.name === book.name && owner(other._packageId) === owner(book._packageId))
        && owner(other._packageId) === owner(doc.packageId)
        && other.groups.some((g: any) => g?.key === group)));
}

export function warnUnreachedBookDocs(
    environmentId: string | undefined,
    bookName: string,
    unreached: readonly UnreachedBookDoc[],
): void {
    for (const { doc, group, by } of unreached) {
        if (!firstTime([environmentId ?? null, bookName, doc.packageId ?? null, doc.name, group, by])) continue;
        logWarn(
            `[REST] ${whereOf(environmentId)}: doc '${doc.name}' (${ownerOf(doc)}) is not in public book '${bookName}': `
                + (by === 'include'
                    ? `group '${group}' names it by its rule`
                    : `its own \`group\` names the book's group '${group}'`)
                + ', and a public book\'s rules and placements reach only the docs owned as the book is owned. '
                + 'It is read signed in, as the other books that claim it say. To list it in this book, pin '
                + `its exact name in the group's \`pages\`, and keep \`'...'\` there to keep the group's rule members `
                + `(a group with \`pages\` keeps its rule members only through \`'...'\`); a pin lists it without `
                + `publishing it. To publish it, ${PUBLISHING_ROUTES}`,
        );
    }
}

/** A doc a book lists in its tree whose governing books do not open it to the book's whole audience. */
export interface UnopenedBookDoc {
    doc: ResolverDoc;
    /** The book's audience the doc is not opened to. */
    audience: 'public' | 'org';
}

/**
 * The docs `book` CLAIMS (`BookPlacement.pages`) that a reader its audience
 * admits is refused, for a `'public'` book (an anonymous reader) or an
 * `'org'` book (a member holding nothing). Such a doc is one the book does
 * not govern: a book's own claim counts toward every doc it governs, so its
 * own package's docs open wherever it does. A book bound to no package
 * governs every doc, and a gated book's readers are its own choice, so
 * neither is asked. `readerFor` builds THE per-doc reader over the corpus the
 * tree was resolved from; it is called at most once, and only when the book
 * claims a doc of another owner.
 */
export function listUnopenedBookDocs(
    book: { audience?: BookAudience; _packageId?: string },
    pages: ReadonlyMap<string, readonly ResolverDoc[]>,
    readerFor: (caller: AudienceCaller) => DocAudienceReader,
): UnopenedBookDoc[] {
    const bookPackage = book._packageId || undefined;
    const audience = book.audience ?? 'org';
    if (bookPackage === undefined || (audience !== 'public' && audience !== 'org')) return [];
    const others = [...new Set([...pages.values()].flat())].filter((d) => (d.packageId || undefined) !== bookPackage);
    if (others.length === 0) return [];
    const reader = readerFor(audience === 'public'
        ? { authenticated: false }
        : { authenticated: true, permissionSets: [], systemPermissions: [] });
    return others
        .filter((doc) => !reader.doc({ name: doc.name, packageId: doc.packageId }))
        .map((doc) => ({ doc, audience }));
}

export function warnUnopenedBookDocs(
    environmentId: string | undefined,
    bookName: string,
    unopened: readonly UnopenedBookDoc[],
): void {
    for (const { doc, audience } of unopened) {
        if (!firstTime([environmentId ?? null, bookName, doc.packageId ?? null, doc.name, 'unopened', audience])) continue;
        const refused = audience === 'public'
            ? 'an anonymous reader is refused it, and signed-in members read it as its governing books say'
            : 'a member outside its governing books\' gate is refused it';
        logWarn(
            `[REST] ${whereOf(environmentId)}: doc '${doc.name}' (${ownerOf(doc)}) is listed in ${audience} book `
                + `'${bookName}' but not opened by it: a doc's readers are decided by its governing books, the books `
                + 'of its own package and the environment\'s own, and this book is not one of them, so '
                + `${refused}. To open it to this book's readers, ${PUBLISHING_ROUTES}`,
        );
    }
}
