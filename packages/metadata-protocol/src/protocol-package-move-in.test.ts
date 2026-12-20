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
import { ProtocolPackageMoveInFacet } from './protocol-package-move-in.js';

const TARGET = 'com.probe.zeta';

const flowRow = (name: string, checksum: string | null = null) => ({
    id: `row-${name}`, type: 'flow', name, state: 'active', package_id: null, member: null, checksum,
    metadata: JSON.stringify({ name, label: name, type: 'autolaunched', nodes: [], edges: [] }),
});

/** A refusal as a door throws one: a 4xx status, and a code when it has one. */
const refusal = (message: string, status: number, code?: string) =>
    Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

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
        findEnvironmentRows: vi.fn(async () => rows),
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

const move = (host: unknown, items: Array<{ type: string; name: string }>, dryRun?: boolean) =>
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
        // A row stored with no version is deleted unpinned.
        expect(deletes[1]).not.toHaveProperty('parentVersion');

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
        id: `row-${name}`, type: 'position', name, state: 'active', package_id: null, member: null, checksum: null,
        metadata: JSON.stringify({ name, label: name }),
    });
    const moveInto = (host: unknown, items: Array<{ type: string; name: string }>) =>
        ProtocolPackageMoveInFacet.moveIntoPackage(host as never, { targetPackageId: ORG, items });

    it('a loose flow is refused WRITABLE_PACKAGE_REQUIRED in phase 0; nothing is deleted or saved', async () => {
        const { host } = orgHost([flowRow('f1'), positionRow('rep')]);
        const answer = await moveInto(host, [{ type: 'flow', name: 'f1' }, { type: 'position', name: 'rep' }]);
        expect(answer.outcome).toBe('refused');
        expect(answer.refused.map((r) => `${r.type}/${r.name}:${r.code}`)).toEqual(['flow/f1:WRITABLE_PACKAGE_REQUIRED']);
        expect(answer.refused[0].error).toMatch(/takes positions and permission sets only/);
        expect(host.facade.deleteMetaItem).not.toHaveBeenCalled();
        expect(host.saveMetaItem).not.toHaveBeenCalled();
    });

    it('a loose position moves in', async () => {
        const { host } = orgHost([positionRow('rep')]);
        const answer = await moveInto(host, [{ type: 'position', name: 'rep' }]);
        expect(answer.outcome).toBe('moved');
        expect(host.saveMetaItem).toHaveBeenCalledWith(expect.objectContaining({ type: 'position', name: 'rep', packageId: ORG }));
    });
});
