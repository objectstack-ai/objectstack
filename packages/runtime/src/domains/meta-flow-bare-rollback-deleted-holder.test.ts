// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3, ruling 7517889498] A type stored per `(package, name)`
 * (measured with `flow`): two packages hold a name, one holder's row is
 * deleted, and the bare doors that address a version (the rollback and the
 * diff naming no package) then address the one remaining row. A version
 * recorded as the deleted holder's is not that row's: the rollback refuses it
 * `404 VERSION_NOT_FOUND` naming the holder, and writes nothing; the diff
 * refuses it the same way. A version recorded before the history row named
 * its package (`package_id` null) follows the sole-holder rule: it restores
 * into the remaining row, as do the remaining holder's own versions.
 *
 * FROM (measured on `main` b9e92a9661 with this rig): the bare rollback to the
 * deleted holder's version answered "Reverted to version 2
 * (package=com.acme.crm.custom)" and the remaining row's body became the
 * deleted holder's.
 *
 * ## The rig
 *
 * A REAL store and protocol (the rig of `meta-object-extension-item.test.ts`):
 * better-sqlite3 `:memory:` behind the real `ObjectQL` engine, the real
 * `sys_metadata*` objects and a real `ObjectStackProtocolImplementation`. The
 * two writable packages are installed through the protocol's package door.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-flow-bare-rollback-'));
    process.env.OS_HOME = home;
});
afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const TEST_PACKAGE_ID = 'objectstack-test';
const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const OTHER = 'com.acme.other';
const TYPE = 'flow';
const NAME = 'shared_flow';

const flowBody = (label: string) => ({
    name: NAME, label, type: 'autolaunched', status: 'active',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
});

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
});

async function boot() {
    const engine = new ObjectQL();
    liveEngines.push(engine);
    engine.registerDriver(new SqlDriver({
        client: 'better-sqlite3',
        connection: { filename: ':memory:' },
        useNullAsDefault: true,
    }), true);
    await engine.init();
    engine.registry.registerObject(SysMetadata as any, TEST_PACKAGE_ID);
    engine.registry.registerObject(SysMetadataHistoryObject as any, TEST_PACKAGE_ID);
    engine.registry.registerObject(SysMetadataAuditObject as any, TEST_PACKAGE_ID);
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    engine.registerApp({ id: BASE, name: 'crm', version: '3.4.1', type: 'app', namespace: 'crm', objects: [] });
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map());
    const p = protocol as any;
    await p.installPackage({
        manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^3' } },
    });
    await p.installPackage({ manifest: { id: OTHER, name: 'other', version: '0.1.0', type: 'app', namespace: 'other' } });
    const save = (packageId: string, label: string) => p.saveMetaItem({ type: TYPE, name: NAME, item: flowBody(label), packageId });
    return { engine, protocol: p, save };
}
type Rig = Awaited<ReturnType<typeof boot>>;

/** The card's arrangement: the pair saves v1 and v3, the other package v2, then the other package's row is deleted. */
async function otherDeleted(): Promise<Rig> {
    const rig = await boot();
    await rig.save(PAIR, 'pair r1');
    await rig.save(OTHER, 'other r1');
    await rig.save(PAIR, 'pair r2');
    await rig.protocol.deleteMetaItem({ type: TYPE, name: NAME, packageId: OTHER });
    return rig;
}

/** The name's stored versions: number, recorded writer, operation and the label its body carries. */
const log = async (rig: Rig) =>
    ((await rig.engine.find('sys_metadata_history', { where: { type: TYPE, name: NAME }, context: { isSystem: true } })) as any[])
        .map((row) => ({
            id: String(row.id),
            version: Number(row.version),
            package_id: row.package_id ?? null,
            op: String(row.operation_type),
            label: row.metadata == null ? null : (JSON.parse(String(row.metadata)).label ?? null),
        }))
        .sort((a, b) => a.version - b.version);
const stored = async (rig: Rig) =>
    ((await rig.engine.find('sys_metadata', { where: { type: TYPE, name: NAME }, context: { isSystem: true } })) as any[])
        .map((row) => ({ package_id: row.package_id ?? null, state: row.state, label: JSON.parse(String(row.metadata)).label }))
        .sort((a, b) => String(a.package_id).localeCompare(String(b.package_id)));
const refusalOf = async (run: () => Promise<unknown>) => {
    try {
        await run();
    } catch (e) {
        return e as any;
    }
    return undefined;
};
const versionLabelled = async (rig: Rig, label: string) => {
    const entries = await log(rig);
    const v = entries.find((row) => row.op !== 'delete' && row.label === label)?.version;
    expect(v, JSON.stringify(entries)).toBeDefined();
    return v!;
};

describe('a slotted type\'s bare rollback and diff after one of two holders is deleted', () => {
    it('the arrangement: each version records its writer, and only the pair\'s row remains', async () => {
        const rig = await otherDeleted();
        expect(await stored(rig)).toEqual([{ package_id: PAIR, state: 'active', label: 'pair r2' }]);
        const entries = await log(rig);
        expect(entries.filter((row) => row.op !== 'delete').map(({ package_id, label }) => ({ package_id, label }))).toEqual([
            { package_id: PAIR, label: 'pair r1' },
            { package_id: OTHER, label: 'other r1' },
            { package_id: PAIR, label: 'pair r2' },
        ]);
    }, 60_000);

    it('a bare rollback to the deleted holder\'s version is refused 404 naming that holder, nothing written', async () => {
        const rig = await otherDeleted();
        const toVersion = await versionLabelled(rig, 'other r1');
        const rowsBefore = await stored(rig);
        const logBefore = await log(rig);

        const caught = await refusalOf(() => rig.protocol.rollbackMetaItem({ type: TYPE, name: NAME, toVersion }));
        expect(caught, 'the rollback was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
        expect(caught.message).toContain(`that version belongs to package '${OTHER}'`);
        expect(await stored(rig)).toEqual(rowsBefore);
        expect(await log(rig)).toEqual(logBefore);
    }, 60_000);

    it('a bare diff naming the deleted holder\'s version is refused 404 naming that holder', async () => {
        const rig = await otherDeleted();
        const fromVersion = await versionLabelled(rig, 'other r1');

        const caught = await refusalOf(() => rig.protocol.diffMetaItem({ type: TYPE, name: NAME, fromVersion }));
        expect(caught, 'the diff was answered').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
        expect(caught.message).toContain(`that version belongs to package '${OTHER}'`);
    }, 60_000);

    it('CONTROL: a bare rollback to the remaining holder\'s own version restores it into its row', async () => {
        const rig = await otherDeleted();
        const toVersion = await versionLabelled(rig, 'pair r1');

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: NAME, toVersion });

        expect(await stored(rig)).toEqual([{ package_id: PAIR, state: 'active', label: 'pair r1' }]);
    }, 60_000);

    it('a bare diff compares the remaining row against its own nearest earlier version, never the deleted holder\'s', async () => {
        const rig = await otherDeleted();
        const own = await versionLabelled(rig, 'pair r1');

        const diff = await rig.protocol.diffMetaItem({ type: TYPE, name: NAME });

        expect(diff.fromVersion).toBe(own);
        expect(diff.changed.find((e: any) => e.path === 'label')).toEqual({ path: 'label', from: 'pair r1', to: 'pair r2' });
    }, 60_000);

    it('a version recorded before the writer was (no package_id) follows the sole-holder rule: it restores into the remaining row', async () => {
        const rig = await otherDeleted();
        const toVersion = await versionLabelled(rig, 'other r1');
        const unrecorded = (await log(rig)).find((row) => row.version === toVersion)!;
        await rig.engine.update('sys_metadata_history', { id: unrecorded.id, package_id: null }, { context: { isSystem: true } } as any);
        expect((await log(rig)).find((row) => row.version === toVersion)?.package_id).toBeNull();

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: NAME, toVersion });

        expect(await stored(rig)).toEqual([{ package_id: PAIR, state: 'active', label: 'other r1' }]);
    }, 60_000);
});
