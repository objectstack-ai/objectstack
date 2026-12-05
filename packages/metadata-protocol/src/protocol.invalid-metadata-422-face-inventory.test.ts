// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Commit d806081dd — the face inventory for `saveMetaItem`'s spec-validation
 * `422 INVALID_METADATA`, and the pins that hold its conclusion.
 *
 * ## The duplication that raised the card
 *
 * The refusal rendered its own findings into the message
 * (`issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ')` plus a
 * `(+N more)` tail) AND attached the same array as `err.issues`. On the HTTP
 * 422 both channels ride one response, so every console rendering both showed
 * each finding twice — the #10524 shape, on the save door.
 *
 * ## The conclusion: trim PER FACE, and let silence mean "keep the prose"
 *
 * A blanket trim was tried during #10524 and reverted: some faces put this
 * sentence on a **200 response body** or in a **log**, where no structured
 * channel exists and the sentence is the SOLE carrier of the author's
 * prescription. Commit 809e61221 reached the same verdict for the sibling 409.
 *
 * The maintainer ruling of 2026-08-22 (option D, landed as commit d806081dd) resolved it by
 * reusing commit 82cb6e849/#11099's per-face rendering rather than by declaring a
 * response contract for `duplicatePackage`: faces that already carry a
 * structured `issues[]` drop the prose restatement; the duplicate face keeps
 * it in full.
 *
 * ## The inventory, re-derived for THIS gate
 *
 * ⚠️ It is NOT the 409's inventory with a different verb name, and reusing that
 * table would have been wrong in three rows. The 409 fires only when
 * `!request.force` AND the folded type is `object`/`field` AND a row already
 * exists AND the diff is non-empty. **This gate has none of those conditions**:
 * it fires whenever `getMetadataTypeSchema(<singular type>)` resolves and the
 * body fails `safeParse`. So `force: true` does not exempt a caller here, and
 * neither does a literal `type` — `app` and `permission` both have registered
 * schemas.
 *
 * | # | caller | type | reaches THIS gate | face | structured `issues[]` |
 * |:--|:--|:--|:--|:--|:--|
 * | 1 | `@objectstack/rest` `PUT /meta/:type/:name` | any | yes | `sendError` 422 body | **yes** — top-level `issues` |
 * | 2 | `@objectstack/rest` `PUT /meta/:type/:a/:b` | any | yes | the same body | **yes** |
 * | 3 | `@objectstack/runtime` dispatcher `PUT /meta` | any | yes | `errorFromThrown` → `details.issues` | **yes** |
 * | 4 | `@objectstack/runtime` ADR-0045 visibility flip | `'app'` | **yes** — `app: AppSchema` | `unhideError` + log | ⛔ **no** |
 * | 5 | `migrateStoredMetadata` | any | **yes** — `force` does not gate this check | `rows[].reason` on a report | ⛔ **no** |
 * | 6 | `duplicatePackage` | `row.type` | yes | `failed[].error` on a **200** | ⛔ **no — sole carrier** |
 * | 7 | `plugin-security` permission-set projection ×4 | `'permission'` | **yes** — `permission: PermissionSetSchema` | `logger.error` text | ⛔ **no** |
 *
 * Rows 4, 5 and 7 are the ones the 409's table eliminated and this one cannot.
 * Row 7 matters most: its log sentence prescribes "make the record body
 * spec-valid (**the error names the offending key**)" — a remedy written on the
 * assumption that this clause names it.
 *
 * ## Why the polarity is "declare to trim", not "declare to keep"
 *
 * Rows 4 and 7 live in OTHER packages, reached through `(protocol as any)`.
 * Neither can state a face without making `writeFace` a field an arbitrary
 * caller sets. Under the opposite polarity — trim by default, message-only
 * faces opt out — both would lose their prescription **silently**, and so would
 * every write door added later by an author who never read this file. So
 * silence renders the full prose, and only rows 1-3 declare
 * `writeFace: 'meta-envelope'`.
 *
 * That the declaration is not client-settable is structural, not conventional:
 * each door builds the `saveMetaItem` request object field by field from named
 * `req` values and never spreads the body.
 *
 * ## Reverse verification — direction predicted BEFORE running
 *
 * Predicted: with `specValidationFindings`' `'meta-envelope'` case deleted (so
 * every face falls to the prose branch), the `'meta-envelope'` pins below go
 * RED and **nothing else in the package moves** — the three #8333 GUARD pins
 * that hold the prescription (`protocol.batch-verb-driver-text.test.ts` P10 and
 * the two in `protocol.save-union-issues.test.ts`) are asserting the DEFAULT
 * face, which that ablation does not touch. Measured: exactly that. See the PR
 * body for the run.
 *
 * Harness: the real repository write path over a stub engine — a change INSIDE
 * `saveMetaItem` cannot use a harness that mocks `saveMetaItem`. The subject is
 * imported as `./protocol.js`, a RELATIVE source specifier, so vitest resolves
 * it to `src/protocol.ts` and no `dist/` is on the path; the ablation therefore
 * needs no rebuild, and its RED result rules out a stale-artifact false green.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
}

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;

/**
 * [#38174] A new item is saved into an installed writable package (ADR-0070
 * D1): a package-less create is refused. `packaged` installs `TEST_PKG` and
 * registers the objects the CONTROL bodies bind (no package provenance, so the
 * package closure keeps them); the CONTROLs save into `TEST_PKG`.
 */
const TEST_PKG = 'test_pkg';
const TEST_OBJECTS = [
    { name: 'task', label: 'Task', fields: { title: { name: 'title', type: 'text' }, status: { name: 'status', type: 'text' } } },
    { name: 'hks_note', label: 'Note', fields: { status: { name: 'status', type: 'text' } } },
    { name: 'deal', label: 'Deal', fields: { name: { name: 'name', type: 'text' } } },
];

function makeProtocol(opts: { datasets?: readonly unknown[]; packaged?: boolean } = {}) {
    // ⚠️ Keyed BY TABLE. `find`/`findOne` below answer nothing, so this harness
    // cannot serve a `sys_metadata_history` row as a `sys_metadata` row the way
    // #16223 measured — but one flat map still made `rows.size` the total of
    // every table one save writes. `rows` is the store table these tests assert
    // on; the journals the protocol also writes get their own.
    const tables = new Map<string, Map<string, Row>>();
    const tableOf = (table: string): Map<string, Row> => {
        const existing = tables.get(table);
        if (existing) return existing;
        const created = new Map<string, Row>();
        tables.set(table, created);
        return created;
    };
    const rows = tableOf('sys_metadata');
    let nextId = 0;
    const engine: any = {
        async findOne(object: string, query?: EngineFindOneQueryInput) {
                          assertEngineFindOnePredicate(object, query); return null; },
        async find() { return []; },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            tableOf(table).set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, opts?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, opts);
            return { id: null };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            // `datasets` (section 5 only) is the registered dataset universe the
            // author-time gate resolves a report's bindings against; every other
            // caller passes none, so the registry lists nothing, as before.
            ...(opts.datasets || opts.packaged
                ? {
                    listItems: (type: string) => (type === 'dataset'
                        ? [...(opts.datasets ?? [])]
                        : type === 'object' && opts.packaged ? TEST_OBJECTS : []),
                }
                : {}),
            ...(opts.packaged
                ? { getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined) }
                : {}),
        },
    };
    const protocol: any = new ObjectStackProtocolImplementation(engine, () => new Map());
    return { protocol, rows };
}

/**
 * The issue's own repro body: a list view whose `summary` carries a typo'd key.
 * `ViewMetadataSchema` is a top-level union, so this is also the root-level
 * union case the card flagged as the headline's worst input.
 */
const typoView = () => ({
    name: 'task_list',
    object: 'task',
    type: 'list',
    label: 'Tasks',
    columns: [{ field: 'title', summary: { type: 'sum', fieldd: 'amount' } }],
});

async function refusal(protocol: any, writeFace?: string): Promise<any> {
    try {
        await protocol.saveMetaItem({
            type: 'view',
            name: 'task_list',
            item: typoView(),
            ...(writeFace ? { writeFace } : {}),
        });
    } catch (e: any) {
        return e;
    }
    throw new Error('expected saveMetaItem to refuse the invalid body');
}

/** The #4001 curated prescription the three #8333 GUARD pins hold. */
const PRESCRIPTION = 'Unrecognized key(s) on this view container';

// ═══════════════════════════════════════════════════════════════════════════
// 1. The structured channel is unconditional — the face decides only the prose
// ═══════════════════════════════════════════════════════════════════════════

describe('[#10888] `issues[]` is attached identically on every face', () => {
    it('the declared face and the default face carry the SAME findings', async () => {
        const { protocol } = makeProtocol();
        const plain = await refusal(protocol);
        const envelope = await refusal(protocol, 'meta-envelope');

        expect(plain.code).toBe('INVALID_METADATA');
        expect(envelope.code).toBe('INVALID_METADATA');
        expect(plain.status).toBe(422);
        expect(envelope.status).toBe(422);

        // ⭐ The load-bearing non-effect: trimming the SENTENCE withholds
        // nothing, because this array is what the sentence was restating.
        expect(envelope.issues).toEqual(plain.issues);
        expect(envelope.issues.some((i: { code?: string }) => i.code === 'unrecognized_keys')).toBe(true);
    });

    it('an invalid body is still refused, and still persists nothing', async () => {
        const { protocol, rows } = makeProtocol();
        await refusal(protocol, 'meta-envelope');

        // The accept set is unchanged by this card — it edits wording only.
        expect(rows.size).toBe(0);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. Rows 1-3 — the declared face drops the restatement
// ═══════════════════════════════════════════════════════════════════════════

describe('[#10888] `meta-envelope` renders the headline, not the prose', () => {
    it('no issue message is restated in the sentence', async () => {
        const { protocol } = makeProtocol();
        const err = await refusal(protocol, 'meta-envelope');

        // The duplication, gone: not one finding appears twice on this face.
        for (const i of err.issues) {
            expect(err.message).not.toContain(i.message);
        }
        expect(err.message).not.toContain(PRESCRIPTION);
    });

    it('the headline still names HOW MANY and WHERE', async () => {
        const { protocol } = makeProtocol();
        const err = await refusal(protocol, 'meta-envelope');

        expect(err.message).toContain('view/task_list failed spec validation: ');
        expect(err.message).toContain(`${err.issues.length} issue`);
        // The same grammar `seedRequestValidationError` composes — count plus
        // `path [zod code]` locators — so one mistake reads the same whichever
        // authoring door reported it.
        expect(err.message).toMatch(/\d+ issues? — /);
        expect(err.message).toContain('[unrecognized_keys]');
    });

    /**
     * The card asked whether the headline degrades unacceptably on a
     * root-level union failure, where every locator's path is empty and the
     * key names live only in `issues[]`. MEASURED here rather than assumed,
     * because the answer decides whether the headline grammar needs work.
     *
     * It renders `<root> [unrecognized_keys]` — the `path || '<root>'` fallback
     * predates this card and survives it, so the locator is never blank. [#35400]
     * It read `<root> [invalid_union]; <root> [unrecognized_keys]` until the
     * union's bare head, explained by the branch below it, was dropped. Degraded but not lossy: this face is, by the
     * definition of the face, one where `issues[]` rides along carrying the key
     * names. Hoisting them into the locator is an improvement to the shared
     * headline grammar (`metadataIssueHeadline`, which the seed refusal and the
     * author-time gate also compose) and deliberately NOT done here — one
     * message's wording is not the place to change three doors' grammar.
     */
    it('a root-level union failure still locates itself as `<root>`, never blank', async () => {
        const { protocol } = makeProtocol();
        const err = await refusal(protocol, 'meta-envelope');

        expect(err.message).toContain('— <root> [unrecognized_keys]');
        expect(err.message).not.toMatch(/: {2}\[/);
        expect(err.message).not.toContain('[invalid_union]');

        // …and the key names the headline does not carry are on the channel
        // that made the trim safe in the first place.
        const unknownKey = err.issues.find((i: any) => i.code === 'unrecognized_keys');
        expect(unknownKey).toBeDefined();
        expect(unknownKey.message).toContain('`type`');
        expect(unknownKey.message).toContain('`columns`');
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. Rows 4-7 — the message-only faces keep the prescription, in full
// ═══════════════════════════════════════════════════════════════════════════

describe('[#10888 · GUARD] a face that carries no `issues[]` keeps the whole sentence', () => {
    /**
     * ⛔ The pin that must never be made green by deleting what it protects.
     * If a future trim widens to this branch, the author on rows 4-7 is told a
     * body is invalid and never told which key — the exact regression #10524's
     * trial-trim was reverted for.
     */
    it('the DEFAULT face restates the findings, byte for byte', async () => {
        const { protocol } = makeProtocol();
        const err = await refusal(protocol);

        const expected = err.issues.slice(0, 3)
            .map((i: { path: string; message: string }) => `${i.path || '<root>'}: ${i.message}`)
            .join('; ')
            + (err.issues.length > 3 ? ` (+${err.issues.length - 3} more)` : '');

        expect(err.message).toBe(
            `view/task_list failed spec validation: ${expected}`,
        );
        // The #4001 self-correcting prescription, whole.
        expect(err.message).toContain(PRESCRIPTION);
    });

    it('row 6 — the duplicate face is explicitly on the keep side', async () => {
        const { protocol } = makeProtocol();
        const duplicate = await refusal(protocol, 'package-duplicate');
        const plain = await refusal(protocol);

        // Commit 809e61221's verdict, unchanged: `failed[].error` is the sole carrier.
        // (The end-to-end pin through `duplicatePackage` itself is P10 in
        // `protocol.batch-verb-driver-text.test.ts`, still green, untouched.)
        expect(duplicate.message).toBe(plain.message);
        expect(duplicate.message).toContain(PRESCRIPTION);
        expect(duplicate.message).toContain('defineView(');
    });

    /**
     * The polarity itself, pinned. An unrecognised face is not a configuration
     * error to be reported — it is a door whose author did not declare a
     * structured channel, and the only safe reading of that is "assume there
     * isn't one".
     */
    it('an UNKNOWN face falls to the prose branch, not to the headline', async () => {
        const { protocol } = makeProtocol();
        const unknown = await refusal(protocol, 'some-future-door');
        const plain = await refusal(protocol);

        expect(unknown.message).toBe(plain.message);
        expect(unknown.message).toContain(PRESCRIPTION);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. #19620 — the `translation` item door refuses the platform-only `settings`
// ═══════════════════════════════════════════════════════════════════════════
//
// Ruling batch #210 item 2 letter B: `settings` left `TranslationItemSchema`,
// so a `translation` item carrying it is refused at THIS gate — the metadata
// door Studio, the metadata API and an AI agent write through — with the ADR-0112
// envelope (`code` + `status`) and the platform-only prescription on the issue.
// It used to be accepted, and a published item's `settings` overrode the
// platform's own Settings copy (the runtime-authored layer is read over the
// shipped bundles). Rides this file's pinned engine double rather than a new
// one, since the gate under test is the same `saveMetaItem` refusal.

async function saveTranslation(protocol: any, item: Record<string, unknown>, packageId?: string): Promise<any> {
    try {
        return await protocol.saveMetaItem({
            type: 'translation',
            name: 'zh_cn',
            item,
            ...(packageId ? { packageId } : {}),
            writeFace: 'meta-envelope',
        });
    } catch (e: any) {
        return e;
    }
}

describe('[#19620] a `translation` item carrying `settings` is refused at the metadata door', () => {
    const settings = { mail: { title: '邮件', keys: { host: { label: '主机' } } } };

    it.each(['settings', 'setting'])('`%s` — 422 INVALID_METADATA, platform-only prescription, nothing stored', async (key) => {
        const { protocol, rows } = makeProtocol();
        const err = await saveTranslation(protocol, { locale: 'zh-CN', [key]: settings });

        expect(err).toBeInstanceOf(Error);
        expect(err.code).toBe('INVALID_METADATA');
        expect(err.status).toBe(422);
        const issue = (err.issues as Array<{ code?: string; message: string }>)
            .find((i) => i.code === 'unrecognized_keys');
        expect(issue?.message).toContain(`\`${key}\``);
        expect(issue?.message).toContain('PLATFORM group');
        expect(rows.size).toBe(0);
    });

    it('CONTROL — the same item without `settings` is stored (the refusal is the key, not the item)', async () => {
        const { protocol, rows } = makeProtocol({ packaged: true });
        const result = await saveTranslation(protocol, {
            locale: 'zh-CN',
            settingsCommon: { sourceLabels: { tenant: '租户' } },
            apps: { crm: { label: '客户关系管理' } },
        }, TEST_PKG);

        expect(result).not.toBeInstanceOf(Error);
        expect([...rows.values()].map((r) => r.type)).toEqual(['translation']);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 5. #20161 — the `report` door refuses a `joined` report's `chart`
// ═══════════════════════════════════════════════════════════════════════════
//
// A joined report draws each block as a table and nothing ever drew its chart,
// on the container or on a block. `chart` left the closed block shape and the
// joined arm of `ReportSchema`'s refinement refuses it on the container, so a
// report carrying either is refused at THIS gate — the door the Studio report
// form saves through, which offered a block `chart` input until that change —
// with the ADR-0112 envelope (`code` + `status`) and the refusal located at the
// key. Rides this file's pinned engine double, as section 4 does.

async function saveReport(protocol: any, item: Record<string, unknown>, packageId?: string): Promise<any> {
    try {
        return await protocol.saveMetaItem({
            type: 'report',
            name: 'task_overview',
            item,
            ...(packageId ? { packageId } : {}),
            writeFace: 'meta-envelope',
        });
    } catch (e: any) {
        return e;
    }
}

describe('[#20161] a `joined` report\'s `chart` is refused at the metadata door', () => {
    // The block binds a dataset the harness registers: a joined report's block
    // with no `dataset` is itself refused at `blocks.0.dataset` (#21702), and
    // this door also runs the author-time lints, where `chart-dataset-unknown`
    // refuses a dataset the stub engine cannot resolve — either would be a
    // second refusal the CONTROL below would otherwise be reading instead.
    const datasets = [{
        name: 'task_metrics',
        object: 'task',
        dimensions: [{ name: 'status', field: 'status' }],
        measures: [{ name: 'task_count', aggregate: 'count' }],
    }];
    const block = { name: 'open_block', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['task_count'] };
    const joined = { name: 'task_overview', label: 'Task Overview', type: 'joined', blocks: [block] };
    const chart = { type: 'bar', xAxis: 'status', yAxis: 'task_count' };

    it.each([
        // The door flattens an issue's path to the dotted spelling it serves.
        ['the container', { ...joined, chart }, 'custom', 'chart', 'a `joined` report draws no chart'],
        ['a block', { ...joined, blocks: [{ ...block, chart }] }, 'unrecognized_keys', 'blocks.0', '`report.blocks[].chart` was removed'],
    ] as const)('`chart` on %s — 422 INVALID_METADATA, located at the key, nothing stored', async (_where, item, code, path, prescription) => {
        const { protocol, rows } = makeProtocol({ datasets });
        const err = await saveReport(protocol, item);

        expect(err).toBeInstanceOf(Error);
        expect(err.code).toBe('INVALID_METADATA');
        expect(err.status).toBe(422);
        const issues = err.issues as Array<{ code?: string; path?: string; message: string }>;
        expect(issues.map((i) => [i.code, i.path])).toEqual([[code, path]]);
        expect(issues[0]!.message).toContain(prescription);
        expect(rows.size).toBe(0);
    });

    it('CONTROL — the same joined report without a `chart` is stored (the refusal is the key, not the report)', async () => {
        const { protocol, rows } = makeProtocol({ datasets, packaged: true });
        const result = await saveReport(protocol, joined, TEST_PKG);

        expect(result instanceof Error ? `${result.message} ${JSON.stringify((result as any).issues ?? [])}` : 'stored').toBe('stored');
        expect([...rows.values()].map((r) => r.type)).toEqual(['report']);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 6. #21565 — the `hook` door refuses a body bound to a stored-metadata table
// ═══════════════════════════════════════════════════════════════════════════
//
// An app-authored hook body may not be bound to `sys_metadata` or
// `sys_metadata_history`: the runtime refuses such a hook where a body becomes
// a handler (`hookBodyRunnerFactory`), so it never runs. The save door used to
// answer 200 for it. `HookSchema` now refuses it at parse, so THIS gate — the
// one `PUT /api/v1/meta/hook/:name` reaches, built here exactly as that route
// builds it for the administrator (`writeFace: 'meta-envelope'`, the actor
// named) — refuses it with the ADR-0112 envelope, the issue located at
// `object`, and the runtime's prescription. Rides this file's pinned engine
// double, as sections 4 and 5 do. ⛔ No check of its own lives in
// `protocol.ts`: the refusal is the registered type schema's.

async function saveHookAsAdministrator(protocol: any, item: Record<string, unknown>, packageId?: string): Promise<any> {
    try {
        return await protocol.saveMetaItem({
            type: 'hook',
            name: item.name,
            item,
            ...(packageId ? { packageId } : {}),
            writeFace: 'meta-envelope',
            actor: 'usr_admin',
        });
    } catch (e: any) {
        return e;
    }
}

describe('[#21565] a hook body bound to a stored-metadata table is refused at the metadata door', () => {
    const body = { language: 'js', source: "ctx.input.status = 'seen';" };
    const hookOn = (object: string | string[]) => ({
        name: 'stamp_status',
        object,
        events: ['beforeInsert'],
        body,
    });

    it.each([
        ['sys_metadata', 'object'],
        ['sys_metadata_history', 'object'],
        [['hks_note', 'sys_metadata'], 'object.1'],
    ] as const)('`object: %j` — 422 INVALID_METADATA at `%s`, with the prescription, nothing stored', async (object, path) => {
        const { protocol, rows } = makeProtocol();
        const err = await saveHookAsAdministrator(protocol, hookOn(object as string | string[]));

        expect(err).toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issues = err.issues as Array<{ code?: string; path?: string; message: string }>;
        expect(issues.map((i) => [i.code, i.path])).toEqual([['custom', path]]);
        expect(issues[0]!.message).toContain('a table of stored metadata');
        expect(issues[0]!.message).toContain('Change metadata through the metadata API');
        expect(rows.size).toBe(0);
    });

    it('CONTROL — the same body hook on an ordinary object saves as before', async () => {
        const { protocol, rows } = makeProtocol({ packaged: true });
        const result = await saveHookAsAdministrator(protocol, hookOn('hks_note'), TEST_PKG);

        expect(result instanceof Error ? `${result.message} ${JSON.stringify((result as any).issues ?? [])}` : 'stored').toBe('stored');
        expect([...rows.values()].map((r) => [r.type, r.name])).toEqual([['hook', 'stamp_status']]);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 7. #21658 — the `hook` door refuses a `handler` name with no `body`
// ═══════════════════════════════════════════════════════════════════════════
//
// The same door as section 6, and the contrast to it: this refusal is NOT the
// type schema's. `HookSchema` keeps accepting the string `handler`, because a
// build artifact legitimately carries that form, and the artifact door never
// reaches `saveMetaItem`. What this door stores ships with no code package,
// and a `handler` name resolves only inside the hook's own package, so a hook
// naming a function and carrying no `body` can never bind once stored. The
// door refuses it with `VALIDATION_ERROR` / 400 — the envelope of the name
// check every body passes — before anything is stored, in publish and in draft
// mode. Rides this file's pinned engine double, as section 6 does.

describe('[#21658] a hook naming a function in `handler` with no `body` is refused at the metadata door', () => {
    const handlerOnly = () => ({
        name: 'stamp_status',
        object: 'hks_note',
        events: ['beforeInsert'],
        handler: 'x_stamp',
    });
    const body = { language: 'js', source: "ctx.input.status = 'seen';" };

    it.each([
        ['publish', undefined],
        ['draft', 'draft'],
    ] as const)('%s mode — VALIDATION_ERROR / 400, naming the hook and its handler, nothing stored', async (_label, mode) => {
        const { protocol, rows } = makeProtocol();
        let err: any;
        try {
            await protocol.saveMetaItem({
                type: 'hook',
                name: 'stamp_status',
                item: handlerOnly(),
                writeFace: 'meta-envelope',
                actor: 'usr_admin',
                ...(mode ? { mode } : {}),
            });
        } catch (e) {
            err = e;
        }

        expect(err).toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err.message).toContain("'stamp_status'");
        expect(err.message).toContain("'x_stamp'");
        expect(err.message).toContain('Give it a `body`');
        expect(rows.size).toBe(0);
    });

    it('CONTROL — the same hook with a `body` saves', async () => {
        const { protocol, rows } = makeProtocol({ packaged: true });
        const { handler: _dropped, ...withoutHandler } = handlerOnly();
        const result = await saveHookAsAdministrator(protocol, { ...withoutHandler, body }, TEST_PKG);

        expect(result instanceof Error ? `${result.message} ${JSON.stringify((result as any).issues ?? [])}` : 'stored').toBe('stored');
        expect([...rows.values()].map((r) => [r.type, r.name])).toEqual([['hook', 'stamp_status']]);
    });

    it('a `body` beside the `handler` saves: the binder runs the body and never consults the name', async () => {
        const { protocol, rows } = makeProtocol({ packaged: true });
        const result = await saveHookAsAdministrator(protocol, { ...handlerOnly(), body }, TEST_PKG);

        expect(result instanceof Error ? `${result.message} ${JSON.stringify((result as any).issues ?? [])}` : 'stored').toBe('stored');
        expect([...rows.values()].map((r) => [r.type, r.name])).toEqual([['hook', 'stamp_status']]);
    });

    it('a malformed `body` beside the `handler` gets the schema\'s located 422, not "give it a body"', async () => {
        const { protocol, rows } = makeProtocol();
        const err = await saveHookAsAdministrator(protocol, { ...handlerOnly(), body: 'return;' });

        expect(err).toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect((err.issues as Array<{ path?: string }>).map((i) => i.path)).toContain('body');
        expect(rows.size).toBe(0);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 8. #21689 — one predicate: the `hook` door refuses every hook with no `body`
// ═══════════════════════════════════════════════════════════════════════════
//
// Section 7's refusal, generalised. A hook this door stores ships with no code
// package, so a `body` is the only code it can run: a hook with neither a
// `body` nor a `handler` is never bound either (the binder skips it at every
// re-sync). The door judges by one predicate — no `body` object — and section
// 7's `handler` form is one case of it, with the same envelope. An empty
// `handler` names no function, so it reads as no `handler`.

describe('[#21689] a hook with no `body` and no function in `handler` is refused at the metadata door', () => {
    const bare = (extra: Record<string, unknown> = {}) => ({
        name: 'stamp_status',
        object: 'hks_note',
        events: ['beforeInsert'],
        ...extra,
    });

    it.each([
        ['publish', 'neither field', undefined, {}],
        ['draft', 'neither field', 'draft', {}],
        ['publish', 'an empty `handler`', undefined, { handler: '' }],
    ] as const)('%s mode, %s — VALIDATION_ERROR / 400, naming the hook, prescribing a `body`, nothing stored', async (_label, _shape, mode, extra) => {
        const { protocol, rows } = makeProtocol();
        let err: any;
        try {
            await protocol.saveMetaItem({
                type: 'hook',
                name: 'stamp_status',
                item: bare(extra),
                writeFace: 'meta-envelope',
                actor: 'usr_admin',
                ...(mode ? { mode } : {}),
            });
        } catch (e) {
            err = e;
        }

        expect(err).toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err.message).toContain("'stamp_status'");
        expect(err.message).toContain('Give it a `body`');
        expect(rows.size).toBe(0);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 9. #22088 — the `flow` door refuses an edge that names no node, and a repeat
// ═══════════════════════════════════════════════════════════════════════════
//
// The card's reach was this door: the Studio flow designer saved a flow whose
// edges named a node it no longer held, and a flow holding one edge three
// times; the save answered 2xx, publish then promoted it, and the repeated
// edge ran its target once per copy. `FlowSchema` now refuses both, so THIS
// gate — the one `PUT /api/v1/meta/flow/:name` reaches, built here as that
// route builds it (`writeFace: 'meta-envelope'`, the actor named), and the
// draft save the designer's save-then-publish loop starts with — refuses them
// with the ADR-0112 envelope, each issue located at the edge, and stores
// nothing, so there is no draft left for publish to promote. Rides this
// file's pinned engine double, as sections 4 to 8 do. ⛔ No check of its own
// lives in `protocol.ts`: the refusal is the registered type schema's.

async function saveFlowAsAdministrator(protocol: any, item: Record<string, unknown>, mode?: 'draft', packageId?: string): Promise<any> {
    try {
        return await protocol.saveMetaItem({
            type: 'flow',
            name: item.name,
            item,
            ...(packageId ? { packageId } : {}),
            writeFace: 'meta-envelope',
            actor: 'usr_admin',
            ...(mode ? { mode } : {}),
        });
    } catch (e: any) {
        return e;
    }
}

describe('[#22088] a flow edge that names no node, or repeats an earlier edge, is refused at the metadata door', () => {
    const flowWith = (nodes: Array<Record<string, unknown>>, edges: Array<Record<string, unknown>>) => ({
        name: 'repro_edges',
        label: 'Repro edges',
        type: 'autolaunched',
        nodes,
        edges,
    });
    const start = { id: 'start', type: 'start', label: 'Start' };
    const end = { id: 'end', type: 'end', label: 'End' };
    const node1 = { id: 'node_1', type: 'assignment', label: 'Node 1' };

    it.each([
        ['publish', undefined],
        ['draft', 'draft'],
    ] as const)('%s mode, the dangling flow — 422 INVALID_METADATA at each endpoint naming no node, nothing stored', async (_label, mode) => {
        const { protocol, rows } = makeProtocol();
        const err = await saveFlowAsAdministrator(protocol, flowWith([start, end], [
            { id: 'e1', source: 'start', target: 'node_1' },
            { id: 'e2', source: 'node_1', target: 'end' },
        ]), mode);

        expect(err).toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issues = err.issues as Array<{ code?: string; path?: string; message: string }>;
        expect(issues.map((i) => [i.code, i.path])).toEqual([
            ['custom', 'edges.0.target'],
            ['custom', 'edges.1.source'],
        ]);
        expect(issues[0]!.message).toContain("`target: 'node_1'`");
        expect(rows.size).toBe(0);
    });

    it.each([
        ['publish', undefined],
        ['draft', 'draft'],
    ] as const)('%s mode, the repeated edge — 422 INVALID_METADATA at each later copy, nothing stored', async (_label, mode) => {
        const { protocol, rows } = makeProtocol();
        const err = await saveFlowAsAdministrator(protocol, flowWith([start, node1, end], [
            { id: 'e1', source: 'start', target: 'node_1' },
            { id: 'edge_1', source: 'start', target: 'node_1' },
            { id: 'edge_3', source: 'start', target: 'node_1' },
            { id: 'edge_2', source: 'node_1', target: 'end' },
        ]), mode);

        expect(err).toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issues = err.issues as Array<{ code?: string; path?: string; message: string }>;
        expect(issues.map((i) => [i.code, i.path])).toEqual([
            ['custom', 'edges.1'],
            ['custom', 'edges.2'],
        ]);
        expect(rows.size).toBe(0);
    });

    it('CONTROL — the same flow with one edge per hop, each into a declared node, is stored', async () => {
        const { protocol, rows } = makeProtocol({ packaged: true });
        const result = await saveFlowAsAdministrator(protocol, flowWith([start, node1, end], [
            { id: 'e1', source: 'start', target: 'node_1' },
            { id: 'edge_2', source: 'node_1', target: 'end' },
        ]), undefined, TEST_PKG);

        expect(result instanceof Error ? `${result.message} ${JSON.stringify((result as any).issues ?? [])}` : 'stored').toBe('stored');
        expect([...rows.values()].map((r) => [r.type, r.name])).toEqual([['flow', 'repro_edges']]);
    });
});

describe('[#28806] a save_notice reachable from a suspending node is refused at the metadata door', () => {
    const NOTICE_FLOW = (order: 'after' | 'before') => ({
        name: 'deal_submit',
        label: 'Deal submit',
        type: 'record_change',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { objectName: 'deal', triggerType: 'record-after-create' } },
            { id: 'ask', type: 'approval', label: 'Manager', config: { approvers: [{ type: 'user', value: 'u_mgr' }] } },
            { id: 'tell', type: 'save_notice', label: 'Tell the saver', config: { message: 'Sent {{ record.name }} for approval' } },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: order === 'after'
            ? [
                { id: 'e1', source: 'start', target: 'ask' },
                { id: 'e2', source: 'ask', target: 'tell', label: 'approve' },
                { id: 'e3', source: 'ask', target: 'end', label: 'reject' },
                { id: 'e4', source: 'tell', target: 'end' },
            ]
            : [
                { id: 'e1', source: 'start', target: 'tell' },
                { id: 'e2', source: 'tell', target: 'ask' },
                { id: 'e3', source: 'ask', target: 'end', label: 'approve' },
                { id: 'e4', source: 'ask', target: 'end', label: 'reject' },
            ],
    });

    it.each([
        ['publish', undefined],
        ['draft', 'draft'],
    ] as const)('%s mode — 422 INVALID_METADATA at the node\'s type, naming the approval, nothing stored', async (_label, mode) => {
        const { protocol, rows } = makeProtocol();
        const err = await saveFlowAsAdministrator(protocol, NOTICE_FLOW('after'), mode);

        expect(err).toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issues = err.issues as Array<{ code?: string; path?: string; message: string }>;
        expect(issues.map((i) => [i.code, i.path])).toEqual([['custom', 'nodes.2.type']]);
        expect(issues[0]!.message).toContain(
            "This one is reached after `approval` node 'ask' suspends the run. A suspended run resumes after the write "
            + 'has already answered, so on that path the node is refused by name at run time, and after an approval the '
            + "decision cannot finish its run. Move the `save_notice` ahead of 'ask', or tell the person after it with a "
            + '`notify` node.',
        );
        expect(rows.size).toBe(0);
    });

    it('CONTROL — the same flow with the notice ahead of the approval is stored', async () => {
        const { protocol, rows } = makeProtocol({ packaged: true });
        const result = await saveFlowAsAdministrator(protocol, NOTICE_FLOW('before'), undefined, TEST_PKG);
        expect(result instanceof Error ? `${result.message} ${JSON.stringify((result as any).issues ?? [])}` : 'stored').toBe('stored');
        expect([...rows.values()].map((r) => [r.type, r.name])).toEqual([['flow', 'deal_submit']]);
    });
});
