// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * No TSDoc block in `rest-server.ts` may be immediately followed by another
 * TSDoc block. The earlier one would bind to nothing.
 *
 * ## What was wrong
 *
 * TSDoc binds a block to the declaration below it, and when two blocks are
 * stacked the NEARER one wins — so the earlier block documents no declaration
 * at all. This file carried three of them:
 *
 * - a paragraph describing `resolveProtocol`, parked above
 *   `resolveHostnameCached`'s own block;
 * - the exported `RestServer` class overview, with its `@example`, orphaned by
 *   the `RestEnvRegistry` interface block;
 * - the `registerSharingEndpoints` route table, orphaned by the analytics one.
 *
 * ## Why a pin, and why a STRUCTURAL one
 *
 * The stale sentence is the symptom; the position is the producer. The first
 * block above had already been corrected once, for a retired `/projects/...`
 * URL spelling that survived a rename sweep for roughly three weeks — because a
 * sweep reads the docblock OF the method it is changing, and a block bound to
 * nothing is unreachable from every declaration in the file. Correcting the
 * prose again would have left the position free to carry the next stale
 * sentence, so this pin asserts the SHAPE rather than any wording. Wording is
 * not pinned here on purpose: nothing parses these sentences, so a pin on them
 * would fail on an honest re-wrap.
 *
 * It is not cosmetic. All three blocks reached consumers: their text is emitted
 * into `dist/index.d.ts` and `dist/index.d.cts`, both of which ship inside the
 * `@objectstack/rest` tarball via `files: ["dist", ...]`.
 *
 * ## Scope, stated honestly
 *
 * - **One file.** The same shape was measured at 578 stacked pairs across 460
 *   files repo-wide, so a repo-wide assertion is a ratchet project and not this
 *   one. `packages/runtime/src/http-dispatcher.ts` alone holds 26, most of them
 *   a rich block orphaned by a one-line `Thin delegate` block, plus a field of
 *   docblocks whose methods were extracted away entirely. None of that is
 *   pinned here, and this pin's green says nothing about it.
 * - **Lexical, not a parser.** Block boundaries are found by scanning for the
 *   opening and closing block-comment delimiters as text, not by lexing
 *   TypeScript. A delimiter inside a string or regex literal reads as a real
 *   one. That direction fails
 *   LOUD (a spurious pair is reported and a human looks), which is the safe
 *   direction; the floor below covers the quiet one.
 * - **Only the stacked shape.** A block separated from the next by any code,
 *   a `//` line comment or a decorator is bound normally and is not read here.
 *
 * The floor is anti-vacuity: a scanner that silently stopped matching would
 * otherwise pass by finding nothing at all.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { REST_SERVER_REGISTRAR_FILES, type RestServerRegistrarFile } from './rest-server-registrar-files.js';

const FILE = 'rest-server.ts';
const SOURCE = readFileSync(new URL('./rest-server.ts', import.meta.url), 'utf8');
const LINES = SOURCE.split('\n');

/**
 * The file is large and every block in it is load-bearing documentation; if
 * this count ever collapses, the scan below stopped working rather than the
 * file getting tidier. Measured at 140 when this pin landed.
 */
const MIN_BLOCKS = 100;

interface Block {
    /** 1-based inclusive line numbers, as an editor reports them. */
    start: number;
    end: number;
    firstLine: string;
}

function collectBlocks(lines: string[], file: string = FILE): Block[] {
    const blocks: Block[] = [];
    for (let i = 0; i < lines.length; i++) {
        if (!lines[i].trimStart().startsWith('/**')) continue;
        let j = i;
        // A one-line block closes on its own line; otherwise walk to the close.
        if (!lines[i].trimStart().slice(3).includes('*/')) {
            while (j < lines.length && !lines[j].includes('*/')) j++;
            if (j >= lines.length) throw new Error(`${file}: unterminated TSDoc block opened at line ${i + 1}`);
        }
        blocks.push({ start: i + 1, end: j + 1, firstLine: lines[i].trim() });
        i = j;
    }
    return blocks;
}

const BLOCKS = collectBlocks(LINES);

/** True when only blank lines separate `a`'s close from `b`'s open. */
function stacked(a: Block, b: Block, lines: string[] = LINES): boolean {
    for (let n = a.end + 1; n < b.start; n++) {
        if (lines[n - 1].trim() !== '') return false;
    }
    return b.start > a.end;
}

describe('rest-server.ts docblock position', () => {
    it(`finds at least ${MIN_BLOCKS} TSDoc blocks to judge (anti-vacuity floor)`, () => {
        expect(BLOCKS.length).toBeGreaterThanOrEqual(MIN_BLOCKS);
    });

    it('binds every TSDoc block to a declaration — none is stacked above another', () => {
        const orphans = BLOCKS.slice(0, -1)
            .map((block, index) => ({ block, next: BLOCKS[index + 1] }))
            .filter(({ block, next }) => stacked(block, next))
            .map(({ block, next }) =>
                `  L${block.start}-${block.end} is followed directly by the block at L${next.start}, ` +
                `so TSDoc binds that one and L${block.start} binds to nothing.\n` +
                `    first line: ${block.firstLine}`,
            );

        expect(
            orphans.length === 0
                ? ''
                : `${orphans.length} TSDoc block(s) in ${FILE} bind to no declaration:\n${orphans.join('\n')}\n\n` +
                  `Move the block onto the declaration it describes, merge it into that ` +
                  `declaration's existing block, or delete it if the declaration is gone. ` +
                  `A block bound to nothing is invisible to a rename sweep, which reads the ` +
                  `docblock OF the method it changes — and it still ships in dist/index.d.ts.`,
        ).toBe('');
    });
});

/**
 * [#23050 slice 1] The module `registerDataActionEndpoints`' body moved to. It
 * took one of this file's blocks with it (the `ServerScopedDataRequest`
 * docblock), so it is read under the same rule rather than leaving that block
 * outside every pin. Its floor is its own measured count: the module header,
 * the moved alias's block, the host interface's and the function's.
 *
 * [#23050 slice 3] Every module on THE list of the files `RestServer`'s
 * registrars live in is read under the same rule, imported rather than spelt
 * here, so a registrar body the split moves next stays inside this pin. Each
 * floor is that module's own measured count — the batch and approval modules
 * carry three apiece (the module header, the host interface's block and the
 * function's) — and a module added to the list needs one here before it reads.
 * The case below the loop pins the sum of the floors.
 *
 * [#23050 slice 4] `sharing-routes.ts` carries eight: the module header, two
 * host interfaces' blocks and two functions' (it holds two registrars' bodies),
 * plus the three blocks that moved with the record-share body (`respondError`'s,
 * `sharingDeclaredExtra`'s and `sharingFaultMessage`'s), which `rest-server.ts`
 * therefore no longer holds (three fewer there, still far above its floor).
 *
 * [#23050 slice 5] `analytics-routes.ts` carries three, as the batch and
 * approval modules do: the module header, the host interface's block and the
 * function's. The analytics body held no TSDoc block of its own, so
 * `rest-server.ts` keeps every block it had.
 *
 * [#23050 slice 6] `security-routes.ts` carries eight: the module header, two
 * host interfaces' blocks and two functions' (it holds two registrars' bodies),
 * plus the three blocks that moved with those bodies (the explain family's
 * `respondError` and `delegableHandler` blocks, and the suggested-binding
 * family's `respondError` block), which `rest-server.ts` therefore no longer
 * holds (167 → 164 there, still far above its floor).
 *
 * [#23050 slice 7] `discovery-routes.ts` carries five: the module header, two
 * host interfaces' blocks and two functions' (it holds two registrars' bodies).
 * Neither the discovery body nor the OpenAPI body held a TSDoc block of its
 * own, so `rest-server.ts` keeps every block it had (164).
 *
 * [#23050 slice 8] `email-routes.ts` carries three, as the batch, approval and
 * analytics modules do: the module header, the host interface's block and the
 * function's. The email send body held no TSDoc block of its own, so
 * `rest-server.ts` keeps every block it had.
 *
 * [#23050 slice 9] `search-routes.ts` carries three, as the email module does:
 * the module header, the host interface's block and the function's. The global
 * search body held no TSDoc block of its own, so `rest-server.ts` keeps every
 * block it had (164).
 *
 * [#23050 slice 10] `ui-routes.ts` carries four, as `data-action-routes.ts`
 * does: the module header, the moved alias's block (`TransportScopedMetaRequest`
 * went with the UI view body, as `ServerScopedDataRequest` went with slice 1's),
 * the host interface's block and the function's. The UI view body held no TSDoc
 * block of its own, so `rest-server.ts` gives up only the alias's block
 * (164 → 163 there, still far above its floor).
 *
 * [#23050 slice 11] `form-routes.ts` carries three, as the search module does:
 * the module header, the host interface's block and the function's. The public
 * form body held no TSDoc block of its own, so `rest-server.ts` keeps every
 * block it had (163).
 *
 * [#23050 slice 12] `crud-routes.ts` carries three, as the form module does:
 * the module header, the host interface's block and the function's. The CRUD
 * body held no TSDoc block of its own, so `rest-server.ts` keeps every block it
 * had (163).
 *
 * [#23050 slice 13a] `meta-collection-routes.ts` carries five: the module
 * header, the moved alias's block (`TransportScopedMetaRequest` moved on to it
 * from `ui-routes.ts`, the `/meta` doors' envelope joining the first `/meta`
 * module), `MetaRouteScope`'s block, the host interface's block and the
 * function's. `ui-routes.ts` therefore gives up that block (4 → 3). The moved
 * `/meta` groups held no TSDoc block of their own, so `rest-server.ts` keeps
 * every block it had (163).
 *
 * [#23050 slice 13b] `meta-item-read-routes.ts` carries five: the module
 * header, the host interface's block, the function's, and the blocks of the two
 * module-level helpers only the per-item reads called, which moved with them
 * (the reference sweep's declared-refusal re-dresser and the intake reasons'
 * ETag dimension). The moved `/meta` group held no TSDoc block of its own, so
 * `rest-server.ts` gives up exactly those two (163 → 161), still far above its
 * floor.
 *
 * [#23050 slice 13c] `meta-item-write-routes.ts` carries three, as the form and
 * CRUD modules do: the module header, the host interface's block and the
 * function's. The moved per-item writes held no TSDoc block of their own and
 * took no module-level helper with them, so `rest-server.ts` keeps every block
 * it had (161).
 *
 * [#23050 slice 13d] `meta-item-history-routes.ts` carries three, as the
 * per-item writes' module does: the module header, the host interface's block
 * and the function's. The moved history family held no TSDoc block of its own
 * and took no module-level helper with it (the authoring-door refusal it calls
 * stays, exported, and only gained a paragraph in its own block), so
 * `rest-server.ts` keeps every block it had (161).
 *
 * [#23050 slice 13e] `meta-object-state-routes.ts` carries three: the module
 * header, the host interface's block and the function's. The published read
 * joined `meta-item-history-routes.ts` with two more, its own host interface's
 * block and its function's (3 → 5). Neither moved group held a TSDoc block of
 * its own or took a module-level helper with it, and the inner head's
 * per-item-registrar block was only re-worded, so `rest-server.ts` keeps every
 * block it had (161).
 */
const MOVED_FILE_FLOORS: Readonly<Record<Exclude<RestServerRegistrarFile, typeof FILE>, number>> = {
    'data-action-routes.ts': 4,
    'batch-routes.ts': 3,
    'approvals-routes.ts': 3,
    'sharing-routes.ts': 8,
    'analytics-routes.ts': 3,
    'security-routes.ts': 8,
    'discovery-routes.ts': 5,
    'email-routes.ts': 3,
    'search-routes.ts': 3,
    'ui-routes.ts': 3,
    'form-routes.ts': 3,
    'crud-routes.ts': 3,
    'meta-collection-routes.ts': 5,
    'meta-item-read-routes.ts': 5,
    'meta-item-write-routes.ts': 3,
    'meta-item-history-routes.ts': 5,
    'meta-object-state-routes.ts': 3,
    'record-page-routes.ts': 10,
    'meta-app-bundle-routes.ts': 15,
    'user-work-routes.ts': 6,
    // [#30675] The module header, the capability's, the body keys', the host
    // interface's, the two body helpers' and the function's.
    'meta-record-currency-backfill-route.ts': 7,
    // [#30237] The module header, the host interface's, the two closed
    // parameter sets', the refusal detail keys', the engine interface's, the
    // paging declaration's, the restore receipt's, the thrown-error answer's,
    // the function's, and the field-reading helper's inside it.
    'recycle-bin-routes.ts': 11,
    // [ADR-0158 U7 R1] The module header, the capability's, the body keys', the
    // host interface's, the body reader's and the function's.
    'meta-unit-code-backfill-route.ts': 6,
    // [#35402] The module header, the host interface's and its messaging
    // member's, the closed parameter set's, the two body key sets', the body
    // refusal's, the target reader's, the closed-body reader's, the classified
    // answer's, the row describer's, the function's, and the engine resolver's
    // and the gate's inside it.
    'change-owner-routes.ts': 14,
    // [#44086] The module header, the host interface's, the closed parameter set's,
    // the engine slice's, the body refusal's, the closed-body reader's, the
    // classified answer's, the row describer's, and the function's, with the gate's and
    // the engine resolver's inside it.
    'move-company-routes.ts': 11,
    // [#37770] The module header, the two closed parameter sets', the body keys',
    // the protocol reader's, the host interface's, the body reader's, the
    // answer shaper's and the function's.
    'record-lock-routes.ts': 9,
    // [#48394] The module header, the closed parameter set's, the service
    // slice's, the host interface's, the page reader's and the function's.
    'record-history-routes.ts': 6,
    // [#42690] The module header, the closed parameter set's, the host
    // interface's, the writable-type reader's and the function's.
    'meta-loose-counts-route.ts': 5,
};
const MOVED_FILES: ReadonlyArray<{ file: string; minBlocks: number }> = REST_SERVER_REGISTRAR_FILES
    .filter((file): file is Exclude<RestServerRegistrarFile, typeof FILE> => file !== FILE)
    .map((file) => ({ file, minBlocks: MOVED_FILE_FLOORS[file] }));

for (const { file, minBlocks } of MOVED_FILES) {
    describe(`${file} docblock position (moved out of ${FILE})`, () => {
        const lines = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8').split('\n');
        const blocks = collectBlocks(lines, file);

        it(`finds at least ${minBlocks} TSDoc blocks to judge (anti-vacuity floor)`, () => {
            expect(blocks.length).toBeGreaterThanOrEqual(minBlocks);
        });

        it('binds every TSDoc block to a declaration — none is stacked above another', () => {
            const orphans = blocks.slice(0, -1)
                .filter((block, index) => stacked(block, blocks[index + 1], lines))
                .map((block) => `  L${block.start}-${block.end}: ${block.firstLine}`);
            expect(orphans.join('\n')).toBe('');
        });
    });
}

describe('[#23050 slice 3] the registrar list this pin reads', () => {
    it('reads every module on it, each against its own floor — the floors\' sum is pinned', () => {
        // A module added to the list makes this re-read its numbers rather than
        // widening unnoticed: 4 + 3 + 3 = 10 blocks over the three modules.
        // [#23050 slice 4] 4 + 3 + 3 + 8 = 18 over four, length 4 → 5.
        // [#23050 slice 5] 4 + 3 + 3 + 8 + 3 = 21 over five, length 5 → 6.
        // [#23050 slice 6] 4 + 3 + 3 + 8 + 3 + 8 = 29 over six, length 6 → 7.
        // [#23050 slice 7] 4 + 3 + 3 + 8 + 3 + 8 + 5 = 34 over seven, length 7 → 8.
        // [#23050 slice 8] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 = 37 over eight, length 8 → 9.
        // [#23050 slice 9] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 = 40 over nine, length 9 → 10.
        // [#23050 slice 10] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 + 4 = 44 over ten, length 10 → 11.
        // [#23050 slice 11] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 + 4 + 3 = 47 over eleven, length 11 → 12.
        // [#23050 slice 12] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 + 4 + 3 + 3 = 50 over twelve, length 12 → 13.
        // [#23050 slice 13a] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 + 3 + 3 + 3 + 5 = 54 over
        // thirteen, length 13 → 14 (`ui-routes.ts` 4 → 3: the alias's block moved on).
        // [#23050 slice 13b] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 + 3 + 3 + 3 + 5 + 5 = 59 over
        // fourteen, length 14 → 15.
        // [#23050 slice 13c] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 + 3 + 3 + 3 + 5 + 5 + 3 = 62
        // over fifteen, length 15 → 16.
        // [#23050 slice 13d] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 + 3 + 3 + 3 + 5 + 5 + 3 + 3 = 65
        // over sixteen, length 16 → 17.
        // [#23050 slice 13e] 4 + 3 + 3 + 8 + 3 + 8 + 5 + 3 + 3 + 3 + 3 + 3 + 5 + 5 + 3 + 5 + 3 = 70
        // over seventeen, length 17 → 18 (`meta-item-history-routes.ts` 3 → 5: the
        // published read's host interface and function).
        // [#26433] The list's length is no longer pinned: the list is the authority.
        // [#27627] 70 + 10 = 80: `record-page-routes.ts`, a new registrar rather
        // than a moved slice, carries ten (the module header, the closed
        // parameter set, the relationship types, the host interface and its
        // member, five module-level helpers' blocks and the function's).
        // [#27627] 80 + 15 = 95: `meta-app-bundle-routes.ts`, a new `/meta` group,
        // carries fifteen (the module header, the closed parameter set, the
        // relationship types, the read policy, the host interface, the reach
        // interface, six module-level helpers' blocks, the function's, and the
        // two inner helpers' inside it).
        // [#30205] 95 + 6 = 101: `user-work-routes.ts`, a new registrar, carries six
        // (the module header, the host interface, the closed parameter set, the body
        // keys, the function's, and the engine resolver's inside it).
        expect(Object.keys(MOVED_FILE_FLOORS).sort())
            .toEqual(REST_SERVER_REGISTRAR_FILES.filter((file) => file !== FILE).sort());
        // [#30237] 108 + 11 = 119: `recycle-bin-routes.ts`, a new registrar.
        // [ADR-0158 U7 R1] 119 + 6 = 125: `meta-unit-code-backfill-route.ts`, a new registrar.
        // [#35402] 125 + 14 = 139: `change-owner-routes.ts`, a new registrar.
        // [#37770] 139 + 9 = 148: `record-lock-routes.ts`, a new registrar.
        // [#42690] 148 + 5 = 153: `meta-loose-counts-route.ts`, a new registrar.
        // [#44086] 153 + 11 = 164: `move-company-routes.ts`, a new registrar.
        // [#48394] 164 + 6 = 170: `record-history-routes.ts`, a new registrar.
        expect(MOVED_FILES.reduce((n, { minBlocks }) => n + minBlocks, 0)).toBe(170);
    });
});
