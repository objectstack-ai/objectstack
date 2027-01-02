// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#16337] Every server-built `findData` literal in `rest-server.ts` speaks the
 * CANONICAL QueryAST — the pin for the consumer half of #16066.
 *
 * ⭐ [#16638] The census is now keyed to the PACKAGE's server-built query
 * surface rather than to one file. `import-runner.ts` carried three more of
 * these literals and they hid the same way the fourth one did: they were the
 * argument to a `findArgsBase(query: any)` helper, so nothing type-checked them
 * and `$filter` / `$top` cost no diagnostic. A pin keyed to ONE file cannot
 * close a class that lives in a package, so §1 now runs per file, from a table
 * that a new file is added to instead of a new test.
 *
 * ⚠️ The two files get DIFFERENT census rules, and the difference is not
 * cosmetic. `rest-server.ts` is the HTTP door: it parses `filter` / `top` /
 * `skip` / `sort` / `select` off the caller's own querystring, so a wire
 * spelling outside a server-built `query:` literal is legitimate there.
 * `import-runner.ts` has NO door — every query in it is server-built — so the
 * wire dialect has nowhere legitimate to stand anywhere in the file, and its
 * census says exactly that. That whole-file rule is the one that would have
 * caught these three: they were never in a `query:` slot to begin with.
 *
 * ## What this file is pinning, and why a type-check alone cannot
 *
 * #15866 typed 22 protocol-dispatch sites in `rest-server.ts` against their
 * declared spec contracts. Three `findData` literals could not join, because
 * they built their `query` in the UNDECLARED wire dialect (`$filter`, `$top`,
 * `$skip`, `$orderby`, `$expand`, `filters`, `select`, `sort`), so they were
 * routed through a `wireDialectQuery` helper that cast the slot. #16337
 * rewrote all of them as QueryAST and retired the helper.
 *
 * ⛔ A type-level check cannot hold that ground on its own, and that is the
 * whole reason this file reads SOURCE. The erasure it replaces was a cast, and
 * a cast compiles: re-introducing `wireDialectQuery`, writing `as any`, or
 * routing one more literal through an `any`-typed protocol handle each leaves
 * `tsc --noEmit` at exit 0. §1 is therefore the load-bearing section, and §2 is
 * the type-level half that says the canonical shapes are the ones the contract
 * actually declares.
 *
 * ⭐ [#16066] §2 moved when the SPEC half of this pair landed. The transport
 * spelling is declared now — `QueryTransportParamsSchema` plus the alias table
 * in `@objectstack/spec/data`, with `FindDataRequest['query']` declaring the
 * AST or that spelling as its input and the AST as its output — so §2 no longer
 * asserts that `$filter` / `$top` / `filters` are refused. It asserts the
 * BOUNDARY of the widening instead: the spellings the table names assign, and
 * a `$` name it does not (`$sort`) still does not. ⚠️ §1 is untouched by that
 * and must stay untouched: what `rest-server.ts` and `import-runner.ts` are
 * allowed to BUILD is a separate question from what the contract admits, and
 * the answer is still the canonical AST — a server-built literal has no wire to
 * arrive from.
 *
 * ⚠️ The FOURTH literal is the reason §1 is phrased over the whole file rather
 * than over three named sites. `loadImportJob` built `{ $filter, $top }` and
 * handed it to a `p: any` handle — type-checked by nothing, named by no card,
 * and invisible to any pin keyed to the three known sites. A guard that closes
 * the CLASS finds it; a guard that enumerates instances does not.
 *
 * ## §3 is the equivalence receipt
 *
 * The rewrite is a spelling change and that is a claim, so it is measured:
 * every before/after pair is driven through the REAL
 * `ObjectStackProtocolImplementation` normalizer and the option bags it hands
 * `engine.find` are asserted EQUAL. `RPC_QUERY_ALIAS_SLOTS` is what makes them
 * equal (an alias folds onto its canonical key with the value moved verbatim);
 * if that table ever stops making them equal, this section is where it is
 * reported rather than in production.
 *
 * ⛔ What §3 is NOT: a claim that either dialect is SERVED. Equality is the
 * assertion; the verdict on either side is the ingress's.
 *
 * [#21180] The public picker's pair and its refusal CONTROL left with the
 * route: ruling E on #21079 deleted the anonymous lookup picker, so there is
 * no door left that builds that literal. The property the control also held —
 * the ingress still REFUSES an array of `{ field, operator, value }` condition
 * objects with `400 INVALID_FILTER` — is a property of the normalizer, and the
 * metadata-protocol package's own malformed-filter suite pins it directly.
 */

import { describe, it, expect, vi } from 'vitest';
// Pays `@objectstack/objectql`'s first load at collection, never inside a clocked case
// (the route modules import it lazily).
import '@objectstack/objectql';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { FindDataRequest } from '@objectstack/spec/api';
import { RestServer } from './rest-server.js';
import { REST_SERVER_REGISTRAR_FILES, type RestServerRegistrarFile } from './rest-server-registrar-files.js';
import type { ImportProtocolLike } from '@objectstack/core';

const HERE = dirname(fileURLToPath(import.meta.url));
const sourceOf = (file: string) => readFileSync(resolve(HERE, file), 'utf8');

// [#23050 slice 3] Every file on THE list of the files `RestServer`'s
// registrars live in, imported rather than spelt here, so a registrar body the
// split moves next stays inside this census.
const REGISTRAR_SOURCES = new Map<string, string>(REST_SERVER_REGISTRAR_FILES.map((file) => [file, sourceOf(file)]));
// [#23050 slice 1] `RestServer#registerDataActionEndpoints`' body — the
// import-job read, the import-job listing and the export chunk loop — moved to
// its own module. Its literals are the same server-built literals, so the
// census follows them there rather than losing them.
const DATA_ACTION_ROUTES = REGISTRAR_SOURCES.get('data-action-routes.ts')!;
// [#20919] The runner moved to `@objectstack/core`, beside `bulkWrite`.
const IMPORT_RUNNER = readFileSync(resolve(HERE, '../../core/src/utils/import-runner.ts'), 'utf8');
// [#44963] The import of documents with their lines, which reads through the runner's envelope.
const IMPORT_DOCUMENTS = readFileSync(resolve(HERE, '../../core/src/utils/import-documents.ts'), 'utf8');

interface CensusEntry {
    /** File name, relative to this test — the census reads package sources only. */
    file: string;
    source: string;
    /**
     * Floor on the number of `query:` slots the file must still have. A file
     * whose slots stopped matching would make every §1 assertion vacuously
     * true, so each entry states what it expects to find.
     */
    minQuerySlots: number;
    /**
     * Does a wire spelling have anywhere legitimate to stand in this file?
     * `true` = no door, so the census covers the WHOLE file rather than only
     * its `query:` literals (see the header note).
     */
    noDoor: boolean;
}

/**
 * [#23050 slice 3] Each registrar file's floor, its own measured `querySlots`
 * count: a file the split adds to the list needs a floor here before this
 * census reads it. The §1 controls pin the census's sum
 * over it (4 = 1 + 3 + 0 + 0; the batch and approval bodies build no `query:`
 * literal).
 *
 * [#23050 slice 4] 4 = 1 + 3 + 0 + 0 + 0: the two record-sharing bodies
 * (`sharing-routes.ts`) build no `query:` literal either — the rule list hands
 * `listRules` an `object` / `activeOnly` pair read off `req.query`, never a
 * `query:` slot.
 *
 * [#23050 slice 5] 4 = 1 + 3 + 0 + 0 + 0 + 0: the analytics dataset body
 * (`analytics-routes.ts`) builds no `query:` literal either — it hands
 * `queryDataset` the caller's own `selection`, never a `query:` slot.
 *
 * [#23050 slice 6] 4 = 1 + 3 + 0 + 0 + 0 + 0 + 0: the two security bodies
 * (`security-routes.ts`) build no `query:` literal either — the explain doors
 * hand the security service a parsed explain request, and the suggestion list
 * a `status` / `packageId` pair read off `req.query`, never a `query:` slot.
 *
 * [#23050 slice 7] 4 = 1 + 3 + 0 + 0 + 0 + 0 + 0 + 0: the discovery and
 * OpenAPI bodies (`discovery-routes.ts`) build no `query:` literal either —
 * they read the protocol's discovery document and its `getMetaItems` listings
 * by `type`, never through a `query:` slot.
 *
 * [#23050 slice 8] 4 = 1 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0: the email send body
 * (`email-routes.ts`) builds no `query:` literal either — it hands the email
 * service the caller's own JSON body, never a `query:` slot.
 *
 * [#23050 slice 9] 4 = 1 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0: the global search
 * body (`search-routes.ts`) builds no `query:` literal either — it hands
 * `searchAll` a `q` / `objects` / `limit` / `perObject` request read off
 * `req.query`, never a `query:` slot.
 *
 * [#23050 slice 10] 4 = 1 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0: the UI view
 * body (`ui-routes.ts`) builds no `query:` literal either — it hands
 * `getUiView` an `{ object, type }` request read off the path, never a
 * `query:` slot.
 *
 * [#23050 slice 11] 4 = 1 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0: the
 * public form doors (`form-routes.ts`) build no `query:` literal either — they
 * list the environment's views and objects by `type` and insert through
 * `createData`, never through a `query:` slot.
 *
 * [#23050 slice 12] 4 = 0 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 1, a
 * MOVE: `rest-server.ts`' one slot, the list door's caller-supplied
 * `query: req.query`, left with `registerCrudEndpoints`' body for
 * `crud-routes.ts` (the QueryAST door's `query` is a shorthand member, which
 * `querySlots` does not read, as before). Each floor equals its file's
 * measured count, so `rest-server.ts`' goes 1 → 0 and the moved slot keeps
 * its floor of 1 there.
 *
 * [#23050 slice 13a] 4 = 0 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 1 + 0,
 * unchanged: the first three `/meta` groups (`meta-collection-routes.ts`) build
 * no `query:` slot. The per-type list's one `query` key sits mid-line in the
 * list chain's options literal, which `querySlots` (a line-initial `query:`)
 * does not read, as before the move, so the moved module's floor is 0.
 *
 * [#23050 slice 13b] 4 = 0 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 1 + 0 + 0,
 * unchanged: the per-item reads (`meta-item-read-routes.ts`) build no `query:`
 * slot either, so the moved module's floor is 0.
 *
 * [#23050 slice 13c] 4 = 0 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 1 + 0 + 0 + 0,
 * unchanged: the per-item writes (`meta-item-write-routes.ts`) build no `query:`
 * slot either. The item save's one `query` key sits mid-line in the argument of
 * its request mapping (`metaSaveRequestOptions`), which `querySlots` (a
 * line-initial `query:`) does not read, as before the move, so the moved
 * module's floor is 0.
 *
 * [#23050 slice 13d] 4 = 0 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 1 + 0 + 0 + 0 + 0,
 * unchanged: the history family (`meta-item-history-routes.ts`) builds no
 * `query:` slot either, so the moved module's floor is 0.
 *
 * [#23050 slice 13e] 4 = 0 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 1 + 0 + 0 + 0 + 0 + 0,
 * unchanged: neither the object state-machine read (`meta-object-state-routes.ts`)
 * nor the published read (now in `meta-item-history-routes.ts`) builds a `query:`
 * slot, so the new module's floor is 0 and the history module's stays 0.
 *
 * [#27627] 5 = 0 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 1 + 0 + 0 + 0 + 0 + 0 + 1:
 * the record page (`record-page-routes.ts`) builds one `query:` slot, the
 * related list read, so the new module's floor is 1.
 *
 * [#27627] 5, unchanged: the app metadata bundle (`meta-app-bundle-routes.ts`)
 * reads metadata only and builds no `query:` slot, so the new module's floor
 * is 0.
 *
 * [#28470] 6 = 0 + 3 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 1 + 0 + 0 + 0 + 0 + 0 + 2 + 0:
 * the record page's stream reads (the discussion, its reactions, the activity
 * and the attachments) go through one server-built slot (`readStream`), so the
 * module's floor is 2.
 *
 * [#30205] 6, unchanged: a user's assigned work (`user-work-routes.ts`) hands
 * the engine no `query:` slot of its own (the counts and reads are built in
 * `@objectstack/core`), so the new module's floor is 0.
 *
 * [#35402] 6, unchanged: the Change Owner doors (`change-owner-routes.ts`)
 * hand the engine no `query:` slot (each row's by-id update is built in
 * `@objectstack/core`'s `changeRecordsOwner`), so the new module's floor is 0.
 *
 * [#47112] `data-action-routes.ts` measures 5: the caller's own import job, by
 * id and in the history, is read by a literal of its own.
 */
const REGISTRAR_QUERY_SLOT_FLOORS: Readonly<Record<RestServerRegistrarFile, number>> = {
    'rest-server.ts': 0,
    'data-action-routes.ts': 5,
    'batch-routes.ts': 0,
    'approvals-routes.ts': 0,
    'sharing-routes.ts': 0,
    'analytics-routes.ts': 0,
    'security-routes.ts': 0,
    'discovery-routes.ts': 0,
    'email-routes.ts': 0,
    'search-routes.ts': 0,
    'ui-routes.ts': 0,
    'form-routes.ts': 0,
    'crud-routes.ts': 1,
    'meta-collection-routes.ts': 0,
    'meta-item-read-routes.ts': 0,
    'meta-item-write-routes.ts': 0,
    'meta-item-history-routes.ts': 0,
    'meta-object-state-routes.ts': 0,
    'record-page-routes.ts': 2,
    'meta-app-bundle-routes.ts': 0,
    'user-work-routes.ts': 0,
    // [#30675] The record-currency code backfill door: no slot (the walk's
    // queries are `@objectstack/objectql`'s, built inside the function it calls).
    'meta-record-currency-backfill-route.ts': 0,
    // [#30237] The recycle-bin doors: no slot (the listing's read is built
    // inside `@objectstack/objectql`'s `listRecycleBin`).
    'recycle-bin-routes.ts': 0,
    // [ADR-0158 U7 R1] The unit code backfill door, the record-currency one's
    // twin: no slot (the walk's queries are built inside `backfillUnitCodes`).
    'meta-unit-code-backfill-route.ts': 0,
    // [#35402] The Change Owner doors: no slot (the by-id updates are built
    // inside `@objectstack/core`'s `changeRecordOwner` / `changeRecordsOwner`).
    'change-owner-routes.ts': 0,
    // [#44086] The company doors: no slot (the reads and the by-id updates are
    // built in `@objectstack/core`'s `move-record-company.ts`).
    'move-company-routes.ts': 0,
    // [#37770] The record lock read's doors: no slot (the readability read is
    // built inside `@objectstack/objectql`'s `getRecordLock` / `getRecordLocks`).
    'record-lock-routes.ts': 0,
    // [#48394] The record history read: no slot (the ledger query is built in
    // `@objectstack/plugin-audit`'s `record-history.ts`).
    'record-history-routes.ts': 0,
    // [#42690] The loose-item counts read: no slot (it takes no query, and hands
    // the metadata list chain an empty one).
    'meta-loose-counts-route.ts': 0,
};

const CENSUS: CensusEntry[] = [
    // [#21180] 5 -> 4: the anonymous lookup picker's `pickerRequest` literal
    // left with its route. Re-derived with `querySlots` itself: 5 slots on the
    // tree before the deletion, 4 after (`req.query`, the import-job read and
    // the two remaining server-built literals). The floor equals the measured
    // count, so a slot that stops matching reds here as before.
    //
    // [#23050 slice 1] 4 -> 1 + 3, a MOVE: the import-job read and the two
    // server-built literals left with the data-action body for
    // `data-action-routes.ts`, which is censused below under the same rule (it
    // parses `filter` / `orderby` off the caller's querystring too, so it is a
    // door). Re-derived with `querySlots`: 1 slot left here (`req.query`), 3
    // there, the same 4 in all. Each floor equals its file's measured count.
    //
    // [#23050 slice 3] The registrar files are read off the list, each with its
    // floor from `REGISTRAR_QUERY_SLOT_FLOORS` above.
    ...REST_SERVER_REGISTRAR_FILES.map((file): CensusEntry => ({
        file, source: REGISTRAR_SOURCES.get(file)!, minQuerySlots: REGISTRAR_QUERY_SLOT_FLOORS[file], noDoor: false,
    })),
    { file: 'import-runner.ts', source: IMPORT_RUNNER, minQuerySlots: 3, noDoor: true },
    { file: 'import-documents.ts', source: IMPORT_DOCUMENTS, minQuerySlots: 2, noDoor: true },
];

// ---------------------------------------------------------------------------
// §1 The source census — the section that reds on a re-introduced erasure
// ---------------------------------------------------------------------------

/**
 * The undeclared spellings `@objectstack/metadata-protocol`'s normalizer folds
 * onto a canonical QueryAST key. `RPC_QUERY_ALIAS_SLOTS` (the spec's own table)
 * declares the bare ones; `WIRE_QUERY_ALIAS_SLOTS` / `WIRE_DOLLAR_ALIASES` add
 * the wire-only ones. ⛔ Not a copy of either table for the door to consult —
 * it is the list of spellings a SERVER-BUILT literal must not use, and the two
 * tables stay the authority on what a CALLER may send.
 */
const WIRE_DIALECT_KEYS = [
    '$filter', '$top', '$skip', '$orderby', '$select', '$expand', '$search', '$searchFields', '$count',
    'filters', 'filter', 'select', 'sort', 'skip', 'top', 'populate',
] as const;

/** Every `query:` slot in one file, as `{ line, text }` (1-based lines). */
function querySlots(source: string): { line: number; text: string }[] {
    return source.split('\n')
        .map((text, i) => ({ line: i + 1, text }))
        .filter(({ text }) => /^\s*query:\s/.test(text));
}

/**
 * The ONE `query:` slot in this file that is allowed to carry the wire dialect,
 * and the reason: `GET /data/:object` forwards the CALLER's own querystring
 * bag. That is caller input, not a server-built literal — the wire dialect is
 * exactly what the door exists to accept, and declaring those aliases is
 * #16066's spec half.
 */
const CALLER_SUPPLIED_SLOT = 'query: req.query,';

/**
 * [#44286] The ONE wire spelling allowed INSIDE a server-built literal: the
 * export's `filter` text that holds no filter (`null`, `0`, `""`). It is the
 * caller's own text and not a condition the server built, handed on under the
 * name the caller wrote so the list door's rule refuses it and says so. Matched
 * as this whole expression, once: any other `filter:` key stays an offender.
 */
const CALLER_FILTER_TEXT = '? { filter: unusableFilterText }';

/** The wire-dialect keys a server-built literal's body spells, {@link CALLER_FILTER_TEXT} aside. */
function wireAliasesIn(body: string): string[] {
    const serverBuilt = body.replace(CALLER_FILTER_TEXT, '?');
    // Key POSITION only: `where: filter` names a local called `filter` and is
    // not a `filter:` key. The escape covers `$`.
    return WIRE_DIALECT_KEYS.filter((key) =>
        new RegExp(`(^|[\\s{,])${key.replace('$', '\\$')}\\s*:`, 'm').test(serverBuilt));
}

/**
 * The body of a server-built `query:` object literal, from its opening brace to
 * the line that closes it at the same indentation. Read from source so a slot
 * added later is covered without editing this file.
 */
function slotBody(source: string, line: number): string {
    const lines = source.split('\n');
    const open = lines[line - 1];
    const indent = (open.match(/^\s*/) ?? [''])[0];
    if (/^\s*query:\s*\{.*\},?\s*$/.test(open)) return open;
    const out = [open];
    for (let i = line; i < lines.length; i++) {
        out.push(lines[i]);
        if (lines[i] === `${indent}},` || lines[i] === `${indent}}`) return out.join('\n');
    }
    throw new Error(`unterminated query literal at line ${line}`);
}

/**
 * [#16638] Comment-ONLY lines, dropped. Deliberately conservative: a trailing
 * comment after code survives, so the whole-file scan below can only ever
 * over-report (a loud failure someone fixes), never under-report (a silent
 * pass). A string-aware stripper would be the alternative and it is the
 * unsafe one here — `replace(/[`"']/g, '')` in `import-runner.ts` opens a
 * quote state that no simple tokenizer closes, and everything after it would
 * stop being scanned at all.
 */
function withoutCommentLines(source: string): string {
    return source
        .split('\n')
        .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line))
        .join('\n');
}

/**
 * Wire-dialect keys in OBJECT-LITERAL KEY position anywhere in a source — the
 * class-closing half. The preceding `{` or `,` is what separates a key from a
 * type annotation: `const filter: Record<string, any>` is preceded by `const`
 * and is not a key, while `{ $filter: …` and a key on its own line after a
 * trailing comma both are.
 */
function wireKeysAnywhere(source: string): string[] {
    const text = withoutCommentLines(source);
    const found: string[] = [];
    for (const key of WIRE_DIALECT_KEYS) {
        const asKey = new RegExp(`([{,])\\s*${key.replace('$', '\\$')}\\s*:`);
        if (asKey.test(text)) found.push(key);
    }
    return found;
}

for (const { file, source, minQuerySlots, noDoor } of CENSUS) {
    describe(`[#16337][#16638] §1 no server-built \`query\` slot in ${file} is erased or wire-spelled`, () => {
        it('the `wireDialectQuery` helper is gone — no declaration, no call', () => {
            // The retirement note in the file's prose may NAME the helper; what may
            // not survive is a declaration or a call. Both spellings are checked so
            // "it is mentioned in a comment" cannot be mistaken for either.
            expect(source).not.toMatch(/(?:const|function)\s+wireDialectQuery\b/);
            expect(source).not.toMatch(/wireDialectQuery\s*\(/);
        });

        it('every `query:` slot is an inline object literal or the caller-supplied bag — never a call or a cast', () => {
            const slots = querySlots(source);
            // A control on the census itself: a file whose slots stopped matching
            // would make every assertion below vacuously true.
            expect(slots.length).toBeGreaterThanOrEqual(minQuerySlots);

            const offenders = slots.filter(({ text }) => {
                const value = text.trim();
                if (value === CALLER_SUPPLIED_SLOT) return false;
                return !/^query:\s*\{/.test(value);
            });
            expect(
                offenders.map((o) => `line ${o.line}: ${o.text.trim()}`),
                'a `query` slot that is not an inline object literal is the erasure #16337 retired',
            ).toEqual([]);
        });

        it('no server-built `query` literal carries an `as` cast', () => {
            const cast = querySlots(source)
                .filter(({ text }) => text.trim() !== CALLER_SUPPLIED_SLOT)
                .filter(({ line }) => /\bas\s+(any|unknown|FindDataRequest)\b/.test(slotBody(source, line)));
            expect(cast.map((c) => `line ${c.line}`)).toEqual([]);
        });

        it('no server-built `query` literal spells a wire alias', () => {
            const found: string[] = [];
            for (const { line, text } of querySlots(source)) {
                if (text.trim() === CALLER_SUPPLIED_SLOT) continue;
                for (const key of wireAliasesIn(slotBody(source, line))) found.push(`line ${line}: ${key}`);
            }
            expect(found, 'a server-built literal must speak the declared QueryAST, not the wire dialect').toEqual([]);
        });

        it.skipIf(!noDoor)('has no door, so NO wire spelling stands anywhere in the file', () => {
            // ⭐ [#16638] The rule the `query:` census structurally could not
            // reach. This file's three literals were arguments to a helper, not
            // `query:` slots — a guard that enumerates slots does not find
            // them; a guard that closes the class does.
            expect(
                wireKeysAnywhere(source),
                'every query in this file is server-built, so a wire alias has nowhere legitimate to stand',
            ).toEqual([]);
        });
    });
}

describe('[#16638] §1 CONTROLS on the census instrument itself', () => {
    it('the whole-file detector fires on a wire spelling, in every position it must', () => {
        // Without this the empty result above is equally consistent with a
        // detector that matches nothing.
        expect(wireKeysAnywhere('const a = { $filter: { id: 1 } };')).toEqual(['$filter']);
        expect(wireKeysAnywhere('const a = { where: 1,\n  $top: 2 };')).toEqual(['$top']);
        expect(wireKeysAnywhere('const a = { select: [] };')).toEqual(['select']);
    });

    it('[#44286] the caller-text exception covers that one expression, and the text is the caller\'s own', () => {
        const slot = querySlots(DATA_ACTION_ROUTES)
            .map(({ line }) => slotBody(DATA_ACTION_ROUTES, line))
            .filter((body) => body.includes(CALLER_FILTER_TEXT));
        expect(slot, 'the exception still has its one site').toHaveLength(1);
        expect(wireAliasesIn(slot[0])).toEqual([]);

        // Any other `filter:` stays red, beside the exception or in its place.
        expect(wireAliasesIn(slot[0].replace('limit: take,', 'limit: take, filter: { a: 1 },'))).toEqual(['filter']);
        expect(wireAliasesIn(slot[0].replace('limit: take,', `...(x ${CALLER_FILTER_TEXT} : {}),`))).toEqual(['filter']);
        expect(wireAliasesIn('query: { object: o, ...(x ? { filter: built } : {}) },')).toEqual(['filter']);
        expect(wireAliasesIn('query: { object: o, ...(x ? { filter: unusableFilterText, top: 1 } : {}) },')).toEqual(['filter', 'top']);

        // Nothing but the caller's querystring value is ever put in it.
        const assigned = [...DATA_ACTION_ROUTES.matchAll(/\bunusableFilterText(?:: any)? = ([^;]+);/g)].map(([, value]) => value);
        expect(assigned).toEqual(['undefined', 'q.filter']);
    });

    it('the whole-file detector does NOT fire on a type annotation or a value reference', () => {
        // The two shapes `import-runner.ts` actually contains.
        expect(wireKeysAnywhere('const filter: Record<string, any> = {};')).toEqual([]);
        expect(wireKeysAnywhere('const a = { where: filter, limit: 2 };')).toEqual([]);
    });

    it('[#23050 slice 3] censuses every file on the registrar list — the slot sum is pinned', () => {
        // A module added to the list makes this re-read its number rather than
        // widening unnoticed. [#23050 slice 4] Length 4 → 5, the sum unchanged.
        // [#23050 slice 5] Length 5 → 6, the sum unchanged.
        // [#23050 slice 6] Length 6 → 7, the sum unchanged.
        // [#23050 slice 7] Length 7 → 8, the sum unchanged.
        // [#23050 slice 8] Length 8 → 9, the sum unchanged.
        // [#23050 slice 9] Length 9 → 10, the sum unchanged.
        // [#23050 slice 10] Length 10 → 11, the sum unchanged.
        // [#23050 slice 11] Length 11 → 12, the sum unchanged.
        // [#23050 slice 12] Length 12 → 13, the sum unchanged (its one slot moved
        // from `rest-server.ts` to `crud-routes.ts`).
        // [#23050 slice 13a] Length 13 → 14, the sum unchanged (the moved `/meta`
        // groups carry no slot).
        // [#23050 slice 13b] Length 14 → 15, the sum unchanged (the per-item reads
        // carry no slot).
        // [#23050 slice 13c] Length 15 → 16, the sum unchanged (the per-item writes
        // carry no slot).
        // [#23050 slice 13d] Length 16 → 17, the sum unchanged (the history family
        // carries no slot).
        // [#23050 slice 13e] Length 17 → 18, the sum unchanged (neither the object
        // state-machine read nor the published read carries a slot).
        // [#26433] The list's length is no longer pinned: the list is the authority.
        // [#27627] The sum 4 → 5: the record page's related list read.
        // [#27627] The sum unchanged by the app metadata bundle (no slot).
        // [#28470] The sum 5 → 6: the record page's stream reads (`readStream`).
        // [#30675] The sum unchanged by the record-currency code backfill (no slot).
        // [#30237] The sum unchanged by the recycle-bin doors (no slot).
        // [#35402] The sum unchanged by the Change Owner doors (no slot).
        // [#42690] The sum unchanged by the loose-item counts read (no slot).
        // [#44861] The sum 6 → 7: the import undo's existence read of an unconfirmed record.
        // [#47112] The sum 7 → 9: the caller's own import job, by id and in the history.
        expect(Object.keys(REGISTRAR_QUERY_SLOT_FLOORS).sort()).toEqual([...REST_SERVER_REGISTRAR_FILES].sort());
        expect(CENSUS.filter(({ file }) => REGISTRAR_SOURCES.has(file)).map(({ file }) => file))
            .toEqual([...REST_SERVER_REGISTRAR_FILES]);
        expect([...REGISTRAR_SOURCES.values()].reduce((n, source) => n + querySlots(source).length, 0)).toBe(9);
    });

    it('dropping comment lines leaves the code that is being censused', () => {
        // The stripper is the one step that could silently empty the input.
        const stripped = withoutCommentLines(IMPORT_RUNNER);
        expect(stripped).toContain('const findArgsBase = (request: FindDataRequest) => importReadRequest(request, ');
        expect(stripped.split('\n').length).toBeGreaterThan(400);
        // And it really does drop prose: the header of the helper names the
        // retired spellings, and that prose must not be censused.
        expect(IMPORT_RUNNER).toContain('`$filter` / `$top` wire spellings cost no diagnostic');
        expect(stripped).not.toContain('wire spellings cost no diagnostic');
    });
});

describe('[#16337] §1 the two sites rest-server.ts named are canonical, by name', () => {
    it('names them', () => {
        // Belt to §1's braces: the class-wide assertions above would still pass
        // over a file that had lost these literals entirely. [#21180] There
        // were three; the public picker's literal left with its route.
        // [#23050 slice 1] Both moved, unedited, with the data-action body; they
        // are named where they now live.
        expect(DATA_ACTION_ROUTES).toContain("orderBy: [{ field: 'created_at', order: 'desc' }],");
        expect(DATA_ACTION_ROUTES).toMatch(/expand: Object\.fromEntries\(/);
    });
});

describe('[#16638] §1 the three sites import-runner.ts names are canonical, and the helper still types them', () => {
    it('the three literals are there, canonical, and carry the required `object`', () => {
        // [#33523] The reference lookup's `where` also carries the row's master scope (canonical keys only).
        expect(IMPORT_RUNNER).toContain('query: { object: referenceObject, where: { [f]: display, ...(scope ?? {}) }, limit: 2 },');
        // [#41614] The match lookup's filter and its limit of 2 are built by the
        // shared match rule (`match-key.ts#findExisting`), which hands them to
        // this file's reader; the literal here stays canonical.
        expect(IMPORT_RUNNER).toContain('query: { object: objectName, where, limit },');
        expect(IMPORT_RUNNER).toContain('query: { object: objectName, where: { id: { $in: ids } }, limit: ids.length },');
    });

    it('the envelope helper is compiled against the declared contract, not `any`', () => {
        // ⭐ The erasure vehicle this card retired. The whole-file rule above is
        // what actually holds the ground — reverting this signature alone
        // changes no spelling — but naming it here says which line is load
        // bearing, and the second assertion closes the vector class-wide.
        expect(IMPORT_RUNNER).toMatch(/export const importReadRequest = \(\s*request: FindDataRequest,/);
        const erased = withoutCommentLines(IMPORT_RUNNER).match(ERASED_PARAM) ?? [];
        expect(erased, 'a query-carrying parameter typed as any puts every literal handed to it back outside the compiler').toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// §1b [#16952] The EXPORTED extension point — the erasure the detector missed
// ---------------------------------------------------------------------------

/**
 * ⭐ [#16952] `args` joined `query` / `request` here because the erasure that
 * survived #16638 was spelled with it: `ImportProtocolLike`'s three required
 * members were `findData(args: any)` / `createData(args: any)` /
 * `updateData(args: any)`, so the detector above swept the whole file and
 * reported nothing while the EXPORTED extension point declared no dialect at
 * all. A detector that enumerates parameter names it has already seen closes
 * yesterday's instance; the name an implementor actually writes is `args`.
 */
const ERASED_PARAM = /\(\s*(?:args|query|request)\s*:\s*any\b/g;

describe('[#16952] §1b the exported `ImportProtocolLike` declares what it is handed', () => {
    it('no required member takes `any` — the three that did are named', () => {
        // Source-read rather than type-read on purpose: §2 below cannot tell a
        // reverted signature from a declared one that happens to admit
        // everything, and `any` admits everything.
        expect(IMPORT_RUNNER).toContain('findData(args: ImportProtocolRequest<FindDataRequest>): Promise<any>;');
        expect(IMPORT_RUNNER).toContain('createData(args: ImportProtocolRequest<CreateDataRequest>): Promise<any>;');
        expect(IMPORT_RUNNER).toContain('updateData(args: ImportProtocolRequest<UpdateDataRequest>): Promise<any>;');
    });

    it('the envelope is declared ONCE and every member of the interface uses it', () => {
        // The interface used to spell `{ context?: any; environmentId?: string }`
        // inline on each of its already-typed members. One declaration is the
        // point of this card; three copies of it would be the same defect a
        // level down.
        expect(IMPORT_RUNNER).toMatch(/export type ImportProtocolRequest<R> = R & \{ context\?: any; environmentId\?: string \};/);
        const inlineEnvelopes = IMPORT_RUNNER.match(/context\?: any; environmentId\?: string/g) ?? [];
        expect(inlineEnvelopes, 'the envelope is declared once, not re-spelled per member').toHaveLength(1);
    });

    it('CONTROL: the erasure detector fires on the exact spelling this card removed', () => {
        // Without this the empty result above is equally consistent with a
        // detector that never matches `args` at all — which is precisely how
        // the erasure survived the previous card.
        expect('  findData(args: any): Promise<any>;'.match(ERASED_PARAM)).toHaveLength(1);
        expect('const findArgsBase = (request: any) => ({'.match(ERASED_PARAM)).toHaveLength(1);
        // …and does NOT fire on the declared form, so a green is a green.
        expect('  findData(args: ImportProtocolRequest<FindDataRequest>): Promise<any>;'.match(ERASED_PARAM)).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// §2 The type-level half — what the declared contract actually admits
// ---------------------------------------------------------------------------

type Query = NonNullable<FindDataRequest['query']>;

describe('[#16337] §2 the declared `FindDataRequest[\'query\']` contract', () => {
    it('admits the canonical AST and the declared transport spelling, and refuses what the table does not name (compile-time)', () => {
        const canonical: Query = {
            object: 'sys_import_job',
            where: { status: 'queued' },
            orderBy: [{ field: 'created_at', order: 'desc' }],
            limit: 50,
            offset: 0,
            fields: ['id', 'status'],
            expand: { owner_id: { object: 'owner_id' } },
        };
        expect(canonical.limit).toBe(50);

        // ⭐ [#16066] The transport spelling is DECLARED now — the second half
        // of the split this file's card names. `QuerySchema` itself is
        // untouched (nothing below is an AST member); what widened is the
        // `FindDataRequest['query']` INPUT, which admits the canonical AST, its
        // transport spelling, or a bag carrying both, and whose OUTPUT is still
        // the AST. So these three are assignments, not `@ts-expect-error`s.
        const dollarTop: Query = { object: 'x', $top: 5 };
        const dollarFilter: Query = { object: 'x', $filter: { id: '1' } };
        const wireFilters: Query = { object: 'x', filters: { id: '1' } };
        // ⭐ …and a bag mixing the two spellings, which is what a boundary that
        // merges a caller's parameters with its own actually assembles.
        const mixed: Query = { object: 'x', where: { status: 'queued' }, $top: 5 };

        // The bare aliases the same table names assign for the same reason.
        const wireSelect: Query = { object: 'x', select: ['id'] };
        const wireSort: Query = { object: 'x', sort: [{ field: 'a', order: 'asc' }] };

        // Each directive below is LIVE: `tsconfig.test.json` compiles this
        // layer, and an unused `@ts-expect-error` is TS2578 there. So these are
        // assertions, not decoration — and they are the boundary of the
        // widening: what the transport alias table does NOT name stays refused,
        // and a VALUE shape the canonical slot does not declare stays refused on
        // that slot (the transport spelling is where the legacy shape lives).
        // @ts-expect-error the `{field: direction}` record is not `SortNode[]` — `$orderby` / `sort` are the slots that take it
        const recordSort: Query = { object: 'x', orderBy: { created_at: 'desc' } };
        // @ts-expect-error a comma list is not `Record<string, QueryAST>` — `$expand` is the slot that takes it
        const commaExpand: Query = { object: 'x', expand: 'owner_id' };
        // @ts-expect-error `object` is REQUIRED on the declared query, in either spelling
        const noObject: Query = { limit: 1 };
        // @ts-expect-error `$sort` is not a spelling the transport table names — declaring the dialect did not open `$*`
        const unnamedDollar: Query = { object: 'x', $sort: 'name' };
        // @ts-expect-error a JSON-ENCODED filter string is declared on NO filter spelling — lowering one means running a second parser beside the door's, which is the one thing the transport declaration refuses to do
        const jsonEncodedFilter: Query = { object: 'x', filters: '{"id":"1"}' };
        expect([dollarTop, dollarFilter, wireFilters, mixed, wireSelect, wireSort, recordSort, commaExpand, noObject, unnamedDollar, jsonEncodedFilter]).toHaveLength(11);
    });
});

/**
 * ⭐ [#16952] The type-level half of the extension point itself. Every alias
 * below is derived from the EXPORTED declaration with `Parameters<…>`, so it
 * cannot drift into a fourth restatement of the dialect: revert
 * `ImportProtocolLike.findData` to `any` and these become `any` too, every
 * `@ts-expect-error` in the block goes unused, and `tsconfig.test.json` reds
 * the whole file with TS2578. That is the ablation this section is written to
 * lose.
 */
type FindArgs = Parameters<ImportProtocolLike['findData']>[0];
type CreateArgs = Parameters<ImportProtocolLike['createData']>[0];
type UpdateArgs = Parameters<ImportProtocolLike['updateData']>[0];

describe('[#16952] §2 the declared `ImportProtocolLike` parameter contract', () => {
    it('admits what the runner sends and the declared transport spelling, and refuses what the table does not name (compile-time)', () => {
        // Exactly the three literals `import-runner.ts` builds, envelope included.
        const find: FindArgs = {
            object: 'sys_user',
            query: { object: 'sys_user', where: { email: 'a@b.c' }, limit: 2 },
            context: { isSystem: true },
            environmentId: 'env_1',
        };
        const create: CreateArgs = { object: 'task', data: { name: 'r0' }, context: {}, environmentId: 'env_1' };
        const update: UpdateArgs = { object: 'task', id: 'id_1', data: { name: 'r0' }, context: {} };
        expect([find.object, create.object, update.id]).toEqual(['sys_user', 'task', 'id_1']);

        // ⭐ [#16066] The dialect an implementor used to freeze on reaches the
        // extension point DECLARED: it inherits `FindDataRequest['query']`, so
        // the transport spelling type-checks here for the same reason it does
        // on the request itself. The extension point is not restating the
        // dialect — it is reading the one declaration.
        const wireFilter: FindArgs = { object: 'sys_user', query: { object: 'sys_user', $filter: { email: 'a@b.c' } } };
        const wireTop: FindArgs = { object: 'sys_user', query: { object: 'sys_user', $top: 2 } };

        // Each directive below is LIVE — an unused `@ts-expect-error` is TS2578
        // under `tsconfig.test.json`.
        // @ts-expect-error a spelling the transport table does not name stays refused at the extension point too
        const unnamedDollar: FindArgs = { object: 'sys_user', query: { object: 'sys_user', $sort: 'email' } };
        // @ts-expect-error `object` is REQUIRED on every declared request
        const noObject: FindArgs = { query: { object: 'sys_user', where: {} } };
        // @ts-expect-error `data` is REQUIRED on a create
        const noData: CreateArgs = { object: 'task' };
        // @ts-expect-error `id` is REQUIRED on an update
        const noId: UpdateArgs = { object: 'task', data: { name: 'r0' } };
        expect([wireFilter, wireTop, unnamedDollar, noObject, noData, noId]).toHaveLength(6);
    });

    it('an implementor written against the declaration needs no annotation of its own', () => {
        // ⭐ The whole point: leave the parameter unannotated and the contract
        // types it. This is the shape `plugin-auth`'s hand-written implementor
        // could not have while the declaration said `any`.
        // Typed FROM the declaration, like every alias in this block — the slot
        // admits the `FilterArray` sugar as well as the object form, and a
        // hand-written `Record<string, unknown>` here would be a fourth
        // restatement of the dialect, which is what this section exists to stop.
        const probes: Array<Query['where']> = [];
        const p: ImportProtocolLike = {
            findData: async (args) => { probes.push(args.query?.where); return { records: [] }; },
            createData: async (args) => ({ id: String(args.data.name) }),
            updateData: async (args) => ({ id: args.id }),
        };
        return Promise.all([
            p.findData({ object: 'sys_user', query: { object: 'sys_user', where: { email: 'a@b.c' } } }),
            p.createData({ object: 'task', data: { name: 'r0' } }),
            p.updateData({ object: 'task', id: 'id_1', data: { name: 'r1' } }),
        ]).then(() => {
            expect(probes).toEqual([{ email: 'a@b.c' }]);
        });
    });
});

// ---------------------------------------------------------------------------
// §3 The equivalence receipt — driven through the REAL normalizer
// ---------------------------------------------------------------------------

const OBJECT_FIXTURE = {
    name: 'sys_import_job',
    nameField: 'id',
    searchableFields: ['object_name', 'status'],
    fields: {
        id: { name: 'id', type: 'text' },
        status: { name: 'status', type: 'text' },
        object_name: { name: 'object_name', type: 'text' },
        created_at: { name: 'created_at', type: 'datetime' },
        owner_id: { name: 'owner_id', type: 'lookup', reference: 'sys_user' },
    },
};

/**
 * The option bag the REAL normalizer hands `engine.find` for one query — or the
 * refusal it raises instead. Both outcomes are returned rather than thrown so a
 * pair that refuses on BOTH sides is still comparable: equality is what §3
 * asserts, never that either side is served.
 */
async function normalized(query: unknown): Promise<unknown> {
    let seen: unknown = undefined;
    const engine = {
        registry: { getObject: (n: string) => (n === OBJECT_FIXTURE.name ? OBJECT_FIXTURE : undefined) },
        find: async (_o: string, options: unknown) => { seen = options; return []; },
        aggregate: async () => [],
        count: async () => 0,
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never);
    try {
        await protocol.findData({ object: OBJECT_FIXTURE.name, query } as never);
        return { served: seen };
    } catch (error) {
        const e = error as { code?: string; status?: number };
        return { refused: { code: e.code, status: e.status } };
    }
}

/**
 * The wire literals as #15866 left them, frozen. ⛔ Not a spec of what the door
 * may send — a historical record, kept only so §3 has a BEFORE to compare the
 * canonical rewrite against.
 */
const PAIRS: { site: string; wire: Record<string, unknown>; canonical: Record<string, unknown> }[] = [
    {
        site: 'import-job loader (loadImportJob)',
        wire: { $filter: { id: 'job_1' }, $top: 1 },
        canonical: { object: 'sys_import_job', where: { id: 'job_1' }, limit: 1 },
    },
    {
        site: 'import-job listing (GET /data/import/jobs)',
        wire: { $filter: { status: 'queued' }, $orderby: { created_at: 'desc' }, $top: 50, $skip: 10 },
        canonical: {
            object: 'sys_import_job',
            where: { status: 'queued' },
            orderBy: [{ field: 'created_at', order: 'desc' }],
            limit: 50,
            offset: 10,
        },
    },
    {
        site: 'export chunk loop (GET /data/:object/export)',
        wire: {
            $filter: { status: 'done' },
            $search: 'acme',
            $searchFields: ['object_name'],
            $orderby: { created_at: 'desc' },
            $expand: 'owner_id',
            $top: 500,
            $skip: 0,
        },
        canonical: {
            object: 'sys_import_job',
            where: { status: 'done' },
            search: 'acme',
            searchFields: ['object_name'],
            orderBy: [{ field: 'created_at', order: 'desc' }],
            expand: { owner_id: { object: 'owner_id' } },
            limit: 500,
            offset: 0,
        },
    },
    // ⭐ [#16638] The three `import-runner.ts` literals. Same instrument, same
    // assertion: this IS the negative control the card requires for the
    // reference resolver, the duplicate probe and the id recheck — the option
    // bag `engine.find` receives is identical before and after the rewrite, so
    // the three call paths cannot return anything different.
    {
        site: 'import-runner reference resolver (resolveRef lookup)',
        wire: { $filter: { object_name: 'Acme' }, $top: 2 },
        canonical: { object: 'sys_import_job', where: { object_name: 'Acme' }, limit: 2 },
    },
    {
        site: 'import-runner duplicate probe (findExisting)',
        wire: { $filter: { status: 'queued', object_name: 'Acme' }, $top: 2 },
        canonical: { object: 'sys_import_job', where: { status: 'queued', object_name: 'Acme' }, limit: 2 },
    },
    {
        site: 'import-runner id recheck (recheckByIds)',
        wire: { $filter: { id: { $in: ['job_1', 'job_2'] } }, $top: 2 },
        canonical: { object: 'sys_import_job', where: { id: { $in: ['job_1', 'job_2'] } }, limit: 2 },
    },
];

describe('[#16337] §3 the rewrite moves nothing — driven through the real normalizer', () => {
    it.each(PAIRS)('$site: wire and canonical reach the engine identically', async ({ wire, canonical }) => {
        const before = await normalized(wire);
        const after = await normalized(canonical);
        expect(after).toEqual(before);
    });

    it('CONTROL: the instrument can tell two option bags apart', () => {
        // Without this, every row above would also pass against an instrument
        // that returned a constant.
        return Promise.all([
            normalized({ object: 'sys_import_job', limit: 1 }),
            normalized({ object: 'sys_import_job', limit: 2 }),
        ]).then(([one, two]) => expect(one).not.toEqual(two));
    });
});

// ---------------------------------------------------------------------------
// §4 The literals the doors ACTUALLY build, read off the mounted routes
// ---------------------------------------------------------------------------

function mockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
        use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function mockRes() {
    const res: Record<string, unknown> = { statusCode: 200, body: undefined };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: unknown) => { res.body = b; return res; });
    res.header = vi.fn(() => res);
    res.write = vi.fn(() => true);
    res.end = vi.fn(() => res);
    return res;
}

/** Mount the real routes over a protocol that records every `findData` call. */
function mountedRoutes() {
    const findData = vi.fn().mockResolvedValue({ object: 'sys_import_job', records: [] });
    const protocol = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn().mockResolvedValue([]),
        getMetaItem: vi.fn().mockResolvedValue(undefined),
        findData,
    };
    const rest = new RestServer(mockServer() as never, protocol as never, { api: { requireAuth: false } } as never);
    (rest as unknown as { resolveExecCtx: () => Promise<unknown> }).resolveExecCtx = async () => ({ userId: 'test-user' });
    rest.registerRoutes();
    const route = (method: string, suffix: string) => {
        const found = rest.getRoutes().find((r) => r.method === method && r.path.endsWith(suffix));
        if (!found) throw new Error(`route ${method} …${suffix} is not mounted`);
        return found as unknown as { handler: (req: unknown, res: unknown) => Promise<unknown> };
    };
    return { findData, route };
}

/** Declared QueryAST keys — anything else on a server-built literal is a wire alias. */
const DECLARED_QUERY_KEYS = new Set([
    'object', 'fields', 'where', 'search', 'searchFields', 'orderBy', 'limit', 'offset',
    'top', 'aggregations', 'groupBy', 'having', 'expand',
]);

describe('[#16337] §4 the mounted doors hand `findData` canonical keys', () => {
    it('GET /data/import/jobs builds a canonical query', async () => {
        const { findData, route } = mountedRoutes();
        const jobs = route('GET', '/data/import/jobs');
        await jobs.handler({ params: {}, query: { status: 'queued', limit: '7', offset: '3' } }, mockRes());

        expect(findData).toHaveBeenCalledTimes(1);
        const query = findData.mock.calls[0][0].query as Record<string, unknown>;
        expect(Object.keys(query).filter((k) => !DECLARED_QUERY_KEYS.has(k))).toEqual([]);
        expect(query.where).toEqual({ status: 'queued' });
        expect(query.orderBy).toEqual([{ field: 'created_at', order: 'desc' }]);
        expect(query.limit).toBe(7);
        expect(query.offset).toBe(3);
    });

    it('GET /data/:object/export builds a canonical query for its first chunk', async () => {
        const { findData, route } = mountedRoutes();
        const exportRoute = route('GET', '/data/:object/export');
        await exportRoute.handler(
            { params: { object: 'sys_import_job' }, query: { format: 'json', limit: '10', filter: '{"status":"done"}', search: 'acme' } },
            mockRes(),
        );

        expect(findData).toHaveBeenCalledTimes(1);
        const query = findData.mock.calls[0][0].query as Record<string, unknown>;
        expect(Object.keys(query).filter((k) => !DECLARED_QUERY_KEYS.has(k))).toEqual([]);
        expect(query.where).toEqual({ status: 'done' });
        expect(query.search).toBe('acme');
        expect(query.limit).toBe(10);
        expect(query.offset).toBe(0);
    });
});
