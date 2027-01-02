// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D8 rows R8, R9, R10, R11; epic #31527 child S3] The automation
 * service's stored references gain the package that holds the item they name,
 * measured on a REAL `ObjectQL` engine over a real SQL driver (better-sqlite3
 * `:memory:`) — the null filter, the keyset walk, the single-column write and
 * the copy under the scoped key are the driver's own answers — and a REAL
 * `SchemaRegistry` asked through the resolver the plugin attaches
 * (`flowNameResolver`, `connectorNameResolver`): packages installed through
 * `installPackage`, their items in each package's composite slot, an
 * environment item in the package-less bare slot.
 *
 * The holder is D8's: the item's ONE holder in this environment (the D3 rule
 * asked with no caller, `AutomationEngine.flowHolder`). An environment
 * override of P's flow is P's item overlaid, never a second item, so a paused
 * run of it — and its dispatch key — binds to P (seat ruling Q3).
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { ObjectQL, SchemaRegistry } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import type { CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { flowNameResolver } from './plugin.js';
import { connectorNameResolver } from './connector-package-scope.js';
import { SysAutomationRun } from './sys-automation-run.object.js';
import { SysFlowCredential } from './sys-flow-credential.object.js';
import { SysConnectorConnection } from './sys-connector-connection.object.js';
import { SysFlowDispatch } from './sys-flow-dispatch.object.js';
import {
    STORED_AUTOMATION_REFERENCES,
    backfillStoredReferencePackages,
    backfillStoredReferencePackagesAtBoot,
    storedReferenceHolderOf,
    type StoredReferenceType,
} from './stored-reference-package-backfill.js';
import {
    FLOW_DISPATCH_RETENTION_MS,
    bareDispatchKeyFlow,
    rekeyFlowDispatchesByPackage,
    scopedDispatchKey,
} from './flow-dispatch-key-package-backfill.js';
import { InMemoryFlowDispatchStore, ObjectStoreFlowDispatchStore } from './flow-dispatch-store.js';

const ORG = 'org_a';
const SYS_ORG = { isSystem: true, tenantId: ORG } as const;
const SYSTEM_CTX = { isSystem: true } as const;

const [RUNS, CREDENTIALS, CONNECTIONS] = STORED_AUTOMATION_REFERENCES;

/** Packages. */
const P = 'com.acme.p';
const A = 'com.acme.alpha';
const B = 'com.acme.beta';

/** Flow names. */
const ONE_HOLDER = 'invoice_reminder'; // shipped by A alone
const OVERRIDDEN = 'nightly_digest'; // shipped by P, overridden by the environment
const TWO_HOLDERS = 'shared_sync'; // shipped by A and by B (a pre-phase-1 clash)
const ENV_FLOW = 'my_flow'; // authored in the environment
const NOBODY = 'retired_flow'; // nothing declares it any more

const manifest = (id: string) => ({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()! }) as never;

function silentLogger(): any {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
}

let registry: SchemaRegistry;
let automation: AutomationEngine;
let holderOf: (type: StoredReferenceType, name: string) => ReturnType<typeof storedReferenceHolderOf>;

beforeEach(() => {
    registry = new SchemaRegistry();
    registry.logLevel = 'silent';
    for (const id of [P, A, B]) registry.installPackage(manifest(id), 'code');
    const flow = (name: string) => ({ name, label: name, type: 'autolaunched', nodes: [], edges: [] });
    const ship = (packageId: string, name: string) =>
        registry.registerItem('flow', { ...flow(name), _packageId: packageId }, 'name' as never, packageId);
    ship(A, ONE_HOLDER);
    ship(P, OVERRIDDEN);
    // The environment's override of P's flow: a package-less row in the bare slot.
    registry.registerItem('flow', { ...flow(OVERRIDDEN), _provenance: 'org' }, 'name' as never);
    ship(A, TWO_HOLDERS);
    ship(B, TWO_HOLDERS);
    registry.registerItem('flow', { ...flow(ENV_FLOW), _provenance: 'org' }, 'name' as never);

    const connector = (name: string) => ({ name, label: name, type: 'api', authentication: { type: 'none' }, actions: [] });
    registry.registerItem('connector', { ...connector('billing'), _packageId: A }, 'name' as never, A);
    registry.registerItem('connector', { ...connector('mailer'), _packageId: A }, 'name' as never, A);
    registry.registerItem('connector', { ...connector('mailer'), _packageId: B }, 'name' as never, B);
    registry.registerItem('connector', { ...connector('my_api'), _provenance: 'org' }, 'name' as never);

    const ctx = { getService(name: string) { if (name === 'objectql') return { registry }; throw new Error(`no ${name}`); } } as any;
    automation = new AutomationEngine(silentLogger());
    automation.setFlowNameResolver(flowNameResolver(ctx));
    const connectorHolder = connectorNameResolver(ctx);
    // The plugin's holderOf, verbatim (`registerStoredReferenceBackfill`).
    holderOf = (type, name) =>
        storedReferenceHolderOf(type === 'flow'
            ? automation.durableFlowHolder(name)
            : connectorHolder(name, null, { includeDisabledPackages: true }));
});

const engines: ObjectQL[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    while (engines.length) {
        try { await engines.pop()?.destroy(); } catch { /* noop */ }
    }
});

/** A reversible stand-in KMS: `sys_flow_credential.value` is a secret, and the engine refuses cleartext. */
function fakeCrypto(): ICryptoProvider {
    let n = 0;
    return {
        async encrypt(plain: string): Promise<CryptoHandle> {
            n += 1;
            return { id: `sec_${n}`, kmsKeyId: 'test', alg: 'test-rev', version: 1, ciphertext: [...plain].reverse().join('') };
        },
        async decrypt(handle: CryptoHandle): Promise<string> {
            return [...handle.ciphertext].reverse().join('');
        },
        async rotateKey(handle: CryptoHandle): Promise<CryptoHandle> {
            return { ...handle, version: handle.version + 1 };
        },
        digest: (plain: string) => `d:${plain.length}`,
        keyedDigest: async (plain: string) => `k:${plain.length}`,
    } as ICryptoProvider;
}

async function boot(): Promise<ObjectQL> {
    const engine = new ObjectQL();
    engine.registerDriver(
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
        true,
    );
    await engine.init();
    engine.registerApp({
        id: 'com.objectstack.qa.automation-stored-reference-package',
        name: 'Automation stored-reference package column',
        version: '1.0.0',
        type: 'plugin',
        scope: 'system',
        objects: [SysSecret, SysAutomationRun, SysFlowCredential, SysConnectorConnection, SysFlowDispatch],
    } as any);
    await engine.syncSchemas();
    engine.setCryptoProvider(fakeCrypto());
    engines.push(engine);
    return engine;
}

async function column(engine: ObjectQL, object: string, packageColumn: string): Promise<Record<string, unknown>> {
    const rows = (await engine.find(object, { where: {}, context: SYSTEM_CTX })) as Array<Record<string, unknown>>;
    return Object.fromEntries(rows.map((r) => [String(r.id), r[packageColumn] ?? null]));
}

const NOW = '2026-11-09T00:00:00.000Z';
const run = (id: string, flowName: string, status: string, extra: Record<string, unknown> = {}) => ({
    id, flow_name: flowName, status, started_at: NOW, created_at: NOW, ...extra,
});

describe('the holder is the item\'s one holder in this environment (D8, seat ruling Q3)', () => {
    it('reads each flow shape as D3 answers a caller with no package', () => {
        expect(holderOf('flow', ONE_HOLDER)).toEqual({ kind: 'package', packageId: A });
        expect(holderOf('flow', OVERRIDDEN)).toEqual({ kind: 'package', packageId: P });
        expect(holderOf('flow', TWO_HOLDERS)).toEqual({
            kind: 'ambiguous', candidates: [`package "${A}"`, `package "${B}"`],
        });
        expect(holderOf('flow', ENV_FLOW)).toEqual({ kind: 'environment' });
        expect(holderOf('flow', NOBODY)).toEqual({ kind: 'unheld' });
        // ⛔ Not the caller's answer: nothing is armed here, so armedFlowPackage knows nothing.
        expect(automation.armedFlowPackage(OVERRIDDEN)).toBeUndefined();
    });
});

describe('R10 — the dispatch key\'s coordinates (flowDispatchHolder): the bare key is claimed only when one package holds the flow', () => {
    it('one package: scoped to it, bare claimed first; the environment\'s or nobody\'s: bare key, as before', () => {
        expect(automation.flowDispatchHolder(ONE_HOLDER)).toEqual({ packageId: A, claimBare: true });
        expect(automation.flowDispatchHolder(OVERRIDDEN)).toEqual({ packageId: P, claimBare: true });
        expect(automation.flowDispatchHolder(ENV_FLOW)).toEqual({ packageId: null, claimBare: true });
        expect(automation.flowDispatchHolder(NOBODY)).toEqual({ packageId: null, claimBare: true });
    });

    it('the collision guard: a name two packages hold never claims the bare key, and is scoped to the armed body\'s package', () => {
        // Phase 1's registerFlow refuses arming such a name (#31754), so the armed package is answered by a double.
        expect(automation.flowDispatchHolder(TWO_HOLDERS)).toEqual({ packageId: null, claimBare: false });
        // [#38905 item 9] The holder readers are the slot module's, so the double sits on it.
        vi.spyOn((automation as unknown as { slots: { armedFlowPackage(name: string): string | undefined } }).slots, 'armedFlowPackage').mockReturnValue(B);
        expect(automation.flowDispatchHolder(TWO_HOLDERS)).toEqual({ packageId: B, claimBare: false });
    });
});

describe('R8 — a run, paused or terminal, gains the package that holds its flow', () => {
    async function seed(engine: ObjectQL): Promise<void> {
        for (const row of [
            run('r1', ONE_HOLDER, 'paused'),
            run('r2', ONE_HOLDER, 'paused'),
            run('r3', OVERRIDDEN, 'paused'),
            run('r4', TWO_HOLDERS, 'paused'),
            run('r5', ENV_FLOW, 'paused'),
            run('r6', NOBODY, 'paused'),
            // [#31696 R3, ruling 6816878345] Terminal and running rows are asked
            // too; a terminal row of a shared or environment name stays null.
            run('r7', ONE_HOLDER, 'completed'),
            run('r8', ONE_HOLDER, 'failed'),
            run('r9', ONE_HOLDER, 'running'),
            run('r11', TWO_HOLDERS, 'completed'),
            run('r12', ENV_FLOW, 'failed'),
            // Already names a package: never a candidate, never moved.
            run('r10', ONE_HOLDER, 'paused', { flow_package: 'com.acme.elsewhere' }),
        ]) {
            await engine.insert(RUNS.object, row, { context: SYS_ORG });
        }
    }

    it('binds every run of a flow one package holds, terminal history included; leaves a shared, environment or unheld name\'s rows naming no package (CONTROL)', async () => {
        const engine = await boot();
        await seed(engine);

        const report = await backfillStoredReferencePackages(engine, RUNS, holderOf);

        expect(await column(engine, RUNS.object, 'flow_package')).toEqual({
            r1: A, r2: A,
            r3: P,
            r4: null, r5: null, r6: null,
            r7: A, r8: A, r9: A,
            r10: 'com.acme.elsewhere',
            r11: null, r12: null,
        });
        expect(report.bound).toEqual([
            { name: ONE_HOLDER, rows: 5, packageId: A },
            { name: OVERRIDDEN, rows: 1, packageId: P },
        ]);
        expect(report.ambiguous).toEqual([
            { name: TWO_HOLDERS, rows: 2, candidates: [`package "${A}"`, `package "${B}"`] },
        ]);
        expect(report.unpackaged).toEqual([{ name: ENV_FLOW, rows: 2, holder: 'environment' }]);
        expect(report.unheld).toEqual([{ name: NOBODY, rows: 1 }]);
    });

    it('a paused run of an overridden P flow is bound to P (seat ruling Q3)', async () => {
        const engine = await boot();
        await engine.insert(RUNS.object, run('ov', OVERRIDDEN, 'paused'), { context: SYS_ORG });
        await backfillStoredReferencePackages(engine, RUNS, holderOf);
        expect(await column(engine, RUNS.object, 'flow_package')).toEqual({ ov: P });
    });

    it('a second run writes 0 rows and reports the same refusals', async () => {
        const engine = await boot();
        await seed(engine);
        await backfillStoredReferencePackages(engine, RUNS, holderOf);
        const update = vi.spyOn(engine, 'update');

        const again = await backfillStoredReferencePackages(engine, RUNS, holderOf);

        expect(update).not.toHaveBeenCalled();
        expect(again.bound).toEqual([]);
        expect(again.ambiguous.map((a) => a.name)).toEqual([TWO_HOLDERS]);
        expect(again.unheld.map((u) => u.name)).toEqual([NOBODY]);
    });

    it('a dry run reports what it would bind and writes nothing', async () => {
        const engine = await boot();
        await seed(engine);
        const report = await backfillStoredReferencePackages(engine, RUNS, holderOf, { dryRun: true });
        expect(report.bound.map((b) => b.name)).toEqual([ONE_HOLDER, OVERRIDDEN]);
        expect(Object.values(await column(engine, RUNS.object, 'flow_package')).filter(Boolean)).toEqual(['com.acme.elsewhere']);
    });
});

describe('R9 — a flow credential gains the package that holds its flow', () => {
    it('binds by the flow\'s one holder; ambiguity and no holder stay null, every candidate named', async () => {
        const engine = await boot();
        const credential = (id: string, flowName: string) => ({
            id, flow_name: flowName, state: 'active', node_id: 'n1', credential_key: 'token', position: 'pos_a',
            value: 'secret-value', created_at: NOW,
        });
        for (const row of [
            credential('c1', ONE_HOLDER), credential('c2', OVERRIDDEN), credential('c3', TWO_HOLDERS),
            credential('c4', ENV_FLOW), credential('c5', NOBODY),
        ]) {
            await engine.insert(CREDENTIALS.object, row, { context: SYS_ORG });
        }

        const report = await backfillStoredReferencePackages(engine, CREDENTIALS, holderOf);

        expect(await column(engine, CREDENTIALS.object, 'flow_package')).toEqual({ c1: A, c2: P, c3: null, c4: null, c5: null });
        expect(report.ambiguous).toEqual([{ name: TWO_HOLDERS, rows: 1, candidates: [`package "${A}"`, `package "${B}"`] }]);
        expect((await backfillStoredReferencePackages(engine, CREDENTIALS, holderOf)).bound).toEqual([]);
    });
});

describe('R11 — a connector connection gains the package that holds its connector instance', () => {
    it('binds by the instance\'s one holder; ambiguity and the environment\'s own instance stay null', async () => {
        const engine = await boot();
        const connection = (id: string, name: string) => ({
            id, organization_id: ORG, connector_name: name, grant: 'authorization_code', status: 'connected', revision: 1,
        });
        for (const row of [connection('k1', 'billing'), connection('k2', 'mailer'), connection('k3', 'my_api'), connection('k4', 'gone')]) {
            await engine.insert(CONNECTIONS.object, row, { context: SYS_ORG });
        }

        const report = await backfillStoredReferencePackages(engine, CONNECTIONS, holderOf);

        expect(await column(engine, CONNECTIONS.object, 'connector_package')).toEqual({ k1: A, k2: null, k3: null, k4: null });
        expect(report.ambiguous).toEqual([{ name: 'mailer', rows: 1, candidates: [`package "${A}"`, `package "${B}"`] }]);
        expect(report.unpackaged).toEqual([{ name: 'my_api', rows: 1, holder: 'environment' }]);
        expect(report.unheld).toEqual([{ name: 'gone', rows: 1 }]);
        expect(report.duplicated).toEqual([]);
    });

    /**
     * [#31699] R11's column is a part of its table's unique key
     * (`(organization_id, connector_package, connector_name)`). A row naming no
     * package beside a row of the same organization and instance that already
     * names the holder cannot be bound: the write is a unique violation. It is
     * reported by id and left naming no package, and the walk goes on, so the
     * rows after it are still bound and the next boot is not stuck on it.
     *
     * ABLATED (the walk without its per-row catch, measured): the run throws
     * `DuplicateRecordError` at k1, so the boot pass logs "did not finish",
     * makes no R11 report, and every later boot stops at the same row.
     */
    it('a bind that would be a second row of one key is reported by id and left naming no package; the walk goes on', async () => {
        const engine = await boot();
        const connection = (id: string, name: string, pkg: string | null = null) => ({
            id, organization_id: ORG, connector_name: name, connector_package: pkg,
            grant: 'authorization_code', status: 'connected', revision: 1,
        });
        // k0 already names A; k1 is the stray row of the same key; k9 sorts after it.
        for (const row of [connection('k0', 'billing', A), connection('k1', 'billing'), connection('k9', 'billing', null)]) {
            if (row.id === 'k9') row.organization_id = 'org_b';
            await engine.insert(CONNECTIONS.object, row, { context: { isSystem: true, tenantId: row.organization_id } });
        }

        const dry = await backfillStoredReferencePackages(engine, CONNECTIONS, holderOf, { dryRun: true });
        expect(dry.duplicated).toEqual([{ id: 'k1', name: 'billing', packageId: A }]);
        expect(dry.bound).toEqual([{ name: 'billing', rows: 1, packageId: A }]);

        const report = await backfillStoredReferencePackages(engine, CONNECTIONS, holderOf);
        expect(report.duplicated).toEqual([{ id: 'k1', name: 'billing', packageId: A }]);
        expect(report.bound).toEqual([{ name: 'billing', rows: 1, packageId: A }]);
        expect(await column(engine, CONNECTIONS.object, 'connector_package')).toEqual({ k0: A, k1: null, k9: A });

        // The boot pass says so at warn, and finishes R11.
        const logger = silentLogger();
        const reports = await backfillStoredReferencePackagesAtBoot(engine, (object) => object === CONNECTIONS.object, holderOf, logger);
        expect(reports.map((r) => [r.row, r.duplicated.length])).toEqual([['R11', 1]]);
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining(`'billing' row k1 → ${A}`),
            { duplicated: [{ id: 'k1', name: 'billing', packageId: A }] },
        );
        expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('did not finish'), expect.anything());
    });

    it('two unbound rows of one key: the dry run binds one and lists the other, as the real run does', async () => {
        const engine = await boot();
        for (const id of ['k1', 'k2']) {
            await engine.insert(CONNECTIONS.object, {
                id, organization_id: ORG, connector_name: 'billing', grant: 'authorization_code', status: 'connected', revision: 1,
            }, { context: SYS_ORG });
        }
        const dry = await backfillStoredReferencePackages(engine, CONNECTIONS, holderOf, { dryRun: true });
        const real = await backfillStoredReferencePackages(engine, CONNECTIONS, holderOf);
        expect(real.duplicated).toEqual([{ id: 'k2', name: 'billing', packageId: A }]);
        expect(real.bound).toEqual([{ name: 'billing', rows: 1, packageId: A }]);
        expect({ duplicated: dry.duplicated, bound: dry.bound }).toEqual({ duplicated: real.duplicated, bound: real.bound });
    });

    it('a unique violation no row of the holder confirms is not read as a second row: it ends the run', async () => {
        const engine = await boot();
        await engine.insert(CONNECTIONS.object, {
            id: 'k1', organization_id: ORG, connector_name: 'billing', grant: 'authorization_code', status: 'connected', revision: 1,
        }, { context: SYS_ORG });
        vi.spyOn(engine, 'update').mockRejectedValueOnce(Object.assign(new Error('UNIQUE constraint failed: other_key'), { code: 'SQLITE_CONSTRAINT_UNIQUE' }));
        await expect(backfillStoredReferencePackages(engine, CONNECTIONS, holderOf)).rejects.toThrow('other_key');
    });

    it('a unique violation on a reference whose key does not carry the package (R8) ends the run', async () => {
        const engine = await boot();
        await engine.insert(RUNS.object, run('r1', ONE_HOLDER, 'paused'), { context: SYS_ORG });
        vi.spyOn(engine, 'update').mockRejectedValueOnce(Object.assign(new Error('UNIQUE constraint failed: runs'), { code: 'SQLITE_CONSTRAINT_UNIQUE' }));
        await expect(backfillStoredReferencePackages(engine, RUNS, holderOf)).rejects.toThrow('UNIQUE constraint failed: runs');
    });

    it('CONTROL — any other failed write still ends the run', async () => {
        const engine = await boot();
        await engine.insert(CONNECTIONS.object, {
            id: 'k1', organization_id: ORG, connector_name: 'billing', grant: 'authorization_code', status: 'connected', revision: 1,
        }, { context: SYS_ORG });
        vi.spyOn(engine, 'update').mockRejectedValueOnce(new Error('disk full'));
        await expect(backfillStoredReferencePackages(engine, CONNECTIONS, holderOf)).rejects.toThrow('disk full');
    });
});

describe('the boot pass', () => {
    it('runs only the references whose table the composition carries, and a failing table is never fatal', async () => {
        const engine = await boot();
        await engine.insert(RUNS.object, run('r1', ONE_HOLDER, 'paused'), { context: SYS_ORG });
        const logger = silentLogger();
        const reports = await backfillStoredReferencePackagesAtBoot(
            engine, (object) => object !== CONNECTIONS.object, holderOf, logger,
        );
        expect(reports.map((r) => r.row)).toEqual(['R8', 'R9']);
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining(`'${ONE_HOLDER}' → ${A} (1 row)`));

        vi.spyOn(engine, 'find').mockRejectedValueOnce(new Error('table gone'));
        const after = await backfillStoredReferencePackagesAtBoot(engine, () => true, holderOf, logger);
        expect(after.map((r) => r.row)).toEqual(['R9', 'R11']);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('sys_automation_run.flow_package backfill did not finish'), { error: 'table gone' });
    });
});

/**
 * [#32183, contract review M2] A disable is reversible, so it moves no
 * binding: the backfills behind R8–R11 ask every holder, a disabled package's
 * included, while the execute reads (`flowHolder`, the connector resolver
 * asked without the option) keep judging the served holders. Both
 * registration orders of a clash.
 *
 * BASE (branch head 340f7cbc, measured): a flow or a connector whose only
 * holder was disabled at boot was left null and reported as held by nothing;
 * a sealed clash with one holder disabled was bound to the enabled holder, for
 * good. On main (de141e32) each answered as pinned here.
 */
describe('#32183 — a disable moves no binding: R8–R11 ask every holder', () => {
    const D = 'com.acme.parked';
    const PARKED = 'parked_flow'; // shipped by D alone; D is disabled at boot
    const REVERSED = 'reversed_sync'; // shipped by B, then by A
    const at = new Date('2026-11-09T12:00:00.000Z');
    const inside = new Date(at.getTime() - 24 * 3600_000).toISOString();
    const W = '2026-11-08T12:00:00.000Z';
    let servedConnector: ReturnType<typeof connectorNameResolver>;

    beforeEach(() => {
        registry.installPackage(manifest(D), 'code');
        const flow = (name: string, packageId: string) => ({ name, label: name, type: 'autolaunched', nodes: [], edges: [], _packageId: packageId });
        registry.registerItem('flow', flow(PARKED, D), 'name' as never, D);
        registry.registerItem('flow', flow(REVERSED, B), 'name' as never, B);
        registry.registerItem('flow', flow(REVERSED, A), 'name' as never, A);
        registry.registerItem('connector', { name: 'parked_api', label: 'parked_api', type: 'api', authentication: { type: 'none' }, actions: [], _packageId: D }, 'name' as never, D);
        registry.disablePackage(D);
        registry.disablePackage(B);
        servedConnector = connectorNameResolver({ getService: (name: string) => (name === 'objectql' ? { registry } : undefined) } as any);
    });

    it('the execute reads judge the served holders; the durable read judges every holder', () => {
        expect(automation.flowHolder(PARKED)?.status).toBe('not-found');
        expect(automation.durableFlowHolder(PARKED)).toMatchObject({ status: 'resolved', holder: { kind: 'package', packageId: D } });
        for (const name of [TWO_HOLDERS, REVERSED]) {
            expect([name, automation.flowHolder(name)]).toMatchObject([name, { status: 'resolved', holder: { kind: 'package', packageId: A } }]);
            expect([name, automation.durableFlowHolder(name)?.status]).toEqual([name, 'refused']);
            // [main #32302 merged in] The credential save door's stamp is the
            // served holder's package, as its refusal is the served refusal.
            expect([name, automation.flowHolderPackage(name)]).toEqual([name, A]);
        }
        expect(automation.flowHolderPackage(PARKED)).toBeNull();
        expect(servedConnector('parked_api', null)?.status).toBe('not-found');
        expect(servedConnector('parked_api', null, { includeDisabledPackages: true }))
            .toMatchObject({ status: 'resolved', holder: { kind: 'package', packageId: D } });
        expect(servedConnector('mailer', null)).toMatchObject({ status: 'resolved', holder: { kind: 'package', packageId: A } });
        expect(servedConnector('mailer', null, { includeDisabledPackages: true })?.status).toBe('refused');
    });

    it('R10 at the trigger: the dispatch coordinates read every holder, as the re-key does; a disable moves no key', () => {
        const coordinates = () => Object.fromEntries([PARKED, TWO_HOLDERS, REVERSED, ONE_HOLDER].map((name) => [name, automation.flowDispatchHolder(name)]));
        const disabled = coordinates();
        // The disabled D's own flow keeps its scope, the bare key claimed first.
        expect(disabled[PARKED]).toEqual({ packageId: D, claimBare: true });
        // A clash with one holder disabled keeps the collision guard: the bare key is never claimed.
        expect(disabled[TWO_HOLDERS]).toEqual({ packageId: null, claimBare: false });
        expect(disabled[REVERSED]).toEqual({ packageId: null, claimBare: false });
        // CONTROL: re-enabled, every coordinate is the same.
        registry.enablePackage(D);
        registry.enablePackage(B);
        expect(coordinates()).toEqual(disabled);
        expect(disabled[ONE_HOLDER]).toEqual({ packageId: A, claimBare: true });
    });

    it('R8, R9: a flow only a disabled package holds binds to it; a clash with one holder disabled stays null, both named', async () => {
        const engine = await boot();
        for (const [id, name] of [['r1', PARKED], ['r2', TWO_HOLDERS], ['r3', REVERSED]] as const) {
            await engine.insert(RUNS.object, run(id, name, 'paused'), { context: SYS_ORG });
        }
        const credential = (id: string, flowName: string) => ({
            id, flow_name: flowName, state: 'active', node_id: 'n1', credential_key: 'token', position: 'pos_a', value: 'secret-value', created_at: NOW,
        });
        for (const [id, name] of [['c1', PARKED], ['c2', TWO_HOLDERS], ['c3', REVERSED]] as const) {
            await engine.insert(CREDENTIALS.object, credential(id, name), { context: SYS_ORG });
        }

        const runs = await backfillStoredReferencePackages(engine, RUNS, holderOf);
        const credentials = await backfillStoredReferencePackages(engine, CREDENTIALS, holderOf);

        expect(await column(engine, RUNS.object, 'flow_package')).toEqual({ r1: D, r2: null, r3: null });
        expect(await column(engine, CREDENTIALS.object, 'flow_package')).toEqual({ c1: D, c2: null, c3: null });
        for (const report of [runs, credentials]) {
            expect(report.bound).toEqual([{ name: PARKED, rows: 1, packageId: D }]);
            expect(report.ambiguous).toEqual([
                { name: TWO_HOLDERS, rows: 1, candidates: [`package "${A}"`, `package "${B}"`] },
                // Named in registration order.
                { name: REVERSED, rows: 1, candidates: [`package "${B}"`, `package "${A}"`] },
            ]);
            expect(report.unheld).toEqual([]);
        }
    });

    it('R10: the re-key copies the key of a flow only a disabled package holds to its scope, and leaves a clash\'s bare key', async () => {
        const engine = await boot();
        for (const flow of [PARKED, TWO_HOLDERS, REVERSED]) {
            await engine.insert('sys_flow_dispatch', { id: `schedule:${flow}:${W}`, dispatched_at: inside, created_at: inside }, { context: SYSTEM_CTX });
        }

        const report = await rekeyFlowDispatchesByPackage(engine, (flow) => holderOf('flow', flow), at);

        const ids = ((await engine.find('sys_flow_dispatch', { where: {}, context: SYSTEM_CTX })) as Array<Record<string, unknown>>).map((r) => String(r.id));
        expect(ids.sort()).toEqual([`schedule:${D}:${PARKED}:${W}`, `schedule:${PARKED}:${W}`, `schedule:${REVERSED}:${W}`, `schedule:${TWO_HOLDERS}:${W}`].sort());
        expect(report.rekeyed).toEqual([{ flow: PARKED, rows: 1, packageId: D }]);
        // Walked in key order; each clash's candidates named in registration order.
        expect([...report.ambiguous].sort((x, y) => x.flow.localeCompare(y.flow))).toEqual([
            { flow: REVERSED, rows: 1, candidates: [`package "${B}"`, `package "${A}"`] },
            { flow: TWO_HOLDERS, rows: 1, candidates: [`package "${A}"`, `package "${B}"`] },
        ]);
    });

    it('R11: a connector only a disabled package holds binds to it; a clash with one holder disabled stays null, both named', async () => {
        const engine = await boot();
        const connection = (id: string, name: string) => ({
            id, organization_id: ORG, connector_name: name, grant: 'authorization_code', status: 'connected', revision: 1,
        });
        for (const row of [connection('k1', 'parked_api'), connection('k2', 'mailer')]) {
            await engine.insert(CONNECTIONS.object, row, { context: SYS_ORG });
        }

        const report = await backfillStoredReferencePackages(engine, CONNECTIONS, holderOf);

        expect(await column(engine, CONNECTIONS.object, 'connector_package')).toEqual({ k1: D, k2: null });
        expect(report.bound).toEqual([{ name: 'parked_api', rows: 1, packageId: D }]);
        expect(report.ambiguous).toEqual([{ name: 'mailer', rows: 1, candidates: [`package "${A}"`, `package "${B}"`] }]);
    });
});

// ── R10: the dispatch key gains the flow's package ──────────────────────────

describe('R10 — the bare and scoped key shapes', () => {
    it('tells a bare key from a scoped one, for both prefixes', () => {
        expect(bareDispatchKeyFlow(`schedule:${ONE_HOLDER}:2026-11-09T00:00:00.000Z`)).toEqual({
            prefix: 'schedule:', flow: ONE_HOLDER, rest: '2026-11-09T00:00:00.000Z',
        });
        expect(bareDispatchKeyFlow(`time-relative:${ONE_HOLDER}:2026-11-09T00:00:00.000Z|P1D:rec_1`)).toEqual({
            prefix: 'time-relative:', flow: ONE_HOLDER, rest: '2026-11-09T00:00:00.000Z|P1D:rec_1',
        });
        // A scoped key is not bare: a package id is dotted, so it is never read as a flow name.
        expect(bareDispatchKeyFlow(`schedule:${A}:${ONE_HOLDER}:2026-11-09T00:00:00.000Z`)).toBeUndefined();
        expect(bareDispatchKeyFlow('connector:x:y')).toBeUndefined();
        const bare = bareDispatchKeyFlow(`schedule:${ONE_HOLDER}:2026-11-09T00:00:00.000Z`)!;
        expect(scopedDispatchKey(bare, A)).toBe(`schedule:${A}:${ONE_HOLDER}:2026-11-09T00:00:00.000Z`);
    });
});

describe('R10 — the boot re-key copies in-retention bare keys to the scoped key', () => {
    const at = new Date('2026-11-09T12:00:00.000Z');
    const inside = new Date(at.getTime() - 24 * 3600_000).toISOString();
    const outside = new Date(at.getTime() - FLOW_DISPATCH_RETENTION_MS - 3600_000).toISOString();
    const W = '2026-11-08T12:00:00.000Z';
    const key = (flow: string, window = W) => `schedule:${flow}:${window}`;

    async function seed(engine: ObjectQL): Promise<void> {
        const row = (id: string, created: string, extra: Record<string, unknown> = {}) => ({ id, dispatched_at: created, created_at: created, ...extra });
        for (const r of [
            row(key(ONE_HOLDER), inside, { outcome: 'succeeded', settled_at: inside }),
            row(key(OVERRIDDEN), inside),
            row(`time-relative:${ONE_HOLDER}:${W}|P1D:rec_1`, inside, { outcome: 'failed', settled_at: inside, paused_run_id: 'run_1' }),
            row(key(TWO_HOLDERS), inside),
            row(key(ENV_FLOW), inside),
            row(key(NOBODY), inside),
            // Outside retention: the Reaper's, never copied.
            row(key(ONE_HOLDER, '2026-10-01T00:00:00.000Z'), outside),
        ]) {
            await engine.insert('sys_flow_dispatch', r, { context: SYSTEM_CTX });
        }
    }

    const flowHolder = (flow: string) => holderOf('flow', flow);

    it('copies each in-retention bare key whose flow one package holds; leaves every bare row where it was', async () => {
        const engine = await boot();
        await seed(engine);

        const report = await rekeyFlowDispatchesByPackage(engine, flowHolder, at);

        const rows = (await engine.find('sys_flow_dispatch', { where: {}, context: SYSTEM_CTX })) as Array<Record<string, unknown>>;
        const byId = Object.fromEntries(rows.map((r) => [String(r.id), r]));
        // The scoped copies, with the claim's own dispatched_at, outcome, settled_at and paused run.
        expect(byId[`schedule:${A}:${ONE_HOLDER}:${W}`]).toMatchObject({ outcome: 'succeeded' });
        expect(byId[`schedule:${A}:${ONE_HOLDER}:${W}`].dispatched_at).toEqual(byId[key(ONE_HOLDER)].dispatched_at);
        expect(byId[`time-relative:${A}:${ONE_HOLDER}:${W}|P1D:rec_1`]).toMatchObject({ outcome: 'failed', paused_run_id: 'run_1' });
        // An overridden P flow's key is P's (seat ruling Q3).
        expect(byId[`schedule:${P}:${OVERRIDDEN}:${W}`]).toBeDefined();
        // Nothing else was written: 7 seeded + 3 copies, and every bare row is still there.
        expect(rows).toHaveLength(10);
        for (const flow of [ONE_HOLDER, OVERRIDDEN, TWO_HOLDERS, ENV_FLOW, NOBODY]) expect(byId[key(flow)]).toBeDefined();
        expect(Object.keys(byId).some((id) => id.includes(':2026-10-01T') && id.includes(A))).toBe(false);

        expect(report.rekeyed).toEqual([
            { flow: ONE_HOLDER, rows: 2, packageId: A },
            { flow: OVERRIDDEN, rows: 1, packageId: P },
        ]);
        expect(report.ambiguous).toEqual([{ flow: TWO_HOLDERS, rows: 1, candidates: [`package "${A}"`, `package "${B}"`] }]);
        expect(report.unpackaged).toEqual([{ flow: ENV_FLOW, rows: 1 }, { flow: NOBODY, rows: 1 }]);
    });

    it('a second run writes 0 rows', async () => {
        const engine = await boot();
        await seed(engine);
        await rekeyFlowDispatchesByPackage(engine, flowHolder, at);
        const insert = vi.spyOn(engine, 'insert');

        const again = await rekeyFlowDispatchesByPackage(engine, flowHolder, at);

        expect(insert).not.toHaveBeenCalled();
        expect(again.rekeyed).toEqual([]);
        expect(again.present).toEqual([
            { flow: ONE_HOLDER, rows: 2, packageId: A },
            { flow: OVERRIDDEN, rows: 1, packageId: P },
        ]);
    });

    // Every window a trigger fires leaves a bare row beside its scoped one, so
    // a later boot meets hundreds of them: its reads follow the pages.
    it('a later boot over 600 windows already copied reads by page, never by row; a missing copy is still written', async () => {
        const engine = await boot();
        const windows = Array.from({ length: 600 }, (_, i) => new Date(at.getTime() - (i + 1) * 3600_000).toISOString());
        const claims = windows.flatMap((w) => [key(ONE_HOLDER, w), `schedule:${A}:${ONE_HOLDER}:${w}`]);
        const missing = `schedule:${A}:${ONE_HOLDER}:${windows[300]}`;
        await engine.insert(
            'sys_flow_dispatch',
            claims.filter((id) => id !== missing).map((id) => ({ id, dispatched_at: inside, created_at: inside, outcome: 'succeeded', settled_at: inside })),
            { context: SYSTEM_CTX },
        );
        const find = vi.spyOn(engine, 'find');
        const insert = vi.spyOn(engine, 'insert');

        const first = await rekeyFlowDispatchesByPackage(engine, flowHolder, at);

        expect(first.present).toEqual([{ flow: ONE_HOLDER, rows: 599, packageId: A }]);
        expect(first.rekeyed).toEqual([{ flow: ONE_HOLDER, rows: 1, packageId: A }]);
        expect(insert).toHaveBeenCalledTimes(1);
        expect(insert.mock.calls[0][1]).toMatchObject({ id: missing, outcome: 'succeeded' });

        find.mockClear();
        insert.mockClear();
        const again = await rekeyFlowDispatchesByPackage(engine, flowHolder, at);

        expect(again.present).toEqual([{ flow: ONE_HOLDER, rows: 600, packageId: A }]);
        expect(insert).not.toHaveBeenCalled();
        // 1200 rows are 3 pages of 500: a read each, and at most one more each for the copies.
        expect(find.mock.calls.length).toBeLessThanOrEqual(6);
    });

    it('a claim that takes the scoped key after the page was read is present, not a failure', async () => {
        const engine = await boot();
        await engine.insert('sys_flow_dispatch', { id: key(ONE_HOLDER), dispatched_at: inside, created_at: inside }, { context: SYSTEM_CTX });
        const scoped = `schedule:${A}:${ONE_HOLDER}:${W}`;
        const real = engine.insert.bind(engine);
        vi.spyOn(engine, 'insert').mockImplementationOnce(async (object, data, options) => {
            await real(object, { id: scoped, dispatched_at: at.toISOString(), created_at: at.toISOString() }, options);
            return real(object, data, options);
        });

        const report = await rekeyFlowDispatchesByPackage(engine, flowHolder, at);

        expect(report.rekeyed).toEqual([]);
        expect(report.present).toEqual([{ flow: ONE_HOLDER, rows: 1, packageId: A }]);
    });

    it('a scoped key a claim took first is the copy: reported present, never overwritten', async () => {
        const engine = await boot();
        await seed(engine);
        await engine.insert('sys_flow_dispatch', { id: `schedule:${A}:${ONE_HOLDER}:${W}`, dispatched_at: at.toISOString(), created_at: at.toISOString() }, { context: SYSTEM_CTX });

        const report = await rekeyFlowDispatchesByPackage(engine, flowHolder, at);

        expect(report.present).toEqual([{ flow: ONE_HOLDER, rows: 1, packageId: A }]);
        const [row] = (await engine.find('sys_flow_dispatch', { where: { id: `schedule:${A}:${ONE_HOLDER}:${W}` }, context: SYSTEM_CTX })) as any[];
        expect(row.outcome ?? null).toBeNull();
    });
});

describe('R10 — the ledger is held until the boot re-key has finished (seat condition 1)', () => {
    it('a claim, a settle and a read made while held answer only once the re-key settles, and see its rows', async () => {
        const engine = await boot();
        const W = '2026-11-08T12:00:00.000Z';
        const now = new Date();
        await engine.insert('sys_flow_dispatch', { id: `schedule:${ONE_HOLDER}:${W}`, dispatched_at: now.toISOString(), created_at: now.toISOString() }, { context: SYSTEM_CTX });
        const store = new ObjectStoreFlowDispatchStore(engine as never);
        let release!: () => void;
        const rekey = new Promise<void>((resolve) => { release = resolve; });
        store.holdUntil(rekey, 60_000);

        const order: string[] = [];
        const claim = store.claim(`schedule:${A}:${ONE_HOLDER}:${W}`).then((v) => { order.push('claim'); return v; });
        const read = store.read(`schedule:${A}:${ONE_HOLDER}:${W}`).then((v) => { order.push('read'); return v; });
        await new Promise((r) => setTimeout(r, 20));
        expect(order).toEqual([]);

        await rekeyFlowDispatchesByPackage(engine, (flow) => holderOf('flow', flow), now);
        order.push('rekey');
        release();

        // The claim reads the re-keyed copy: the window is already claimed, never fired twice.
        expect(await claim).toBe(false);
        expect(await read).not.toBeNull();
        expect(order[0]).toBe('rekey');
    });

    it('a re-key that never finishes releases the ledger at the bound, and says so', async () => {
        vi.useFakeTimers();
        try {
            const calls: string[] = [];
            const fake = {
                find: async () => { calls.push('find'); return []; },
                insert: async () => undefined,
            };
            const store = new ObjectStoreFlowDispatchStore(fake as never);
            const onTimeout = vi.fn();
            store.holdUntil(new Promise(() => {}), 120_000, onTimeout);
            const read = store.read('schedule:x:2026');
            await vi.advanceTimersByTimeAsync(119_999);
            expect(calls).toEqual([]);
            await vi.advanceTimersByTimeAsync(1);
            expect(await read).toBeNull();
            expect(onTimeout).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('CONTROL: a store nothing holds answers at once', async () => {
        const engine = await boot();
        const store = new ObjectStoreFlowDispatchStore(engine as never);
        expect(await store.claim(`schedule:${A}:${ONE_HOLDER}:2026-11-08T12:00:00.000Z`)).toBe(true);
    });
});

describe('R10 — the missed-run check reads the window\'s bare key too (the transition read)', () => {
    it('a window claimed under its bare key by a node of the previous release is dispatched, not missed', async () => {
        const store = new InMemoryFlowDispatchStore();
        automation.setFlowDispatchStore(store);
        const W = '2026-11-08T12:00:00.000Z';
        await store.claim(`schedule:${ONE_HOLDER}:${W}`);
        const missed = {
            flowName: ONE_HOLDER, dueAt: W, detectedAt: '2026-11-08T13:00:00.000Z',
            dispatchKey: `schedule:${A}:${ONE_HOLDER}:${W}`, legacyDispatchKey: `schedule:${ONE_HOLDER}:${W}`,
        };
        await expect(automation.recordMissedRun(missed)).resolves.toBe('dispatched');
        // CONTROL: the scoped key alone reads the window as missed.
        await expect(automation.recordMissedRun({ ...missed, legacyDispatchKey: undefined })).resolves.toBe('recorded');
    });
});

// ── Keys that do not move: byte-identical pins (seat rulings Q2, R14; R11 moved by #31699) ──

describe('no key moves: each table keeps its indexes byte for byte (ADR-0150 D8, seat ruling Q2)', () => {
    it('sys_automation_run', () => {
        expect(JSON.stringify(SysAutomationRun.indexes)).toBe(JSON.stringify([
            { fields: ['flow_name', 'status'], unique: false },
            { fields: ['status', 'updated_at'], unique: false },
            { fields: ['flow_name', 'started_at'], unique: false },
            { fields: ['status', 'created_at'], unique: false },
            { fields: ['correlation'], unique: false },
            { fields: ['trigger_object', 'trigger_record_id'], unique: false },
        ]));
    });

    it('sys_flow_credential (R9: the channel\'s upsert key stays (flow_name, state, position))', () => {
        expect(JSON.stringify(SysFlowCredential.indexes)).toBe(JSON.stringify([
            { fields: ['flow_name', 'state', 'position'], unique: 'global' },
        ]));
    });

    // [#31699] The one key that moves, by the maintainer's ruling on that card
    // ("unique by package and name", 2026-11-14): an instance is (package,
    // name), so one organization may connect both packages' instances of one
    // name. Spelled 'global' with the organization listed, the spelling the
    // drivers' widening arms retire the old key under.
    it('sys_connector_connection (R11: one connection per instance — package and name — in an organization)', () => {
        expect(JSON.stringify(SysConnectorConnection.indexes)).toBe(JSON.stringify([
            { fields: ['organization_id', 'connector_package', 'connector_name'], unique: 'global' },
        ]));
    });

    it('sys_flow_dispatch (R10: the key is the primary id; no index for the package)', () => {
        expect(JSON.stringify(SysFlowDispatch.indexes)).toBe(JSON.stringify([
            { fields: ['created_at'], unique: false },
            { fields: ['paused_run_id'], unique: false },
        ]));
    });

    it('the new columns are nullable and read-only', () => {
        for (const [object, field] of [
            [SysAutomationRun, 'flow_package'],
            [SysFlowCredential, 'flow_package'],
            [SysConnectorConnection, 'connector_package'],
        ] as const) {
            const def = (object.fields as Record<string, any>)[field];
            expect(def, `${object.name}.${field}`).toMatchObject({ type: 'text', required: false, readonly: true });
        }
    });
});
