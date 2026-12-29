// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The move door's facet against a stub host: what it asks the doors, and what
 * it does to the running process when a move stops. The route's answers on a
 * booted stack are pinned in `qa/dogfood/test/package-move-in.dogfood.test.ts`;
 * this file reaches what no booted stack can stage on request — a fault in the
 * middle of a move, an undo that fails, a refusal with no code of its own.
 */

import '@objectstack/lint';
import { describe, it, expect, vi } from 'vitest';
import { hashSpec } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { ProtocolPackageMoveInFacet } from './protocol-package-move-in.js';

const TARGET = 'com.probe.zeta';

const flowRow = (name: string, checksum: string | null = null) => ({
    id: `row-${name}`, type: 'flow', name, state: 'active', package_id: null, bundle_member: null, checksum,
    metadata: JSON.stringify({ name, label: name, type: 'autolaunched', nodes: [], edges: [] }),
});

/** A refusal as a door throws one: a 4xx status, and a code when it has one. */
const refusal = (message: string, status: number, code?: string) =>
    Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

/** One question the door put to the store. */
interface RowsQuery { where: Record<string, unknown>; fields?: readonly string[]; limit?: number; context?: unknown }

/** Whether a stored row answers a filter: equality (an absent column is null), `$in` and `$or`, the shapes this door asks. */
function rowAnswers(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
    return Object.entries(where).every(([key, wanted]) => {
        if (key === '$or') return (wanted as Array<Record<string, unknown>>).some((arm) => rowAnswers(row, arm));
        if (key.startsWith('$')) throw new Error(`[test double] unsupported filter '${key}'`);
        const held = row[key] ?? null;
        if (wanted !== null && typeof wanted === 'object') {
            const { $in: list, ...rest } = wanted as { $in?: unknown[] };
            if (!Array.isArray(list) || Object.keys(rest).length > 0) throw new Error(`[test double] unsupported filter on '${key}'`);
            return list.includes(held);
        }
        return held === wanted;
    });
}

/** The rows a store answers `query` with: filtered, bounded, and only the columns it names. */
function answerRows(rows: ReadonlyArray<Record<string, unknown>>, query: RowsQuery): Array<Record<string, unknown>> {
    const matched = rows.filter((row) => rowAnswers(row, query.where));
    const hits = typeof query.limit === 'number' ? matched.slice(0, query.limit) : matched;
    const { fields } = query;
    return fields === undefined ? hits : hits.map((row) => Object.fromEntries(fields.map((f) => [f, row[f] ?? null])));
}

function stubHost(rows: ReadonlyArray<Record<string, unknown>>, opts: { rollback?: boolean } = {}) {
    const put = vi.fn(async () => undefined);
    const engine: Record<string, unknown> = {
        registry: { getPackage: () => ({ manifest: { namespace: 'zeta' } }), getPackageScopedItem: () => undefined },
    };
    if (opts.rollback !== false) engine.transaction = async (fn: () => Promise<unknown>) => fn();
    const host = {
        engine,
        refuseOrganizationScopedWrite: vi.fn(),
        ensureOverlayIndex: vi.fn(async () => undefined),
        findEnvironmentRows: vi.fn(async (_table: string, query: RowsQuery) => answerRows(rows, query)),
        isArtifactBacked: vi.fn(() => false),
        uninstalledNamedBaseRefusal: vi.fn(() => undefined),
        isWritablePackage: vi.fn(() => true),
        objectNamespacePrefixViolation: vi.fn(() => null),
        objectNamespaceObjectNameClash: vi.fn(() => null),
        classifyObjectContribution: vi.fn(() => ({ kind: 'new' })),
        overlayPackageMismatchError: vi.fn(),
        receiptVersion: vi.fn(async (stored: string) => `token:${stored}`),
        facade: { deleteMetaItem: vi.fn(async () => ({ success: true })) },
        saveMetaItem: vi.fn(async () => ({ success: true })),
        recordPackageCommit: vi.fn(async () => ({ commitId: 'c1' })),
        applyRegistryWriteThrough: vi.fn(async () => undefined),
        runMutationProjector: vi.fn(async () => undefined),
        emitMetadataMutation: vi.fn(),
        storedOverlayEntries: vi.fn((_q: unknown, stored: Array<Record<string, unknown>>) =>
            stored.map((r) => ({ name: r.name, data: JSON.parse(String(r.metadata)) }))),
        getOverlayRepo: vi.fn(() => ({ put })),
    };
    return { host, put };
}

const move = (host: unknown, items: Array<{ type: string; name: string; member?: string }>, dryRun?: boolean) =>
    ProtocolPackageMoveInFacet.moveIntoPackage(host as never, { targetPackageId: TARGET, items, ...(dryRun ? { dryRun } : {}) });

describe('the move door facet (#38150)', () => {
    it('a dry run answers phase 0\'s judgement and calls no door, no projector and no signal', async () => {
        const { host } = stubHost([flowRow('f1')]);
        const answer = await move(host, [{ type: 'flow', name: 'f1' }], true);
        expect(answer.outcome).toBe('would_move');
        expect(answer.moved.map((m) => m.name)).toEqual(['f1']);
        expect(host.facade.deleteMetaItem).not.toHaveBeenCalled();
        expect(host.saveMetaItem).not.toHaveBeenCalled();
        expect(host.recordPackageCommit).not.toHaveBeenCalled();
        expect(host.applyRegistryWriteThrough).not.toHaveBeenCalled();
        expect(host.runMutationProjector).not.toHaveBeenCalled();
        expect(host.emitMetadataMutation).not.toHaveBeenCalled();
    });

    it('each delete names the version phase 0 read, so a write in between answers the delete door\'s conflict', async () => {
        const { host } = stubHost([flowRow('f1', 'h1'), flowRow('f2')]);
        const answer = await move(host, [{ type: 'flow', name: 'f1' }, { type: 'flow', name: 'f2' }]);
        expect(answer.outcome).toBe('moved');
        expect(host.receiptVersion).toHaveBeenCalledWith('h1');
        const deletes = host.facade.deleteMetaItem.mock.calls.map((c: any[]) => c[0]);
        expect(deletes[0]).toMatchObject({ name: 'f1', packageId: null, dropStorage: false, parentVersion: 'token:h1' });
        // [#38301] A row stored with no checksum is named by the version it is
        // served as, the hash of its stored body: never deleted unpinned.
        expect(host.receiptVersion).toHaveBeenCalledWith(hashSpec(JSON.parse(flowRow('f2').metadata), 'flow'));
        expect(deletes[1]).toMatchObject({ name: 'f2', parentVersion: `token:${hashSpec(JSON.parse(flowRow('f2').metadata), 'flow')}` });

        // The conflict the delete door throws is the item's refusal, with its code.
        const raced = stubHost([flowRow('f1', 'h1')]);
        raced.host.facade.deleteMetaItem.mockRejectedValueOnce(
            refusal('Conflict on flow/f1: the version token sent is not the current version', 409, 'METADATA_CONFLICT'));
        const refused = await move(raced.host, [{ type: 'flow', name: 'f1' }]);
        expect(refused.outcome).toBe('refused');
        expect(refused.refused.map((r) => `${r.name}:${r.code}`)).toEqual(['f1:METADATA_CONFLICT']);
        expect(raced.host.saveMetaItem).not.toHaveBeenCalled();
    });

    it('after a rollback, every item the transaction touched is put back in the process: registry, projector and signal', async () => {
        const { host } = stubHost([flowRow('f1'), flowRow('f2')]);
        host.saveMetaItem
            .mockResolvedValueOnce({ success: true })
            .mockRejectedValueOnce(refusal("Flow 'f2' is invalid.", 422, 'VALIDATION_ERROR'));
        const answer = await move(host, [{ type: 'flow', name: 'f1' }, { type: 'flow', name: 'f2' }]);
        expect(answer.outcome).toBe('refused');
        expect(answer.refused).toEqual([{ type: 'flow', name: 'f2', code: 'VALIDATION_ERROR', error: "Flow 'f2' is invalid." }]);

        // The registry is written back at the package-less address, for both.
        const rewrites = host.applyRegistryWriteThrough.mock.calls.map((c: any[]) => c[0]);
        expect(rewrites.map((w: any) => `${w.name}@${w.packageId}<-${w.reboundFrom?.packageId}`).sort())
            .toEqual([`f1@null<-${TARGET}`, `f2@null<-${TARGET}`]);
        // The projector and the signal run again: deleted at the target, restored loose.
        const projected = host.runMutationProjector.mock.calls.map((c: any[]) => `${c[0].name}:${c[0].state}`);
        expect(projected).toEqual(['f2:deleted', 'f2:active', 'f1:deleted', 'f1:active']);
        const signalled = host.emitMetadataMutation.mock.calls.map((c: any[]) => c[0]);
        expect(signalled.map((s: any) => `${s.name}:${s.state}`)).toEqual(['f2:deleted', 'f2:active', 'f1:deleted', 'f1:active']);
        const restoredF1 = host.runMutationProjector.mock.calls.map((c: any[]) => c[0]).find((p: any) => p.name === 'f1' && p.state === 'active');
        expect(restoredF1.body).toMatchObject({ name: 'f1' });
    });

    it('a row stored at any package-less spelling (null, \'\', the sys_metadata sentinel) is loose; a package\'s row is not', async () => {
        // [ADR-0070 D5] The three spellings the retired adopt-orphans door rebound
        // (#38150 PR-B1 removed its objectql pin with the door).
        const { host } = stubHost([
            { ...flowRow('a'), package_id: null },
            { ...flowRow('b'), package_id: '' },
            { ...flowRow('c'), package_id: 'sys_metadata' },
            { ...flowRow('owned'), package_id: 'app.existing' },
        ]);
        const loose = await move(host, [{ type: 'flow', name: 'a' }, { type: 'flow', name: 'b' }, { type: 'flow', name: 'c' }], true);
        expect(loose.outcome).toBe('would_move');
        expect(loose.moved.map((m) => m.name)).toEqual(['a', 'b', 'c']);
        const owned = await move(host, [{ type: 'flow', name: 'owned' }], true);
        expect(owned.refused.map((r) => `${r.name}:${r.code}`)).toEqual(['owned:NOT_LOOSE']);
    });

    it('the platform\'s own record is not loose: refused NOT_LOOSE, and an author\'s row of a package-named body is', async () => {
        // [#37604] A package-less row whose body carries the platform's mark is the
        // record the platform registers at every boot (`isPlatformRecordRow`), not
        // an item an author left behind. The retired adopt-orphans door pinned the
        // same exclusion (#38150 PR-B1 removed its test with the door).
        const platformRow = { ...flowRow('helper'), metadata: JSON.stringify({ name: 'helper', label: 'helper', _provenance: 'platform' }) };
        const { host } = stubHost([platformRow]);
        const answer = await move(host, [{ type: 'flow', name: 'helper' }], true);
        expect(answer.outcome).toBe('refused');
        expect(answer.refused.map((r) => `${r.name}:${r.code}`)).toEqual(['helper:NOT_LOOSE']);

        // Control: a body that names a package is no platform record, and moves.
        const named = { ...flowRow('helper'), metadata: JSON.stringify({ name: 'helper', label: 'helper', _provenance: 'platform', _packageId: 'com.acme.crm' }) };
        const control = stubHost([named]);
        expect((await move(control.host, [{ type: 'flow', name: 'helper' }], true)).outcome).toBe('would_move');
    });

    it('after a rollback, the projector is told when only a flow\'s draft left the target, as the delete door tells it', async () => {
        const draftRow = (type: string) => ({ ...flowRow('f1'), id: `draft-${type}`, type, state: 'draft' });
        for (const [type, told] of [['flow', { deletedState: 'draft' }], ['view', {}]] as const) {
            const { host } = stubHost([{ ...flowRow('f1'), type }, draftRow(type), flowRow('f2')]);
            host.saveMetaItem
                .mockResolvedValueOnce({ success: true })
                .mockResolvedValueOnce({ success: true })
                .mockRejectedValueOnce(refusal("Flow 'f2' is invalid.", 422, 'VALIDATION_ERROR'));
            const answer = await move(host, [{ type, name: 'f1' }, { type: 'flow', name: 'f2' }]);
            expect(answer.outcome, type).toBe('refused');
            const removed = host.runMutationProjector.mock.calls.map((c: any[]) => c[0])
                .filter((event: any) => event.name === 'f1' && event.state === 'deleted');
            // The steps are undone newest first: the draft, then the live body.
            expect(removed.map(({ deletedState }: any) => (deletedState === undefined ? {} : { deletedState })), type).toEqual([told, {}]);
        }
    });

    it('a loose DRAFT moves as a draft: saved into the target in draft mode, never published, and answered states [draft]', async () => {
        // [#23690, ADR-0048] A loose draft moved into a package stays a draft:
        // the save door's draft mode keeps it out of the runtime. The retired
        // adopt-orphans door pinned the same rule (#38150 PR-B1 removed its
        // objectql pin with the door); the booted half is in
        // `package-move-in.dogfood.test.ts`.
        const { host } = stubHost([{ ...flowRow('d1'), state: 'draft' }]);
        const answer = await move(host, [{ type: 'flow', name: 'd1' }]);
        expect(answer.outcome).toBe('moved');
        expect(answer.moved.map((m) => [m.name, m.states])).toEqual([['d1', ['draft']]]);
        const saves = host.saveMetaItem.mock.calls.map((c: any[]) => c[0]);
        expect(saves.map((x: any) => `${x.name}:${x.mode}@${x.packageId}`)).toEqual([`d1:draft@${TARGET}`]);
        expect(host.facade.deleteMetaItem.mock.calls.map((c: any[]) => `${c[0].name}:${c[0].state}`)).toEqual(['d1:draft']);
        // The commit lists the items it publishes; a draft-only item publishes nothing.
        expect(host.recordPackageCommit.mock.calls.map((c: any[]) => c[0].items)).toEqual([[]]);
    });

    it('a draft beside an active row: the active body is published, the draft saved as a draft, states [active, draft]', async () => {
        const active = { ...flowRow('p1'), metadata: JSON.stringify({ name: 'p1', label: 'Published', type: 'autolaunched', nodes: [], edges: [] }) };
        const draft = { ...flowRow('p1'), id: 'row-p1-draft', state: 'draft', metadata: JSON.stringify({ name: 'p1', label: 'Draft', type: 'autolaunched', nodes: [], edges: [] }) };
        const { host } = stubHost([active, draft]);
        const answer = await move(host, [{ type: 'flow', name: 'p1' }]);
        expect(answer.outcome).toBe('moved');
        expect(answer.moved.map((m) => [m.name, m.states])).toEqual([['p1', ['active', 'draft']]]);
        const saves = host.saveMetaItem.mock.calls.map((c: any[]) => c[0]);
        expect(saves.map((x: any) => `${x.item.label}:${x.mode}`)).toEqual(['Published:publish', 'Draft:draft']);
        // CONTROL: an active-only row is published, as every other case here moves it.
        const plain = stubHost([flowRow('a1')]);
        await move(plain.host, [{ type: 'flow', name: 'a1' }]);
        expect(plain.host.saveMetaItem.mock.calls.map((c: any[]) => c[0].mode)).toEqual(['publish']);
    });

    it('a refusal with no code of its own is MOVE_FAILED, its declared sentence quoted', async () => {
        const { host } = stubHost([flowRow('f1')]);
        host.saveMetaItem.mockRejectedValueOnce(refusal('The flow cannot be saved here.', 400));
        const answer = await move(host, [{ type: 'flow', name: 'f1' }]);
        expect(answer.outcome).toBe('refused');
        expect(answer.refused).toEqual([{ type: 'flow', name: 'f1', code: 'MOVE_FAILED', error: 'The flow cannot be saved here.' }]);
    });

    it('a fault that is not a refusal is answered as a 500 fault, its code and text filtered, never as an item\'s refusal', async () => {
        const { host } = stubHost([flowRow('f1')]);
        host.saveMetaItem.mockRejectedValueOnce(Object.assign(new Error('SQLITE_BUSY: database is locked at /var/db'), { code: 'SQLITE_BUSY' }));
        const err: any = await move(host, [{ type: 'flow', name: 'f1' }]).then(() => undefined, (e) => e);
        expect(err?.status).toBe(500);
        expect(err.code).toBe('INTERNAL_ERROR');
        expect(err.message).toContain("Nothing was moved into package 'com.probe.zeta': the move of flow 'f1' failed");
        expect(err.message).not.toContain('SQLITE_BUSY');
        expect(err.message).not.toContain('/var/db');
        // The process is put back all the same.
        expect(host.runMutationProjector.mock.calls.map((c: any[]) => `${c[0].name}:${c[0].state}`)).toEqual(['f1:deleted', 'f1:active']);
    });

    it('a failed package commit is a fault of the commit, not of the last item', async () => {
        const { host } = stubHost([flowRow('f1')]);
        host.recordPackageCommit.mockRejectedValueOnce(refusal('commit refused', 422, 'VALIDATION_ERROR'));
        const err: any = await move(host, [{ type: 'flow', name: 'f1' }]).then(() => undefined, (e) => e);
        expect(err?.status).toBe(500);
        expect(err.message).toContain('recording the package commit failed');
    });

    it('an undo that fails answers a 500 naming what did not go back, never `refused`', async () => {
        // A runtime that cannot roll back: every landed step is undone by hand.
        const { host, put } = stubHost([flowRow('f1'), flowRow('f2')], { rollback: false });
        host.saveMetaItem
            .mockResolvedValueOnce({ success: true })
            .mockRejectedValueOnce(refusal("Flow 'f2' is invalid.", 422, 'VALIDATION_ERROR'));
        put.mockRejectedValueOnce(new Error('disk full'));
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            const err: any = await move(host, [{ type: 'flow', name: 'f1' }, { type: 'flow', name: 'f2' }]).then(() => undefined, (e) => e);
            expect(err?.status).toBe(500);
            expect(err.code).toBeUndefined();
            expect(err.message).toContain('undoing what had already moved failed for flow/f2');
            expect(err.message).not.toContain('flow/f1,');
        } finally {
            error.mockRestore();
        }
        // f1 went back: removed from the target, put back loose, the process replayed loose.
        const undoDeletes = host.facade.deleteMetaItem.mock.calls.map((c: any[]) => c[0]).filter((d: any) => d.packageId === TARGET);
        expect(undoDeletes.map((d: any) => d.name)).toEqual(['f2', 'f1']);
        expect(host.runMutationProjector.mock.calls.map((c: any[]) => `${c[0].name}:${c[0].state}`)).toEqual(['f1:active']);
    });
});

/**
 * [#40333, L2 N1 on #41700] Move-in judges the organization customization
 * package's type gate per item in phase 0, before any write: a loose item of
 * another type is refused there, with the save door's code, and nothing is
 * deleted; a loose position moves in.
 */
describe('move-in into the organization customization package: the type gate before any write', () => {
    const ORG = 'com.objectstack.organization-customization';
    const orgHost = (rows: ReadonlyArray<Record<string, unknown>>) => {
        const stubbed = stubHost(rows);
        (stubbed.host.engine as any).registry.getPackage = (id: string) =>
            id === ORG ? { manifest: { id: ORG, namespace: 'org_customization' } } : undefined;
        return stubbed;
    };
    const positionRow = (name: string) => ({
        id: `row-${name}`, type: 'position', name, state: 'active', package_id: null, bundle_member: null, checksum: null,
        metadata: JSON.stringify({ name, label: name }),
    });
    const moveInto = (host: unknown, items: Array<{ type: string; name: string }>) =>
        ProtocolPackageMoveInFacet.moveIntoPackage(host as never, { targetPackageId: ORG, items });

    it('a loose flow is refused WRITABLE_PACKAGE_REQUIRED in phase 0; nothing is deleted or saved', async () => {
        const { host } = orgHost([flowRow('f1'), positionRow('rep')]);
        const answer = await moveInto(host, [{ type: 'flow', name: 'f1' }, { type: 'position', name: 'rep' }]);
        expect(answer.outcome).toBe('refused');
        expect(answer.refused.map((r) => `${r.type}/${r.name}:${r.code}`)).toEqual(['flow/f1:WRITABLE_PACKAGE_REQUIRED']);
        expect(answer.refused[0].error).toMatch(/takes positions, permission sets, views, object extensions and translations of Users and Organizations only/);
        expect(host.facade.deleteMetaItem).not.toHaveBeenCalled();
        expect(host.saveMetaItem).not.toHaveBeenCalled();
    });

    it.each([['no body', null], ['a body that does not parse', '{']])('a loose flow with %s is judged by its type: refused, and the position beside it stays loose', async (_what, metadata) => {
        const { host } = orgHost([{ ...flowRow('f1'), metadata }, positionRow('rep')]);
        const answer = await moveInto(host, [{ type: 'flow', name: 'f1' }, { type: 'position', name: 'rep' }]);
        expect(answer.outcome).toBe('refused');
        expect(answer.refused.map((r) => `${r.type}/${r.name}:${r.code}`)).toEqual(['flow/f1:WRITABLE_PACKAGE_REQUIRED']);
        expect(host.facade.deleteMetaItem).not.toHaveBeenCalled();
        expect(host.saveMetaItem).not.toHaveBeenCalled();
    });

    it('[#42766] a loose view moves in', async () => {
        const { host } = orgHost([storedRow('view', { name: 'loose_users', label: 'Loose users', object: 'sys_user' })]);
        const answer = await moveInto(host, [{ type: 'view', name: 'loose_users' }]);
        expect(answer.outcome).toBe('moved');
        expect(host.saveMetaItem).toHaveBeenCalledWith(expect.objectContaining({ type: 'view', name: 'loose_users', packageId: ORG }));
    });

    it('[ADR-0146 D3, 2026-12-29] a loose translation moves in when it names Users and Organizations alone, the draft beside it too', async () => {
        const zh = { name: 'zh_cn', locale: 'zh-CN', objects: { sys_user: { label: '同事' } } };
        const { host } = orgHost([storedRow('translation', zh)]);
        expect((await moveInto(host, [{ type: 'translation', name: 'zh_cn' }])).outcome).toBe('moved');
        const wider = orgHost([storedRow('translation', zh), storedRow('translation', { ...zh, apps: { crm: {} } }, { state: 'draft' })]);
        const refused = await moveInto(wider.host, [{ type: 'translation', name: 'zh_cn' }]);
        expect(refused.refused.map((r) => `${r.type}/${r.name}:${r.code}`)).toEqual(['translation/zh_cn:WRITABLE_PACKAGE_REQUIRED']);
        expect(refused.refused[0].error).toContain('This one also carries `apps`');
        expect(wider.host.facade.deleteMetaItem).not.toHaveBeenCalled();
    });

    it('a loose position moves in', async () => {
        const { host } = orgHost([positionRow('rep')]);
        const answer = await moveInto(host, [{ type: 'position', name: 'rep' }]);
        expect(answer.outcome).toBe('moved');
        expect(host.saveMetaItem).toHaveBeenCalledWith(expect.objectContaining({ type: 'position', name: 'rep', packageId: ORG }));
    });
});

/** A stored row of any type, loose and published unless `over` says otherwise. */
const storedRow = (type: string, body: { name: string } & Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    id: `row-${type}-${body.name}-${String(over.state ?? 'active')}-${String(over.bundle_member ?? '')}`,
    type, name: body.name, state: 'active', package_id: null, bundle_member: null, checksum: null,
    metadata: JSON.stringify(body), ...over,
});
const refusals = (answer: { refused: ReadonlyArray<{ type: string; name: string; code: string }> }) =>
    answer.refused.map((r) => `${r.type}/${r.name}:${r.code}`);

/**
 * [#38301] What phase 0 judges, it judges as the real move will: the dry run
 * and the move answer one refusal, and no door runs first.
 */
describe('[#38301] phase 0 asks what the real move would refuse', () => {
    const foreignSet = storedRow('permission', { name: 'sales_set', label: 'Sales', objects: {}, packageId: 'com.probe.plain' });

    it('a permission set whose body names another package is refused VALIDATION_ERROR by the dry run and by the move, and no door runs', async () => {
        for (const dryRun of [true, false]) {
            const { host } = stubHost([foreignSet, flowRow('f1')]);
            const answer = await move(host, [{ type: 'flow', name: 'f1' }, { type: 'permission', name: 'sales_set' }], dryRun);
            expect(answer.outcome, `dryRun: ${dryRun}`).toBe('refused');
            expect(refusals(answer)).toEqual(['permission/sales_set:VALIDATION_ERROR']);
            expect(answer.refused[0].error).toContain('com.probe.plain');
            expect(host.facade.deleteMetaItem).not.toHaveBeenCalled();
            expect(host.saveMetaItem).not.toHaveBeenCalled();
        }
    });

    it('the pending draft of a set is judged beside its published body', async () => {
        const { host } = stubHost([
            storedRow('permission', { name: 'sales_set', label: 'Sales', objects: {} }),
            { ...foreignSet, id: 'row-draft', state: 'draft' },
        ]);
        expect(refusals(await move(host, [{ type: 'permission', name: 'sales_set' }], true))).toEqual(['permission/sales_set:VALIDATION_ERROR']);
    });

    it('CONTROL: a set naming the target, or no package, would move', async () => {
        const { host } = stubHost([
            storedRow('permission', { name: 'own_set', label: 'Own', objects: {}, packageId: TARGET }),
            storedRow('permission', { name: 'plain_set', label: 'Plain', objects: {} }),
        ]);
        expect((await move(host, [{ type: 'permission', name: 'own_set' }, { type: 'permission', name: 'plain_set' }], true)).outcome).toBe('would_move');
    });

    it('an object\'s pending draft that declares a `__c` field is refused, as the save door refuses that draft', async () => {
        const object = (fields: Record<string, unknown>) => ({ name: 'zeta_deal', label: 'Deal', fields });
        const { host } = stubHost([
            storedRow('object', object({ title: { type: 'text' } })),
            storedRow('object', object({ note__c: { type: 'text' } }), { state: 'draft' }),
        ]);
        expect(refusals(await move(host, [{ type: 'object', name: 'zeta_deal' }], true))).toEqual(['object/zeta_deal:VALIDATION_ERROR']);
    });
});

/** [#38301] The set rule reads every body that moves, the pending draft included. */
describe('[#38301] the set rule judges a draft beside its published body', () => {
    const report = (dataset: string) => ({ name: 'pipeline', label: 'Pipeline', type: 'summary', dataset, rows: ['stage'], values: ['total'] });
    const dataset = (name: string, over: Record<string, unknown> = {}) => storedRow('dataset', { name, label: name, object: 'zeta_deal', ...over });
    const published = storedRow('report', report('ds_now'));
    const draft = storedRow('report', report('ds_next'), { state: 'draft' });

    it('a draft that names a loose dataset left behind is refused REFERENCE_LEFT_BEHIND, naming it and the draft', async () => {
        const { host } = stubHost([published, draft, dataset('ds_now'), dataset('ds_next')]);
        const answer = await move(host, [{ type: 'report', name: 'pipeline' }, { type: 'dataset', name: 'ds_now' }]);
        expect(answer.outcome).toBe('refused');
        expect(refusals(answer)).toEqual(['report/pipeline:REFERENCE_LEFT_BEHIND']);
        expect(answer.refused[0].references).toEqual([{ type: 'dataset', name: 'ds_next' }]);
        expect(answer.refused[0].error).toMatch(/^The pending draft of report 'pipeline' names dataset 'ds_next'/);
        expect(host.facade.deleteMetaItem).not.toHaveBeenCalled();
    });

    it('CONTROL: with what both bodies name selected, the item moves', async () => {
        const { host } = stubHost([published, draft, dataset('ds_now'), dataset('ds_next')]);
        const answer = await move(host, [
            { type: 'report', name: 'pipeline' }, { type: 'dataset', name: 'ds_now' }, { type: 'dataset', name: 'ds_next' },
        ]);
        expect(answer.outcome).toBe('moved');
        expect(answer.moved.map((m) => `${m.name}:${m.states.join('+')}`)).toEqual(['pipeline:active+draft', 'ds_now:active', 'ds_next:active']);
    });

    it('both bodies naming what stays behind is one refusal listing both, worded for the item', async () => {
        const { host } = stubHost([published, draft, dataset('ds_now'), dataset('ds_next')]);
        const answer = await move(host, [{ type: 'report', name: 'pipeline' }], true);
        expect(answer.refused).toHaveLength(1);
        expect(answer.refused[0].references).toEqual([{ type: 'dataset', name: 'ds_now' }, { type: 'dataset', name: 'ds_next' }]);
        expect(answer.refused[0].error).toMatch(/^The report 'pipeline' names/);
    });

    it('the platform\'s own record is no loose item left behind: naming it refuses nothing', async () => {
        const { host } = stubHost([published, dataset('ds_now', { _provenance: 'platform' })]);
        expect((await move(host, [{ type: 'report', name: 'pipeline' }], true)).outcome).toBe('would_move');
    });
});

/**
 * [#38301] A bundled item is stored a row per member, in `bundle_member`. The
 * door moves the one member a request names, else the canonical one.
 */
describe('[#38301] a bundled item moves by the member its row holds', () => {
    const template = (locale: string, over: Record<string, unknown> = {}) => storedRow(
        'email_template', { name: 'welcome', label: `Welcome ${locale}`, locale, subject: locale },
        { bundle_member: locale === 'en-US' ? null : locale, ...over },
    );
    // Stored first: a read that takes any row of the name takes this one.
    const rows = [template('zh-CN'), template('en-US')];
    const savedLocales = (host: ReturnType<typeof stubHost>['host']) => host.saveMetaItem.mock.calls.map((c: any[]) => c[0].item.locale);
    const deletedMembers = (host: ReturnType<typeof stubHost>['host']) => host.facade.deleteMetaItem.mock.calls.map((c: any[]) => c[0].member);

    it('naming no member moves the canonical member, whichever row is stored first; the others stay loose', async () => {
        for (const member of [undefined, 'en-US']) {
            const { host } = stubHost(rows);
            const answer = await move(host, [{ type: 'email_template', name: 'welcome', ...(member ? { member } : {}) }]);
            expect(answer.outcome).toBe('moved');
            expect(savedLocales(host)).toEqual(['en-US']);
            expect(deletedMembers(host)).toEqual([undefined]);
            expect(host.recordPackageCommit.mock.calls.map((c: any[]) => c[0].items)).toEqual([[
                { type: 'email_template', name: 'welcome', existedBefore: false, prevVersion: null },
            ]]);
        }
    });

    it('a named member moves that member', async () => {
        const { host } = stubHost(rows);
        const answer = await move(host, [{ type: 'email_template', name: 'welcome', member: 'zh-CN' }]);
        expect(answer.outcome).toBe('moved');
        expect(answer.moved.map((m) => m.member)).toEqual(['zh-CN']);
        expect(savedLocales(host)).toEqual(['zh-CN']);
        expect(deletedMembers(host)).toEqual(['zh-CN']);
        expect(host.recordPackageCommit.mock.calls.map((c: any[]) => c[0].items[0].member)).toEqual(['zh-CN']);
    });

    it('every member selected moves the bundle whole, the canonical one listed once however it is named', async () => {
        const { host } = stubHost(rows);
        const item = { type: 'email_template', name: 'welcome' };
        const answer = await move(host, [item, { ...item, member: 'en-US' }, { ...item, member: 'zh-CN' }]);
        expect(answer.outcome).toBe('moved');
        expect(savedLocales(host)).toEqual(['en-US', 'zh-CN']);
    });

    it('a member with no loose row is refused NOT_LOOSE: another member is never moved in its place', async () => {
        const { host } = stubHost([template('zh-CN')]);
        for (const item of [{ type: 'email_template', name: 'welcome' }, { type: 'email_template', name: 'welcome', member: 'fr-FR' }]) {
            const answer = await move(host, [item]);
            expect(refusals(answer)).toEqual(['email_template/welcome:NOT_LOOSE']);
        }
        // Nor does a member name an item of a type that has none.
        const flows = stubHost([flowRow('f1')]);
        expect(refusals(await move(flows.host, [{ type: 'flow', name: 'f1', member: 'zh-CN' }]))).toEqual(['flow/f1:NOT_LOOSE']);
        expect(host.facade.deleteMetaItem).not.toHaveBeenCalled();
    });
});

/** [#38301] What phase 0 asks the store for: the filter is the store's work, never the process's. */
describe('[#38301] phase 0 reads what it judges and no more', () => {
    const PACKAGE_LESS = [{ package_id: null }, { package_id: '' }, { package_id: 'sys_metadata' }];
    const queries = (host: ReturnType<typeof stubHost>['host']) => host.findEnvironmentRows.mock.calls.map((c) => c[1]);

    it('the bodies read are the asked names\' package-less rows; an item that can name nothing asks nothing else', async () => {
        const { host } = stubHost([flowRow('f1'), flowRow('f2'), { ...flowRow('f1'), id: 'bound', package_id: 'app.existing' }]);
        await move(host, [{ type: 'position', name: 'rep' }, { type: 'position', name: 'lead' }], true);
        expect(queries(host)).toEqual([{
            where: { type: { $in: ['position', 'positions'] }, name: { $in: ['rep', 'lead'] }, $or: PACKAGE_LESS },
            context: { isSystem: true },
        }]);
    });

    it('the loose items left behind are read by address, without a body; a body is read only for a name an item writes', async () => {
        const rows = [
            storedRow('report', { name: 'pipeline', label: 'Pipeline', type: 'summary', dataset: 'ds_now' }),
            storedRow('dataset', { name: 'ds_now', label: 'Now', object: 'zeta_deal' }),
            storedRow('dataset', { name: 'ds_other', label: 'Other', object: 'zeta_deal' }),
        ];
        const { host } = stubHost(rows);
        expect(refusals(await move(host, [{ type: 'report', name: 'pipeline' }], true))).toEqual(['report/pipeline:REFERENCE_LEFT_BEHIND']);
        const [asked, behind, confirmed, ...more] = queries(host);
        expect(more).toEqual([]);
        expect(asked.where).toMatchObject({ name: { $in: ['pipeline'] }, $or: PACKAGE_LESS });
        expect(behind.where).toMatchObject({ state: 'active', $or: PACKAGE_LESS });
        expect((behind.where.type as { $in: string[] }).$in).toContain('dataset');
        expect(behind.fields).toEqual(['id', 'type', 'name', 'package_id', 'state']);
        expect(confirmed.where).toEqual({
            state: 'active', type: { $in: ['dataset', 'datasets'] }, name: { $in: ['ds_now'] }, $or: PACKAGE_LESS,
        });
    });
});

/**
 * [#38301] The three targets the door is asked about besides a plain base,
 * judged by the protocol's own predicates over a registry that holds them (a
 * dry run, so the door's own judgement and nothing else). The route refuses a
 * read-only target ahead of the protocol with the same code
 * (`packages-readonly-remedy-pair-route.test.ts`, `move items into`).
 */
describe('[#38301] a read-only, a disabled and a `.custom` target', () => {
    const BASE = 'com.probe.shipped';
    const PAIR = `${BASE}.custom`;
    const DISABLED = 'com.probe.off';
    const packages: Record<string, unknown> = {
        [BASE]: { enabled: true, manifest: { id: BASE, namespace: 'shipped' } },
        [PAIR]: { enabled: true, manifest: { id: PAIR, namespace: 'shipped_custom' } },
        [DISABLED]: { enabled: false, status: 'disabled', manifest: { id: DISABLED, namespace: 'off' } },
    };
    const rows = [flowRow('f1'), ...['deal', 'shipped_custom_deal'].map((name) => storedRow('object', { name, label: name, fields: { title: { type: 'text' } } }))];
    const dryRun = (targetPackageId: string, items: Array<{ type: string; name: string }>) => {
        const engine = {
            manifests: new Map([[BASE, (packages[BASE] as { manifest: unknown }).manifest]]),
            registry: {
                getPackage: (id: string) => packages[id],
                getAllPackages: () => Object.values(packages),
                getItem: () => undefined,
                listItems: () => [],
            },
            find: async (table: string, query: RowsQuery) => {
                const hits = table === 'sys_metadata' ? answerRows(rows, { ...query, limit: undefined }) : [];
                return typeof query?.limit === 'number' ? hits.slice(0, query.limit) : hits;
            },
        };
        return new ObjectStackProtocolImplementation(engine as never).moveIntoPackage({ targetPackageId, items, dryRun: true });
    };

    it('read-only: every item is refused WRITABLE_PACKAGE_REQUIRED', async () => {
        const answer = await dryRun(BASE, [{ type: 'flow', name: 'f1' }, { type: 'object', name: 'deal' }]);
        expect(answer.outcome).toBe('refused');
        expect(refusals(answer)).toEqual(['flow/f1:WRITABLE_PACKAGE_REQUIRED', 'object/deal:WRITABLE_PACKAGE_REQUIRED']);
    });

    it('disabled: taken as a save into it is; no code refuses it', async () => {
        const answer = await dryRun(DISABLED, [{ type: 'flow', name: 'f1' }]);
        expect(answer.refused).toEqual([]);
        expect(answer.outcome).toBe('would_move');
    });

    it('`.custom`: takes a loose item, an object by the pair\'s own prefix, else NAMESPACE_PREFIX', async () => {
        const taken = await dryRun(PAIR, [{ type: 'flow', name: 'f1' }, { type: 'object', name: 'shipped_custom_deal' }]);
        expect(taken.refused).toEqual([]);
        expect(taken.outcome).toBe('would_move');
        expect(refusals(await dryRun(PAIR, [{ type: 'object', name: 'deal' }]))).toEqual(['object/deal:NAMESPACE_PREFIX']);
    });
});

/**
 * [#44489] The set rule judges the names a package reads for itself. A
 * permission set is read by name in the environment catalog, so a loose
 * position, allowlist or book audience moves without the set it names.
 */
describe('[#44489] a permission set left behind refuses no move', () => {
    const NAMING = [
        storedRow('position', { name: 'desk_lead', label: 'Lead', permissionSets: ['desk_set'] }),
        storedRow('permission', { name: 'desk_delegate', label: 'Delegate', objects: {}, adminScope: { businessUnit: 'emea', assignablePermissionSets: ['desk_set'] } }),
        storedRow('book', { name: 'desk_manual', label: 'Manual', audience: { permissionSet: 'desk_set' }, groups: [] }),
    ];
    const rows = [...NAMING, storedRow('permission', { name: 'desk_set', label: 'Desk', objects: {} })];

    it.each(NAMING.map((row) => [row.type, row.name]))('a loose %s that names a loose set would move', async (type, name) => {
        const { host } = stubHost(rows);
        const answer = await move(host, [{ type, name }], true);
        expect(answer.outcome).toBe('would_move');
        expect(answer.refused).toEqual([]);
    });

    it('CONTROL: a translation keyed by the loose set is judged as before', async () => {
        const { host } = stubHost([...rows, storedRow('translation', { name: 'desk_zh', permissions: { desk_set: { label: 'Desk' } } })]);
        const answer = await move(host, [{ type: 'translation', name: 'desk_zh' }], true);
        expect(refusals(answer)).toEqual(['translation/desk_zh:REFERENCE_LEFT_BEHIND']);
        expect(answer.refused[0].references).toEqual([{ type: 'permission', name: 'desk_set' }]);
    });
});
