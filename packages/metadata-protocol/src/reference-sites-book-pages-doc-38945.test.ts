// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38945] A book group's `pages` names DOCS, and the reference index now says so.
 *
 * `BookNodeSchema` declares each string of a group's `pages` a doc name (or the
 * literals `'---'` / `'...'`), but the derived index works from property NAMES
 * and `pages` is the plural of the `page` type, so it filed `book.pages` under
 * target `page`. Two consumers read that wrong answer:
 *
 *  - `findReferencesToMeta` for a doc (the "Used by" answer) missed every book
 *    that pins it by string — the panel's empty state reads "Safe to delete.";
 *  - a namespace copy's site map (`package-namespace-rename.ts`) renamed the
 *    book's pins as pages, or not at all, so the copy's book kept the source's
 *    doc names.
 *
 * The producer now declares the binding (`.meta({ xReference: 'doc' })` on
 * `BookGroupSchema.pages`, `packages/spec/src/system/book.zod.ts`), and the
 * derivation reads it in place of the naming rule. The book below mirrors
 * `examples/app-showcase/src/system/books/index.ts` (`showcase_manual`).
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { BookSchema } from '@objectstack/spec/system';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { REFERENCE_SITES } from './reference-sites.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { planNamespaceRename } from './package-namespace-rename.js';

const has = (target: string, fromType: string, property: string) =>
    (REFERENCE_SITES.byTarget.get(target) ?? []).some((s) => s.fromType === fromType && s.property === property);

/** The showcase book's spine, as `examples/app-showcase` ships it. */
const SHOWCASE_BOOK = {
    name: 'showcase_manual',
    label: 'Showcase Manual',
    groups: [
        { key: 'start', label: 'Getting Started', order: 1, pages: ['showcase_index', '...'] },
        { key: 'tour', label: 'Guided Tour', order: 2, pages: ['showcase_tour_data', 'showcase_tour_ui'] },
        { key: 'guides', label: 'Guides', order: 3, include: 'showcase_*_guide' },
    ],
};

/** Registry-backed stub, as `protocol.reference-derivation.test.ts` builds it. */
function protocolWith(items: Record<string, Array<Record<string, unknown>>>) {
    const engine: any = {
        async find() { return []; },
        async findOne(object: string, query?: EngineFindOneQueryInput) {
            assertEngineFindOnePredicate(object, query); return null;
        },
        async count() { return 0; },
        registry: {
            listItems: (type: string) => items[type] ?? [],
            getItem: () => undefined,
            getObject: () => undefined,
            isPackageDisabled: () => false,
            getPackage: () => undefined,
            registerItem: () => {},
            registerObject: () => {},
            applyNavContributions: (app: unknown) => app,
        },
    };
    return new ObjectStackProtocolImplementation(engine as never);
}

describe('[#38945] the derived index files a book group\'s `pages` under `doc`', () => {
    it('the fixture is a book the schema accepts', () => {
        expect(BookSchema.safeParse(SHOWCASE_BOOK).success).toBe(true);
    });

    it('`book.pages` is a `doc` site, and no longer a `page` site', () => {
        expect(has('doc', 'book', 'pages')).toBe(true);
        expect(has('page', 'book', 'pages')).toBe(false);
    });

    it('CONTROL: the naming rule still decides every unannotated `pages` (a translation\'s keys name pages)', () => {
        expect(has('page', 'translation', 'pages')).toBe(true);
        expect(has('doc', 'translation', 'pages')).toBe(false);
    });
});

describe('[#38945] a doc\'s "Used by" answer lists the book that pins it', () => {
    it('`showcase_index` is referenced by `showcase_manual` at `groups[].pages[]`', async () => {
        const protocol = protocolWith({ book: [SHOWCASE_BOOK] });

        const result = await protocol.findReferencesToMeta({ type: 'doc', name: 'showcase_index' });

        expect(result.references.map((r) => `${r.type}:${r.name}:${r.path}`)).toEqual([
            'book:showcase_manual:groups[].pages[]',
        ]);
    });

    it('CONTROL: a page of the same name is NOT referenced by the book', async () => {
        const protocol = protocolWith({ book: [SHOWCASE_BOOK] });

        const result = await protocol.findReferencesToMeta({ type: 'page', name: 'showcase_index' });

        expect(result.references).toEqual([]);
    });
});

describe('[#38945] a namespace copy renames a book\'s doc pins', () => {
    const plan = () => planNamespaceRename({
        sourcePackageId: 'com.example.crm',
        sourceNamespace: 'crm',
        targetNamespace: 'crm2',
        items: [
            { type: 'doc', name: 'crm_index', body: {} },
            { type: 'page', name: 'crm_home', body: {} },
            { type: 'book', name: 'crm_manual', body: {} },
            { type: 'translation', name: 'crm_zh_cn', body: {} },
        ],
        retryVerb: 'duplicate',
    });

    it('a pinned doc the copy renames follows the copy; a literal and a doc outside the package stay', () => {
        const outcome = plan().rewrite('book', 'crm_manual', {
            name: 'crm_manual',
            label: 'Manual',
            groups: [{ key: 'start', label: 'Start', pages: ['crm_index', '---', 'other_pkg_doc', { doc: 'crm_index', label: 'Again' }] }],
        });

        expect(outcome).toEqual({
            item: {
                name: 'crm2_manual',
                label: 'Manual',
                groups: [{ key: 'start', label: 'Start', pages: ['crm2_index', '---', 'other_pkg_doc', { doc: 'crm2_index', label: 'Again' }] }],
            },
        });
    });

    it('CONTROL: a translation\'s `pages` keys still follow the copied PAGES', () => {
        const outcome = plan().rewrite('translation', 'crm_zh_cn', {
            name: 'crm_zh_cn',
            pages: { crm_home: { label: '首页' }, crm_index: { label: '不是页面' } },
        });

        expect(outcome).toEqual({
            item: {
                name: 'crm2_zh_cn',
                pages: { crm2_home: { label: '首页' }, crm_index: { label: '不是页面' } },
            },
        });
    });
});
