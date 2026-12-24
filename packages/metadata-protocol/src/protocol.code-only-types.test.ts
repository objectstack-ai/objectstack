// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #5086 — `allowRuntimeCreate: false` is enforced on EVERY kernel.
 *
 * #4509 set `allowRuntimeCreate: false` on `job` and its changeset promised
 * the refusal without qualification — *no "create job" in Studio or via
 * `PUT /meta`*. ADR-0063 §2 said the same for `agent` (until ADR-0164 D1). The gate that keeps
 * that promise sat behind `environmentId !== undefined`, so it ran on
 * project-scoped (cloud per-env) kernels only. Every kernel assembled
 * WITHOUT an environmentId — which is what the CLI's lightweight assembler
 * builds for a host config (`isHostConfig` → `shouldBootWithLibrary` false →
 * `new ObjectQLPlugin()`), i.e. the flagship showcase and every self-hosted
 * app server shaped like it — accepted the write and answered
 * `200 {"success":true,"message":"Saved customization overlay (env-wide) …"}`
 * for a `job` whose `handler` names no function in any compiled bundle.
 *
 * So these tests run every case against BOTH kernel shapes. The unscoped one
 * is the regression; the scoped one pins the behaviour that already worked so
 * the two topologies can never drift apart again.
 *
 * The flags are DATA (`DEFAULT_METADATA_TYPE_REGISTRY`), so the suite is
 * data-driven: it derives the code-only set from the registry and fails when
 * a newly-flagged type arrives without a probe payload here. Covering the
 * next flagged type costs one entry in {@link PROBES}.
 *
 * Harness: the real write path over a stub engine (same shape as
 * `protocol.runtime-authoring-gate.test.ts`) — a gate INSIDE `saveMetaItem`
 * cannot be tested against a harness that mocks `saveMetaItem`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// [#5619] The producer's OWN write-verb dispatch decisions (#4550 delete /
// #5480 update), so the fake engine below cannot accept a call ObjectQL
// refuses. Imported from `@objectstack/metadata-core` and not from
// `@objectstack/objectql`: objectql DEPENDS ON this package, so that import
// would close a dependency cycle turbo rejects outright — which is why all 26
// of this package's (file, verb) pairs sat in the gate's DEBT ledger until
// #5619 sank the two predicates into a package both sides already depend on.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { resetEnvWritableMetadataTypes } from './sys-metadata-repository.js';
// The served save reaches a dynamic `import('@objectstack/lint')` (metadata diagnostics): pay its load at collection.
import '@objectstack/lint';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
}

/**
 * A type is code-only when the registry gives it NO runtime write channel at
 * all. Derived, never hardcoded — Prime Directive #8 ("no parallel
 * whitelists"): if someone flags a third type, this set grows by itself and
 * the coverage guard below turns red until it has a probe.
 */
const CODE_ONLY_TYPES = DEFAULT_METADATA_TYPE_REGISTRY
    .filter((e) => !e.allowRuntimeCreate && !e.allowEnvironmentOverlay)
    .map((e) => e.type);

/**
 * Schema-VALID bodies, straight from the issue's repro. This matters: a
 * minimal payload 422s on spec validation first, which is exactly what made
 * the missing gate easy to miss — only a body the schema accepts proves the
 * refusal came from the registry consult.
 */
const PROBES: Record<string, { name: string; item: Record<string, unknown> }> = {
    // `job` was the first flagged type (#4509), until ADR-0153 D11 opened its
    // `pull` run form to a runtime writer. A job that runs code is still refused,
    // by the save door's own rule: the D11 block at the end of this file.
    // `agent` was flagged here (ADR-0063 §2) until ADR-0164 D1 made it
    // runtime-creatable within the customer-agent bounds; its door is the
    // authoring gate (`agent-authoring-withdrawn`), not this refusal.
    // [#5961] `capability` was the third flagged type, until #35157 made it
    // runtime-creatable (an unmanaged install copies an app's capabilities
    // into environment rows); its door is pinned in
    // `protocol.capability-write-door.test.ts`.
    // [#5488] The fourth flagged type. `api` declared `allowRuntimeCreate:
    // true` and the runtime never honoured it: `matchEndpoint` reads
    // `MetadataManager.listForIndex('api')` (the manager's registry plus its
    // filesystem/memory loaders), while a runtime write lands in
    // `sys_metadata` — so `PUT /api/v1/meta/api/:name` answered 200 "Saved"
    // and the declared route 404'd forever. ADR-0049 enforce-or-remove, ruled
    // REMOVE on 2026-08-07. Endpoints are authored as stack artifacts
    // (`**/*.api.ts`) and shipped through `publishPackage`, which is untouched.
    //
    // Schema-valid on purpose, like the three above — and here it carries
    // extra weight: `api` gained `ApiEndpointSchema` in #5271, so a minimal
    // body would 422 before the registry consult and the probe would prove
    // nothing about the code-only gate.
    api: {
        name: 'rc3_api_probe',
        item: {
            name: 'rc3_api_probe',
            path: '/api/v1/apps/example_namespace/probe',
            method: 'GET',
            type: 'object_operation',
            target: 'example_object',
            objectParams: { object: 'example_object', operation: 'find' },
        },
    },
    // [#7893] The fifth flagged type, maintainer-ruled 2026-08-12. `field`
    // declared `allowRuntimeCreate: true` and the platform never built the read
    // path: a `field` write mints a SEPARATE `sys_metadata` row keyed
    // `('field', '<object>.<name>')`, and nothing composes fragment rows into
    // their parent — measured end-to-end, `PUT /meta/field/showcase_task.zz_probe`
    // answered 200 `state=active` while `GET /meta/object/showcase_task` never
    // listed the field. ADR-0049 enforce-or-remove, ruled REMOVE.
    //
    // ⚠️ The name is DOTTED because that is the only shape this type is ever
    // addressed by (`<object>.<field>`); a bare name would probe a spelling no
    // caller uses. The parent is deliberately an object NO artifact ships, so
    // the write is classified `runtime-only` (a CREATE) and earns
    // `NOT_CREATABLE` — an artifact-backed parent would take #7743's
    // `isNestedArtifactField` path and answer `NOT_OVERRIDABLE` instead, which
    // is a different gate and stays untouched by this card.
    //
    // Schema-valid on purpose, like the four above: `field` resolves
    // `FieldSchema`, so a malformed body would 422 before the registry consult
    // and the probe would prove nothing about the code-only gate.
    //
    // [#21470] And NAMELESS on purpose: the row is named `<object>.<field>`,
    // which a dot-free `FieldSchema` `name` can never spell, so a body `name`
    // would now be refused by the write doors' name judge (`VALIDATION_ERROR`
    // / 400) once the hatch below opens the door — a different refusal from
    // the one this probe measures. `FieldSchema` does not require `name`.
    field: {
        name: 'rc3_field_probe.zz_probe',
        item: {
            label: 'Probe',
            type: 'text',
        },
    },
    // `picklist` is package-owned (`allowRuntimeCreate: false`): a shared option
    // list ships in a package (`*.picklist.ts`), and a per-org overlay is a later
    // phase. Schema-valid for the same reason as the rest.
    picklist: {
        name: 'rc3_picklist_probe',
        item: {
            name: 'rc3_picklist_probe',
            label: 'Probe',
            options: [{ label: 'One', value: 'one' }],
        },
    },
    // [ADR-0131 D6] `sharing_rule`, regime C: a sharing rule is a package's
    // declaration or an organization's `sys_sharing_rule` row, and a runtime
    // `sys_metadata` item was a third source past the same-name guard and the
    // organization wall. Schema-valid for the same reason as the rest.
    sharing_rule: {
        name: 'rc3_sharing_rule_probe',
        item: {
            type: 'criteria',
            name: 'rc3_sharing_rule_probe',
            label: 'Probe',
            object: 'task',
            condition: "record.status == 'open'",
            accessLevel: 'read',
            sharedWith: { type: 'position', value: 'probe_position' },
            active: true,
        },
    },
    // [ADR-0142 D1/D5] `queue` and `assignment_rule`, regime C like
    // `sharing_rule`: a stack's declaration, or (for a queue) an
    // organization's `sys_queue` row, never a runtime `sys_metadata` item.
    queue: {
        name: 'rc3_queue_probe',
        item: {
            name: 'rc3_queue_probe',
            label: 'Probe',
            members: [{ type: 'position', value: 'probe_position' }],
        },
    },
    assignment_rule: {
        name: 'rc3_assignment_rule_probe',
        item: {
            name: 'rc3_assignment_rule_probe',
            label: 'Probe',
            object: 'task',
            entries: [{ name: 'all_rows', assignTo: { type: 'queue', value: 'rc3_queue_probe' } }],
        },
    },
};

/** [#38174] An installed writable package a create names, and the `task` object its items bind. */
const TEST_PKG = 'test_pkg';
const TASK_IN_TEST_PKG = { name: 'task', label: 'Task', _packageId: TEST_PKG, fields: { name: { name: 'name', type: 'text', label: 'Name' } } };

function makeStubEngine(artifacts: Array<{ type: string; name: string }> = []) {
    const rows = new Map<string, Row>();
    let nextId = 0;
    const artifactKeys = new Set(artifacts.map((a) => `${a.type}|${a.name}`));
    const keyOf = (w: Record<string, unknown>) =>
        `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;
    // #5264 — every write the engine is asked for, in order. `rows` alone
    // cannot tell the two persistence routes apart (both end at
    // `insert('sys_metadata', …)`); the tell is whether a
    // `sys_metadata_history` append came with it. See the #5264 block below.
    const writes: Array<{ op: 'insert' | 'update' | 'delete'; table: string }> = [];
    const engine: any = {
        async findOne(_t: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(_t, opts);
            for (const row of rows.values()) {
                if (opts.where.type !== undefined && row.type !== opts.where.type) continue;
                if (opts.where.name !== undefined && row.name !== opts.where.name) continue;
                return row;
            }
            return null;
        },
        async find() { return []; },
        async insert(_t: string, data: Record<string, unknown>) {
            writes.push({ op: 'insert', table: _t });
            if (_t !== 'sys_metadata') return { id: 'side_effect_skip' };
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, opts?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, opts);
            writes.push({ op: 'update', table: _t });
            return { id: null };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            writes.push({ op: 'delete', table: _t });
            return { deleted: 0 };
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            // [#38174] A create names an installed writable package (ADR-0070
            // D1), and an item bound to `task` is judged inside its closure.
            listItems: (type: string) => (type === 'object' ? [TASK_IN_TEST_PKG] : []),
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
            getItem: () => undefined,
            // `isArtifactBacked` prefers this lookup — a hit here means the
            // name is shipped by a code package (`_packageId` provenance).
            getArtifactItem: (type: string, name: string) =>
                artifactKeys.has(`${type}|${name}`) ? { name, _packageId: 'showcase' } : undefined,
        },
    };
    return { engine, rows, writes };
}

/**
 * The two kernel shapes this issue is about.
 *
 *  • `single-kernel`   — `environmentId` undefined. The CLI lightweight
 *    assembler / showcase topology, where the gate never ran (the bug).
 *  • `project-kernel`  — `environmentId` set. Cloud per-env kernels, where
 *    the gate already ran (the pin).
 */
const KERNELS: Array<{ label: string; environmentId?: string }> = [
    { label: 'single-kernel (no environmentId)' },
    { label: 'project-kernel (environmentId set)', environmentId: 'env_test' },
];

function makeProtocol(environmentId?: string, artifacts?: Array<{ type: string; name: string }>) {
    const { engine, rows, writes } = makeStubEngine(artifacts);
    const protocol = new ObjectStackProtocolImplementation(
        engine,
        () => new Map(),
        environmentId,
    ) as any;
    return { protocol, rows, writes };
}

const metaRows = (rows: Map<string, Row>) => Array.from(rows.values());

describe('code-only metadata types are refused on every kernel (#5086)', () => {
    beforeEach(() => {
        delete process.env.OS_METADATA_WRITABLE;
        // Two memoised readers of the same env var — the protocol's gate and
        // the repository's `assertAllowed`. Both must be reset or the second
        // one answers from a stale parse.
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        resetEnvWritableMetadataTypes();
    });
    afterEach(() => {
        delete process.env.OS_METADATA_WRITABLE;
        // Two memoised readers of the same env var — the protocol's gate and
        // the repository's `assertAllowed`. Both must be reset or the second
        // one answers from a stale parse.
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        resetEnvWritableMetadataTypes();
    });

    // ── the flags are data: keep the suite honest about new ones ──────────

    it('covers every code-only type the registry declares', () => {
        // Today: api (#5488, ADR-0049 remove side — the maintainer
        // ruling of 2026-08-07 withdrew a runtime create door the endpoint
        // matcher could never read) and field (#7893, the same remove side —
        // ruled 2026-08-12; a `field` write minted a standalone row nothing
        // ever composed into its parent object). When a sixth type is flagged,
        // this fails until it has a schema-valid probe above — which is the
        // whole cost of covering it, and is exactly what happened when
        // `capability` joined, again when `api` did, and again for `field`:
        // this assertion and the generated cases went red on the spec-side
        // registry edit alone, before a line of this file was touched. That
        // auto-enrolment is the point of deriving the set instead of listing it
        // (Prime Directive #8).
        expect(CODE_ONLY_TYPES.length).toBeGreaterThan(0);
        expect([...CODE_ONLY_TYPES].sort()).toEqual([
            'api', 'assignment_rule', 'field', 'picklist', 'queue', 'sharing_rule',
        ]);
        for (const type of CODE_ONLY_TYPES) {
            expect(PROBES[type], `no probe payload for code-only type '${type}'`).toBeDefined();
        }
    });

    // ── the refusal, per flagged type, on both kernels ────────────────────

    for (const { label, environmentId } of KERNELS) {
        describe(label, () => {
            for (const type of CODE_ONLY_TYPES) {
                const probe = PROBES[type]!;

                it(`refuses a schema-valid ${type} create with the catalogued code`, async () => {
                    const { protocol, rows } = makeProtocol(environmentId);

                    const err = await protocol
                        .saveMetaItem({ type, name: probe.name, item: probe.item })
                        .then(() => null, (e: any) => e);

                    expect(err, 'the write was accepted').not.toBeNull();
                    expect(err.code).toBe('NOT_CREATABLE');
                    expect(err.status).toBe(403);
                    // Names the type and why it is code-only — a refusal the
                    // author can act on without reading the source.
                    expect(err.message).toContain(`'${type}'`);
                    expect(err.message).toContain('allowRuntimeCreate=false');
                    expect(err.message).toContain('code-only');

                    // A gate that refuses AFTER persisting is a log line.
                    expect(metaRows(rows)).toEqual([]);
                });

                it(`refuses an org-scoped ${type} create too`, async () => {
                    // [ADR-0131 D6] Every organization-scoped write is refused
                    // first, before the code-only gate is consulted.
                    const { protocol, rows } = makeProtocol(environmentId);
                    const err = await protocol
                        .saveMetaItem({
                            type,
                            name: probe.name,
                            item: probe.item,
                            organizationId: 'org_alpha',
                        } as any)
                        .then(() => null, (e: any) => e);

                    expect(err?.code).toBe('NOT_OVERRIDABLE');
                    expect(err?.status).toBe(403);
                    expect(metaRows(rows)).toEqual([]);
                });

                it(`refuses a ${type} DRAFT save (Studio's staging door)`, async () => {
                    // #4509 is explicit that Studio must not offer "create" at
                    // all — staging it as a draft first is the same create.
                    const { protocol, rows } = makeProtocol(environmentId);
                    const err = await protocol
                        .saveMetaItem({ type, name: probe.name, item: probe.item, mode: 'draft' })
                        .then(() => null, (e: any) => e);

                    expect(err?.code).toBe('NOT_CREATABLE');
                    expect(metaRows(rows)).toEqual([]);
                });

                it(`refuses overlaying an artifact-backed ${type} with not_overridable`, async () => {
                    // Same verdict, honest reason: the name IS shipped by a
                    // code package, so "you may not overlay it" beats "you may
                    // not create it".
                    const { protocol, rows } = makeProtocol(environmentId, [
                        { type, name: probe.name },
                    ]);
                    const err = await protocol
                        .saveMetaItem({ type, name: probe.name, item: probe.item })
                        .then(() => null, (e: any) => e);

                    expect(err?.code).toBe('NOT_OVERRIDABLE');
                    expect(err.status).toBe(403);
                    expect(err.message).toContain(`${type}/${probe.name}`);
                    expect(metaRows(rows)).toEqual([]);
                });
            }
        });
    }

    // ── no over-blocking: types WITHOUT the flags still save ──────────────

    describe('types the registry does not declare code-only still save', () => {
        it('view (allowEnvironmentOverlay + allowRuntimeCreate) saves on a single kernel', async () => {
            const { protocol, rows } = makeProtocol(undefined);
            const result = await protocol.saveMetaItem({
                type: 'view',
                name: 'rc3_probe_view',
                packageId: TEST_PKG,
                item: {
                    name: 'rc3_probe_view',
                    label: 'Probe',
                    object: 'task',
                    viewKind: 'list', // [#7741] the inline arm requires the object binding pair
                    columns: [{ field: 'name', label: 'Name' }],
                },
            });
            expect(result.success).toBe(true);
            expect(metaRows(rows).length).toBe(1);
        });

        it('hook (allowEnvironmentOverlay:false, allowRuntimeCreate:true) still saves on both kernels', async () => {
            // The two-tier model (ADR-0005 PR-10d.7): no artifact at this name
            // means only `allowRuntimeCreate` is required. This is the case the
            // #5086 gate must NOT catch — it is the difference between "code-only"
            // and "packaged items are locked".
            // [#6190] The per-kernel `organizationId` was incidental scenery —
            // what this case measures is that the #5086 code-only gate does
            // NOT catch a type that merely lacks `allowEnvironmentOverlay`. Since the
            // #6190 ruling an org-scoped write of such a type is refused by a
            // DIFFERENT gate, so passing one here would have measured that
            // refusal instead of this one. The two-kernel matrix, which is the
            // point, is untouched.
            for (const { environmentId } of KERNELS) {
                const { protocol, rows } = makeProtocol(environmentId);
                const result = await protocol.saveMetaItem({
                    type: 'hook',
                    name: 'rc3_probe_hook',
                    packageId: TEST_PKG,
                    // [#21689] A body-carrying hook: the save door refuses a hook
                    // with no `body` (it could never run), and this case measures
                    // the code-only gate, not that refusal.
                    item: { name: 'rc3_probe_hook', object: 'task', events: ['beforeUpdate'], body: { language: 'js', source: 'return;' } },
                });
                expect(result.success).toBe(true);
                expect(metaRows(rows).length).toBe(1);
            }
        });

        it('a plugin-registered type with no static registry entry still saves', async () => {
            // `getMetaTypes()` synthesises those with allowRuntimeCreate:true;
            // the write gate must keep agreeing with what it advertises.
            const { protocol, rows } = makeProtocol(undefined);
            // [#6245] `webhook` resolves a schema through UNREGISTERED_KIND_SCHEMAS,
            // so the probe body must be spec-valid — the door under test
            // (authorization) is unchanged, but a malformed body would 422
            // before proving anything about it. (`theme` was the specimen until
            // commit 35ad101bc retired that kind out of the spelling contract.)
            const result = await protocol.saveMetaItem({
                type: 'webhook',
                name: 'rc3_probe_webhook',
                packageId: TEST_PKG,
                item: { name: 'rc3_probe_webhook', label: 'Probe', object: 'task', triggers: ['create'], url: 'https://example.com/hook' },
            });
            expect(result.success).toBe(true);
            expect(metaRows(rows).length).toBe(1);
        });
    });

    // ── one door, not two: the operator escape hatch still opens ──────────

    describe('OS_METADATA_WRITABLE stays the single escape hatch', () => {
        for (const type of CODE_ONLY_TYPES) {
            it(`unlocks ${type} on a single kernel when the operator sets it`, async () => {
                const probe = PROBES[type]!;
                process.env.OS_METADATA_WRITABLE = type;
                ObjectStackProtocolImplementation.resetEnvWritableCache();
                resetEnvWritableMetadataTypes();

                const { protocol } = makeProtocol(undefined);
                // Only the gate is under test — a later stage may still object
                // to the body, but never with the code-only verdict.
                const err = await protocol
                    .saveMetaItem({ type, name: probe.name, item: probe.item, packageId: TEST_PKG })
                    .then(() => null, (e: any) => e);

                expect(err?.code).not.toBe('NOT_CREATABLE');
                expect(err?.code).not.toBe('NOT_OVERRIDABLE');
            });
        }
    });

    // ── #5264 — one persistence route, and the proof it is the only one ───
    //
    // `saveMetaItem` used to end in a legacy raw-engine branch: `engine.insert`
    // / `engine.update` straight into `sys_metadata`, no `sys_metadata_history`
    // append, no watch event, no `seq`. It ran exactly when
    // `isOverlayAllowed(type) || isRuntimeCreateAllowed(type)` was false —
    // which is the predicate the #5086 gate above throws on, unconditionally,
    // over the same canonicalized type key. #5264 removed the branch.
    //
    // These pins are about the RECEIPT, not the verdict, because the receipt is
    // the only thing that told the two routes apart from outside: the legacy
    // one answered `200 {"success":true,"message":"Saved customization overlay
    // (env-wide) — type=…"}` with no `state=`, no `[seq=…]`, and no history
    // row. That is precisely the answer #5086 caught the showcase giving for a
    // `job`. (#5265 later split the surviving repository sentence in two: the
    // overlay noun is now conditional on `isArtifactBacked`, so a runtime-only
    // save reads `Saved <type> '<name>' (env-wide, state=…) [seq=…]`. The
    // discriminators these pins assert on — `state=` and `[seq=…]` — are on
    // BOTH branches, which is why they are matched here and the noun is not.)
    // They are green before the removal too — a branch nothing reaches
    // is what "dead" means — so they are not a regression test for the
    // deletion; they are the guard that stops a second historyless write path
    // from being introduced, and they fail loudly if the #5086 gate is ever
    // narrowed back to `environmentId !== undefined`.
    describe('#5264 — saveMetaItem persists through the repository or not at all', () => {
        for (const type of CODE_ONLY_TYPES) {
            it(`asks the engine for NOTHING when refusing ${type} on a control-plane kernel`, async () => {
                // The exact condition the deleted branch claimed for itself:
                // "control-plane bootstrap (environmentId === undefined) for
                // non-overlay-allowed types". Driven here on purpose — the
                // refusal lands first, so the write never becomes a write.
                const probe = PROBES[type]!;
                const { protocol, rows, writes } = makeProtocol(undefined);

                const err = await protocol
                    .saveMetaItem({ type, name: probe.name, item: probe.item })
                    .then(() => null, (e: any) => e);

                expect(err?.status).toBe(403);
                expect(metaRows(rows)).toEqual([]);
                // Stronger than "no row landed": no metadata write was even
                // attempted, so there is nothing for a raw-engine path to have
                // done. [#28355] The one engine call the refusal makes is its
                // own `denied` row in the audit trail, and nothing else.
                expect(writes).toEqual([{ op: 'insert', table: 'sys_metadata_audit' }]);
            });
        }

        // One savable type per shape the two-tier model distinguishes.
        const ACCEPTED: Array<{ type: string; item: Record<string, unknown> }> = [
            {
                type: 'view', // allowEnvironmentOverlay + allowRuntimeCreate
                item: {
                    name: 'rc3_receipt_view',
                    label: 'Receipt',
                    object: 'task',
                    viewKind: 'list', // [#7741] the inline arm requires the object binding pair
                    columns: [{ field: 'name', label: 'Name' }],
                },
            },
            {
                type: 'hook', // allowRuntimeCreate only
                // [#21689] With a `body`: the door refuses a hook without one,
                // and this matrix measures the receipt, not that refusal.
                item: { name: 'rc3_receipt_view', object: 'task', events: ['beforeUpdate'], body: { language: 'js', source: 'return;' } },
            },
            {
                type: 'webhook', // no static registry entry (plugin-registered)
                // [#6245] spec-valid body — webhook resolves a schema.
                // (`theme` was the specimen until commit 35ad101bc retired that kind.)
                item: { name: 'rc3_receipt_view', label: 'Receipt', object: 'task', triggers: ['create'], url: 'https://example.com/hook' },
            },
        ];

        for (const { label, environmentId } of KERNELS) {
            for (const { type, item } of ACCEPTED) {
                it(`answers a ${type} save with a repository receipt on a ${label}`, async () => {
                    const { protocol, writes } = makeProtocol(environmentId);

                    // [#6190] Env-wide on both kernels — see the note on the
                    // `hook` case above. The receipt SHAPE (seq / state /
                    // history row) is what this matrix measures, and it does
                    // not vary with the row's org scope.
                    const result = await protocol.saveMetaItem({
                        type,
                        name: 'rc3_receipt_view',
                        packageId: TEST_PKG,
                        item,
                    });

                    expect(result.success).toBe(true);
                    // `seq` and `state` exist only on the repository receipt.
                    expect(typeof result.seq).toBe('number');
                    expect(result.state).toBe('active');
                    expect(result.message).toContain('[seq=');
                    // And the change log really was appended — the legacy
                    // branch's defining omission.
                    expect(writes.some((w) => w.table === 'sys_metadata_history')).toBe(true);
                });
            }
        }

        for (const type of CODE_ONLY_TYPES) {
            it(`routes ${type} back through the repository once OS_METADATA_WRITABLE unlocks it`, async () => {
                // The last leg of the unreachability argument: the escape hatch
                // does not open a second door. Unlocking a type makes
                // `isOverlayAllowed` true, which is the same predicate the
                // repository path is chosen by — so an unlocked save is a
                // repository save, receipt and history row included.
                const probe = PROBES[type]!;
                process.env.OS_METADATA_WRITABLE = type;
                ObjectStackProtocolImplementation.resetEnvWritableCache();
                resetEnvWritableMetadataTypes();

                const { protocol, writes } = makeProtocol(undefined);
                const result = await protocol.saveMetaItem({
                    type,
                    name: probe.name,
                    item: probe.item,
                    packageId: TEST_PKG,
                });

                expect(result.success).toBe(true);
                expect(typeof result.seq).toBe('number');
                expect(result.message).toContain('[seq=');
                expect(writes.some((w) => w.table === 'sys_metadata_history')).toBe(true);
            });
        }
    });
});

/**
 * [ADR-0153 D11, #32063] `job` takes a runtime write for one run form: a `pull`
 * alone, on a deployment that schedules a stored job. The type flag cannot say
 * that, so the save door does (`runtimeJobRefusal`). The restore doors are
 * pinned in `protocol.restore-doors-save-refusal-family.test.ts`, the scheduling
 * in `@objectstack/runtime`.
 */
describe('a runtime-saved job runs a `pull` and nothing else (ADR-0153 D11)', () => {
    const base = { name: 'pull_customers', label: 'Pull customers', schedule: { type: 'interval', intervalMs: 60_000 } };
    const pull = { mapping: 'crm_customers' };
    const body = { language: 'js', source: 'return;' };
    const save = (protocol: any, item: Record<string, unknown>, mode: 'draft' | 'publish') =>
        protocol.saveMetaItem({ type: 'job', name: base.name, packageId: TEST_PKG, item: { ...base, ...item }, mode })
            .then((result: any) => ({ result }), (error: any) => ({ error }));

    for (const { label, environmentId } of KERNELS) {
        for (const mode of ['draft', 'publish'] as const) {
            describe(`${label}, ${mode}`, () => {
                it.each([
                    ['a `handler`', { handler: 'sweep' }],
                    ['a `body`', { body }],
                ])('refuses %s: VALIDATION_ERROR / 400, nothing stored', async (_form, item) => {
                    const { protocol, rows } = makeProtocol(environmentId);
                    protocol.registerMutationProjector('job', async () => {});
                    const { error } = await save(protocol, item, mode);
                    expect({ code: error?.code, status: error?.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
                    expect(error.message).toContain(`'${base.name}'`);
                    expect(error.message).toContain('`pull`');
                    expect(metaRows(rows)).toEqual([]);
                });

                it('refuses a `pull` job where nothing schedules a stored job: NOT_IMPLEMENTED / 501, nothing stored', async () => {
                    const { protocol, rows } = makeProtocol(environmentId);
                    const { error } = await save(protocol, { pull }, mode);
                    expect({ code: error?.code, status: error?.status, refusal: error?.refusal })
                        .toEqual({ code: 'NOT_IMPLEMENTED', status: 501, refusal: true });
                    expect(error.message).toContain('StoredPullJobsPlugin');
                    expect(metaRows(rows)).toEqual([]);
                });

                it('CONTROL: the same `pull` job is stored once a `job` projector is registered', async () => {
                    const { protocol, rows } = makeProtocol(environmentId);
                    protocol.registerMutationProjector('job', async () => {});
                    const { result, error } = await save(protocol, { pull }, mode);
                    expect(error).toBeUndefined();
                    expect(result.success).toBe(true);
                    expect(metaRows(rows)).toHaveLength(1);
                });
            });
        }
    }

    it('a `pull` beside a `handler` stores nothing', async () => {
        const { protocol, rows } = makeProtocol(undefined);
        protocol.registerMutationProjector('job', async () => {});
        const { error } = await save(protocol, { pull, handler: 'sweep' }, 'publish');
        expect(error?.status).toBeGreaterThanOrEqual(400);
        expect(error?.status).toBeLessThan(500);
        expect(metaRows(rows)).toEqual([]);
    });

    it('a projector\'s `notice` reaches the save receipt as `projectionApplied.notice`', async () => {
        const { protocol } = makeProtocol(undefined);
        protocol.registerMutationProjector('job', async () => ({ notice: 'Scheduled work is off.' }));
        const { result } = await save(protocol, { pull }, 'publish');
        expect(result.projectionApplied).toEqual({ success: true, notice: 'Scheduled work is off.' });
    });
});
