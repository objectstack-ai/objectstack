// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#12160] ADR-0126 §8 item 2 — the packaged-ACTION activation ledger, from
// the maintainer's amendment ruling 3 (2026-08-25, verbatim and untranslated):
//
//   > 「动作 可能是需要开关的，因为有的 action 我不想启用。」
//
// ## What this file pins, and why each half exists
//
// 1. **The ROW contract** (ADR-0126 §4), because the ledger is shared: an
//    `action` writer that touched a flow row, or read one, would corrupt a
//    neighbour's state through a table both are told to treat as generic.
//    Pinned on both sides — the discriminator is in the read AND in the write.
// 2. **No tenant column is written**, because the table has none — a row is
//    deployment-level state. Asserted as an ABSENT key on the payload, which is
//    the one place a tenant write could reappear without touching the object
//    declaration.
// 3. **Absence means ACTIVE.** The stock-boot state is "no rows", and it must
//    change nothing anywhere (§4). A projection that defaulted the other way
//    would switch off an entire installation's actions on its first boot.
// 4. **The write is durable BEFORE it is local.** A store that throws must
//    leave the projection untouched, or the engine reports an activation state
//    the ledger does not carry — the env-wide toggle leak's shape with persistence bolted on,
//    which ADR-0126 §7.2 exists to remove.
// 5. **Survives re-registration**, which is the in-process half of "survives a
//    restart": `resyncAuthoredActions` re-registers handlers on every
//    `metadata:reloaded`, and a re-registered handler must stay switched off.

import { describe, it, expect, vi } from 'vitest';
import type { IPubSub } from '@objectstack/spec/contracts';
// The engine's OWN update-dispatch predicate, so the fake below cannot be
// looser than ObjectQL.update (`pnpm check:engine-double-contract`). Imported
// from metadata-core rather than from `@objectstack/objectql`: this test lives
// INSIDE objectql, and the package re-exporting it is this one.
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { describeTurnedOffPackagedItem } from '@objectstack/types';
import { READ_ONLY_PACKAGE_SCOPES } from '@objectstack/metadata-protocol';
import { ACTION_KERNEL_PACKAGE_SCOPES } from './engine-actions.js';

import { ObjectQL } from './engine.js';
import {
    ActionActivationProjection,
    InMemoryActionActivationStore,
    ObjectStoreActionActivationStore,
    type ActionActivationStore,
} from './action-activation.js';

const TABLE = 'sys_metadata_activation';

/**
 * The double's WHERE predicate, at MODULE scope on purpose.
 *
 * `pnpm check:where-matcher` judges a matcher by LIFTING it — transpiling it
 * with the same-file declarations it references and running a combinator
 * battery against it. Declared inside the factory below, the lift has to carry
 * that factory's scope with it, which reaches `vi` and fails to evaluate: the
 * gate then reports the matcher UNJUDGED, and unjudged is never treated as
 * passing. At module scope it lifts cleanly and is judged on its behaviour,
 * which is the point of the gate.
 */
function matches(row: any, where: any): boolean {
    return Object.entries(where ?? {}).every(([k, v]) => {
        // This double implements EQUALITY ONLY, and REFUSES anything else
        // rather than quietly mismatching it. A matcher with no combinator
        // branch reads `$or` / `$in` as a FIELD NAME, compares
        // `row.$or` (undefined) against the operand, matches nothing, and
        // leaves the suite asserting on an empty result set with nothing
        // erroring — the silent-wrong class `pnpm check:where-matcher`
        // exists to catch, and the worse of its two shapes because it is
        // an ABSENCE no syntactic guard can see. Refusing is the
        // conformance shape most discovered matchers already take (187 of the
        // 300 that predate this one), and it is the cheap answer for a double that only
        // ever sees scalar equality: the store's two reads are
        // `{ metadata_type }` and `{ metadata_type, name }`. Same refusal
        // the flow twin's fake carries, and the branch belongs HERE, in
        // the predicate, not in the enclosing `find`.
        if (k.startsWith('$') || (v !== null && typeof v === 'object')) {
            throw new Error(
                `makeStoreEngine: unsupported WHERE combinator '${k}' — this double implements equality only`,
            );
        }
        return row?.[k] === v;
    });
}

/**
 * A store engine that records what it was asked, and answers `find` from a
 * fixed row set filtered by the WHERE it was given.
 *
 * The filter is applied rather than ignored on purpose: a store that scoped its
 * read by `metadata_type` and a double that answered every row regardless would
 * pin nothing about the discriminator — the exact hole this file's first
 * assertion exists to close.
 */
function makeStoreEngine(rows: any[] = []) {
    const calls: Array<{ op: string; object: string; data?: any; options?: any }> = [];
    const engine = {
        find: vi.fn(async (object: string, options?: any) => {
            calls.push({ op: 'find', object, options });
            return rows.filter((r) => matches(r, options?.where));
        }),
        insert: vi.fn(async (object: string, data: any, options?: any) => {
            calls.push({ op: 'insert', object, data, options });
            return { id: 'row_new', ...data };
        }),
        update: vi.fn(async (object: string, data: any, options?: any) => {
            // Routed through ObjectQL's OWN dispatch predicate, so this fake
            // cannot be looser than the engine it stands in for — #4434 shipped
            // a dead REST route with its suite green off exactly that gap.
            // `pnpm check:engine-double-contract` is the gate; the predicate
            // lives in metadata-core, which this package already depends on
            // (importing objectql's own re-export from inside objectql would be
            // a self-import). Same pin the flow twin's fake carries.
            assertEngineUpdateDispatch(data, options);
            calls.push({ op: 'update', object, data, options });
            return data;
        }),
    };
    return { engine, calls };
}

describe('ObjectStoreActionActivationStore — the ADR-0126 §4 row contract', () => {
    it('reads only `metadata_type: \'action\'` rows, and never a flow neighbour', async () => {
        const { engine } = makeStoreEngine([
            { id: 'r1', metadata_type: 'action', name: 'convert_lead', package_id: 'crm', active: false },
            { id: 'r2', metadata_type: 'flow', name: 'convert_lead', package_id: 'crm', active: false },
        ]);

        const rows = await new ObjectStoreActionActivationStore(engine).list();

        expect(rows).toEqual([{ name: 'convert_lead', packageId: 'crm', active: false }]);
        expect(engine.find).toHaveBeenCalledWith(TABLE, expect.objectContaining({
            where: { metadata_type: 'action' },
        }));
    });

    it('reads EVERY action row — the ledger is deployment-wide, with no tenant axis', async () => {
        const { engine } = makeStoreEngine([
            { id: 'r1', metadata_type: 'action', name: 'first', package_id: 'crm', active: false },
            { id: 'r2', metadata_type: 'action', name: 'second', package_id: 'crm', active: false },
        ]);

        const rows = await new ObjectStoreActionActivationStore(engine).list();

        // ⚠️ This replaces a pin that asserted a row carrying an organization
        // was SKIPPED. That skip guarded a reserved, never-written tenant
        // column, which was dropped before the table ever shipped — so there is
        // no per-organization row for a read to mistake for a deployment-wide
        // one, and every row of this type is an answer.
        expect(rows.map((r) => r.name)).toEqual(['first', 'second']);
    });

    it('reads a driver `0` as DISABLED, not as truthy-by-accident', async () => {
        // SQLite/libsql round-trip booleans as 0/1; a `!row.active === false`
        // style test would arm every action a SQLite deployment disabled.
        const { engine } = makeStoreEngine([
            { id: 'r1', metadata_type: 'action', name: 'off_zero', package_id: 'p', active: 0 },
            { id: 'r2', metadata_type: 'action', name: 'on_one', package_id: 'p', active: 1 },
            { id: 'r3', metadata_type: 'action', name: 'on_default', package_id: 'p' },
        ]);

        const rows = await new ObjectStoreActionActivationStore(engine).list();

        expect(rows.find((r) => r.name === 'off_zero')?.active).toBe(false);
        expect(rows.find((r) => r.name === 'on_one')?.active).toBe(true);
        // No `active` column value at all — the column defaults to true, so
        // only an explicit false disarms.
        expect(rows.find((r) => r.name === 'on_default')?.active).toBe(true);
    });

    it('INSERTS the discriminator and NO organization_id when there is no row yet', async () => {
        const { engine } = makeStoreEngine([]);

        await new ObjectStoreActionActivationStore(engine).setActive({
            name: 'convert_lead', packageId: 'crm', active: false,
        });

        expect(engine.insert).toHaveBeenCalledTimes(1);
        const [object, data] = engine.insert.mock.calls[0];
        expect(object).toBe(TABLE);
        expect(data).toEqual({
            metadata_type: 'action', name: 'convert_lead', package_id: 'crm', active: false,
        });
        // Absent, not null: omitting the column is what leaves it NULL, and the
        // `unique: 'organization'` index collapses NULL for row identity.
        expect(Object.keys(data)).not.toContain('organization_id');
        expect(engine.update).not.toHaveBeenCalled();
    });

    it('UPDATES the existing install-level row rather than writing a second one', async () => {
        const { engine } = makeStoreEngine([
            { id: 'row_1', metadata_type: 'action', name: 'convert_lead', package_id: 'crm', active: false },
        ]);

        await new ObjectStoreActionActivationStore(engine).setActive({
            name: 'convert_lead', packageId: 'crm', active: true,
        });

        expect(engine.insert).not.toHaveBeenCalled();
        expect(engine.update).toHaveBeenCalledWith(
            TABLE,
            { id: 'row_1', active: true, package_id: 'crm' },
            expect.anything(),
        );
    });

    it('re-enabling UPDATES the row instead of deleting it — the ledger records choices (§6 wall 3)', async () => {
        const { engine, calls } = makeStoreEngine([
            { id: 'row_1', metadata_type: 'action', name: 'convert_lead', package_id: 'crm', active: false },
        ]);

        await new ObjectStoreActionActivationStore(engine).setActive({
            name: 'convert_lead', packageId: 'crm', active: true,
        });

        // The row is REWRITTEN, never removed: an administrator's choice to
        // re-enable is itself a recorded choice. The store's engine slice is
        // three methods wide and carries no `delete` at all, so "it stopped
        // deleting" cannot regress into "it deletes again" without the
        // interface changing — this asserts the observable half.
        expect(calls.map((c) => c.op)).toEqual(['find', 'update']);
        expect(calls[1].data).toEqual({ id: 'row_1', active: true, package_id: 'crm' });
    });

    it('probe() reads the table so a missing ledger surfaces at BOOT', async () => {
        const engine = {
            find: vi.fn(async () => { throw new Error('no such table: sys_metadata_activation'); }),
            insert: vi.fn(), update: vi.fn(),
        };

        await expect(new ObjectStoreActionActivationStore(engine).probe())
            .rejects.toThrow(/no such table: sys_metadata_activation/);
    });
});

describe('ActionActivationProjection — absence means ACTIVE', () => {
    it('an engine with no ledger attached disables nothing and hydrates to nothing', async () => {
        const projection = new ActionActivationProjection();

        expect(await projection.hydrate()).toEqual([]);
        expect(projection.isEnabled('anything_at_all')).toBe(true);
        expect(projection.durable).toBe(false);
    });

    it('an EMPTY ledger changes nothing anywhere (ADR-0126 §4, the stock boot)', async () => {
        const projection = new ActionActivationProjection();
        projection.attach(new InMemoryActionActivationStore());

        expect(await projection.hydrate()).toEqual([]);
        expect(projection.isEnabled('convert_lead')).toBe(true);
        expect(projection.disabledNames()).toEqual([]);
    });

    it('hydrate() switches off exactly the rows that say so, and names them', async () => {
        const store = new InMemoryActionActivationStore();
        await store.setActive({ name: 'convert_lead', packageId: 'crm', active: false });
        await store.setActive({ name: 'send_quote', packageId: 'crm', active: true });
        const projection = new ActionActivationProjection();
        projection.attach(store);

        const off = await projection.hydrate();

        expect(off).toEqual(['convert_lead']);
        expect(projection.isEnabled('convert_lead')).toBe(false);
        expect(projection.isEnabled('send_quote')).toBe(true);
    });

    it('a row flipped back to active on a LATER boot re-arms the action', async () => {
        const store = new InMemoryActionActivationStore();
        await store.setActive({ name: 'convert_lead', packageId: 'crm', active: false });
        const first = new ActionActivationProjection();
        first.attach(store);
        await first.hydrate();
        expect(first.isEnabled('convert_lead')).toBe(false);

        await store.setActive({ name: 'convert_lead', packageId: 'crm', active: true });
        const second = new ActionActivationProjection();
        second.attach(store);
        await second.hydrate();

        expect(second.isEnabled('convert_lead')).toBe(true);
    });

    it('hydrating again follows the ledger exactly: a row that is gone arms the action, and a failed read changes nothing', async () => {
        let rows = [
            { name: 'convert_lead', packageId: 'crm', active: false },
            { name: 'send_quote', packageId: 'crm', active: false },
        ];
        const list = vi.fn(async () => rows);
        const projection = new ActionActivationProjection();
        projection.attach({ list, setActive: async () => {} });
        await projection.hydrate();

        rows = [{ name: 'archive_lead', packageId: 'crm', active: false }];
        list.mockRejectedValueOnce(new Error('db down'));
        await expect(projection.hydrate()).rejects.toThrow('db down');
        expect(projection.disabledNames()).toEqual(['convert_lead', 'send_quote']);

        expect(await projection.hydrate()).toEqual(['archive_lead']);
        expect(projection.disabledNames()).toEqual(['archive_lead']);
    });

    it('⭐ a switch on one replica reaches the other engine over one ledger, both ways', async () => {
        const store = new InMemoryActionActivationStore();
        const handlers = new Set<(msg: any) => unknown>();
        const bus = {
            publish: async (channel: string, payload: unknown) => { for (const h of [...handlers]) void h({ channel, payload }); },
            subscribe: (_channel: string, handler: (msg: any) => unknown) => { handlers.add(handler); return () => handlers.delete(handler); },
            close: async () => {},
        } as unknown as IPubSub;
        const [a, b, control] = [new ObjectQL(), new ObjectQL(), new ObjectQL()];
        for (const engine of [a, b, control]) engine.setActionActivationStore(store);
        const detach = [a.attachActionActivationPubSub(bus, 'a'), b.attachActionActivationPubSub(bus, 'b')];
        const flush = () => new Promise((resolve) => { setTimeout(resolve, 5); });
        try {
            await flush();
            await a.setActionActive({ name: 'convert_lead', packageId: 'crm', active: false });
            await flush();
            expect(b.isActionEnabled('convert_lead')).toBe(false);
            expect(b.getDisabledActions()).toEqual(['convert_lead']);
            // Not attached: the convergence is the lane's doing, not shared state.
            expect(control.isActionEnabled('convert_lead')).toBe(true);

            await b.setActionActive({ name: 'convert_lead', packageId: 'crm', active: true });
            await flush();
            expect(a.isActionEnabled('convert_lead')).toBe(true);

            // A lost message: only the resync says the row moved.
            await store.setActive({ name: 'convert_lead', packageId: 'crm', active: false });
            await a.resyncActionActivationPubSub();
            expect(a.isActionEnabled('convert_lead')).toBe(false);
        } finally {
            for (const d of detach) d();
        }
    });

    it('a ledger read begun before a switch is never applied after it', async () => {
        const store = new InMemoryActionActivationStore();
        const projection = new ActionActivationProjection();
        projection.attach({
            // Reads the rows at once, answers late.
            list: async () => {
                const rows = await store.list();
                await new Promise((resolve) => { setTimeout(resolve, 20); });
                return rows;
            },
            setActive: (row, options) => store.setActive(row, options),
        });

        await Promise.all([
            projection.hydrate(),
            projection.setActive({ name: 'convert_lead', packageId: 'crm', active: false }),
        ]);

        expect(projection.isEnabled('convert_lead')).toBe(false);
    });

    for (const [first, second] of [[true, false], [false, true]] as const) {
        it(`two opposite switches sent together (${first ? 'on then off' : 'off then on'}): the row and the projection end on the later one`, async () => {
            // Commits in call order, answers the first write last: what a
            // pooled MySQL or Postgres does to two writes in flight.
            const rows = new InMemoryActionActivationStore();
            let writes = 0;
            const projection = new ActionActivationProjection();
            projection.attach({
                list: () => rows.list(),
                setActive: async (row, options) => {
                    const answersAfter = writes++ === 0 ? 20 : 1;
                    await rows.setActive(row, options);
                    await new Promise((resolve) => { setTimeout(resolve, answersAfter); });
                },
            });

            await Promise.all([first, second].map((active) =>
                projection.setActive({ name: 'convert_lead', packageId: 'crm', active })));

            expect(await rows.list()).toEqual([{ name: 'convert_lead', packageId: 'crm', active: second }]);
            expect(projection.isEnabled('convert_lead')).toBe(second);
        });
    }

    it('a switch that fails rejects its own caller only, and the one behind it still lands', async () => {
        const rows = new InMemoryActionActivationStore();
        let writes = 0;
        const projection = new ActionActivationProjection();
        projection.attach({
            list: () => rows.list(),
            setActive: async (row, options) => {
                if (writes++ === 0) throw new Error('datasource unreachable');
                await rows.setActive(row, options);
            },
        });

        const [failed, landed] = await Promise.allSettled([true, false].map((active) =>
            projection.setActive({ name: 'convert_lead', packageId: 'crm', active })));

        expect(failed).toMatchObject({ status: 'rejected', reason: { message: 'datasource unreachable' } });
        expect(landed.status).toBe('fulfilled');
        expect(projection.isEnabled('convert_lead')).toBe(false);
    });

    it('setActive writes the DURABLE row before the projection, and a failed write changes nothing', async () => {
        const failing: ActionActivationStore = {
            list: async () => [],
            setActive: async () => { throw new Error('datasource unreachable'); },
        };
        const projection = new ActionActivationProjection();
        projection.attach(failing);

        await expect(projection.setActive({ name: 'convert_lead', packageId: 'crm', active: false }))
            .rejects.toThrow(/datasource unreachable/);
        // The load-bearing half: a reported flip that did not persist is the
        // failure this leg exists to remove, so the process state must not
        // have moved either.
        expect(projection.isEnabled('convert_lead')).toBe(true);
    });

    it('refuses the flip when no ledger is attached — ⛔ no in-process fallback', async () => {
        const projection = new ActionActivationProjection();

        const thrown = await projection
            .setActive({ name: 'convert_lead', packageId: 'crm', active: false })
            .catch((e) => e);

        // ADR-0112 envelope: code AND status, so the door serves it honestly
        // instead of a 500.
        expect(thrown).toBeInstanceOf(Error);
        expect((thrown as any).code).toBe('SERVICE_UNAVAILABLE');
        expect((thrown as any).status).toBe(503);
        expect(String(thrown.message)).toMatch(/sys_metadata_activation/);
        expect(projection.isEnabled('convert_lead')).toBe(true);
    });

    it('[#27842] the refusal sentence is plain words for the person who clicked — no table, no ADR, ⛔ never a clone', () => {
        const projection = new ActionActivationProjection();

        const message = projection.describeDisabled('convert_lead');

        // What happened, who can undo it and where, and what to do meanwhile.
        expect(message).toBe(
            'This action is turned off for this deployment. An administrator can turn it on again '
            + 'on the action in its package in Studio, or you can use another action.',
        );
        // The machine half (the ledger table, the ADR) belongs to the log line
        // and the envelope's code, never to what an end user reads.
        expect(message).not.toContain('sys_metadata_activation');
        expect(message).not.toMatch(/ADR-\d+/);
        // Action-CLONE is not chartered (§8 item 2). Recommending one would
        // advertise machinery that does not exist — the FLOW refusal says
        // "clone", and this one must not inherit that sentence.
        expect(message).not.toMatch(/clone/i);
    });

    it('[#27966] the sentence is the shared switched-off packaged item sentence, not a second copy of it', () => {
        expect(new ActionActivationProjection().describeDisabled('convert_lead')).toBe(
            describeTurnedOffPackagedItem('action'),
        );
    });
});

describe('ObjectQL engine — the projection the dispatch doors consult', () => {
    it('answers `true` for everything on a stock boot', async () => {
        const engine = new ObjectQL();

        expect(engine.isActionEnabled('convert_lead')).toBe(true);
        expect(await engine.hydrateActionActivations()).toEqual([]);
        expect(engine.listDisabledActions()).toEqual([]);
    });

    it('hydrates the ledger and REFUSES to re-arm on handler re-registration', async () => {
        const engine = new ObjectQL();
        const store = new InMemoryActionActivationStore();
        await store.setActive({ name: 'convert_lead', packageId: 'crm', active: false });
        engine.setActionActivationStore(store);

        expect(await engine.hydrateActionActivations()).toEqual(['convert_lead']);
        expect(engine.isActionEnabled('convert_lead')).toBe(false);

        // `resyncAuthoredActions` tears down and re-registers the whole
        // metadata-service action set on every `metadata:reloaded`. The ledger
        // projection is not part of that churn, and this is the in-process half
        // of "the disable survives a restart".
        engine.registerAction('crm_lead', 'convert_lead', async () => ({ ran: true }), 'metadata-service');

        expect(engine.isActionEnabled('convert_lead')).toBe(false);
        expect(engine.describeDisabledAction('convert_lead')).toBe(new ActionActivationProjection().describeDisabled('convert_lead'));
    });

    // [#27842] The member the metadata read serves beside an object as
    // `disabledActions`: the doors' own projection, or nothing while no ledger
    // is attached — never `[]` for "no ledger", which would tell a client that
    // nothing is switched off when no ledger answered at all.
    it('getDisabledActions: undefined with no ledger attached, [] for an empty one, the names once one is off', async () => {
        const engine = new ObjectQL();
        expect(engine.getDisabledActions()).toBeUndefined();
        // The operability read keeps its own answer for the same state.
        expect(engine.listDisabledActions()).toEqual([]);

        const store = new InMemoryActionActivationStore();
        engine.setActionActivationStore(store);
        await engine.hydrateActionActivations();
        expect(engine.getDisabledActions()).toEqual([]);

        await engine.setActionActive({ name: 'convert_lead', packageId: 'crm', active: false });
        expect(engine.getDisabledActions()).toEqual(['convert_lead']);
        expect(engine.isActionEnabled('convert_lead')).toBe(false);

        await engine.setActionActive({ name: 'convert_lead', packageId: 'crm', active: true });
        expect(engine.getDisabledActions()).toEqual([]);
    });

    it('[#27842] the sentence leaves the ledger and the ADR out; the log line the engine writes keeps them, with the code', () => {
        const info = vi.fn();
        const logger: any = { info, warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        const engine = new ObjectQL({ logger });
        info.mockClear();

        const sentence = engine.describeDisabledAction('convert_lead');

        expect(sentence).not.toContain('sys_metadata_activation');
        expect(info).toHaveBeenCalledTimes(1);
        const [line, meta] = info.mock.calls[0];
        expect(line).toContain('ACTION_DISABLED');
        expect(line).toContain("'convert_lead'");
        expect(line).toContain('sys_metadata_activation');
        expect(line).toContain('ADR-0126 §8');
        expect(meta).toEqual({ action: 'convert_lead', refusal: 'ACTION_DISABLED' });
    });

    // [objectstack#34724, ruling 6944409840] Studio offers no switch for a
    // platform (kernel-package) action, and a row written before Setup's page
    // retired stays in force, so that action's sentence names the activation
    // door. The package is the one the ledger row names, judged against the
    // registry's installed manifest (`scope` `system` / `cloud`).
    it('a switched-off platform action\'s sentence names the activation door; an app action\'s names Studio', async () => {
        const engine = new ObjectQL();
        const manifest = (id: string, scope?: string) =>
            ({ id, name: id, version: '1.0.0', type: 'plugin', namespace: id.split('.').pop(), ...(scope ? { scope } : {}) }) as any;
        engine.registry.installPackage(manifest('com.objectstack.plugin-auth', 'system'), 'code');
        engine.registry.installPackage(manifest('com.example.crm'), 'code');
        const store = new InMemoryActionActivationStore();
        await store.setActive({ name: 'ban_user', packageId: 'com.objectstack.plugin-auth', active: false });
        await store.setActive({ name: 'convert_lead', packageId: 'com.example.crm', active: false });
        engine.setActionActivationStore(store);
        await engine.hydrateActionActivations();

        expect(engine.describeDisabledAction('ban_user')).toBe(describeTurnedOffPackagedItem('action', { platform: true }));
        expect(engine.describeDisabledAction('ban_user')).toContain('POST /api/v1/actions/_activation/');
        expect(engine.describeDisabledAction('convert_lead')).toBe(describeTurnedOffPackagedItem('action'));

        // A flip made after boot carries its package the same way.
        await engine.setActionActive({ name: 'revoke_api_key', packageId: 'com.objectstack.plugin-auth', active: false });
        expect(engine.describeDisabledAction('revoke_api_key')).toBe(describeTurnedOffPackagedItem('action', { platform: true }));
        // A row naming no package, or a package not installed, is not judged a platform one.
        await engine.setActionActive({ name: 'env_action', active: false });
        expect(engine.describeDisabledAction('env_action')).toBe(describeTurnedOffPackagedItem('action'));
    });

    it('the kernel scope list the sentence reads is the one the package doors read', () => {
        // Spelled locally because `./core` must not import metadata-protocol;
        // a test may, and holds the two equal.
        expect([...ACTION_KERNEL_PACKAGE_SCOPES].sort()).toEqual([...READ_ONLY_PACKAGE_SCOPES].sort());
    });

    it('setActionActive flips the row and the projection together, in that order', async () => {
        const engine = new ObjectQL();
        const store = new InMemoryActionActivationStore();
        engine.setActionActivationStore(store);

        await engine.setActionActive({ name: 'convert_lead', packageId: 'crm', active: false });
        expect(engine.isActionEnabled('convert_lead')).toBe(false);
        expect(await store.list()).toEqual([{ name: 'convert_lead', packageId: 'crm', active: false }]);

        await engine.setActionActive({ name: 'convert_lead', packageId: 'crm', active: true });
        expect(engine.isActionEnabled('convert_lead')).toBe(true);
        expect(await store.list()).toEqual([{ name: 'convert_lead', packageId: 'crm', active: true }]);
    });

    // [#26474] The door hands the engine the caller it writes on behalf of; the
    // engine and the projection hand it on to the durable store unchanged, so
    // the row's `created_by` / `updated_by` and its audit row name that caller.
    it('setActionActive hands the caller\'s write context through to the durable store', async () => {
        const { engine: ledger, calls } = makeStoreEngine([]);
        const engine = new ObjectQL();
        engine.setActionActivationStore(new ObjectStoreActionActivationStore(ledger));
        const context = { userId: 'usr_admin', positions: ['org_admin'], isSystem: true as const };

        await engine.setActionActive({ name: 'convert_lead', packageId: 'crm', active: false }, { context });

        expect(calls.map((c) => [c.op, c.options?.context])).toEqual([
            ['find', context],
            ['insert', context],
        ]);
    });

    it('⛔ executeAction does NOT consult the ledger — the key is not the identity (ADR-0110 D2)', async () => {
        // A target-bound script action registers under its `target`, so a check
        // inside `executeAction` would be asking a question the arguments
        // cannot answer. The consult lives at the declaration-resolving doors;
        // this pins that the engine seam deliberately stays out of it, so a
        // later edit that "helpfully" adds a check there has to argue with a
        // test instead of silently half-gating every target-bound action.
        const engine = new ObjectQL();
        const store = new InMemoryActionActivationStore();
        await store.setActive({ name: 'convert_lead', packageId: 'crm', active: false });
        engine.setActionActivationStore(store);
        await engine.hydrateActionActivations();
        const handler = vi.fn(async () => ({ ran: true }));
        engine.registerAction('crm_lead', 'convert_lead_impl', handler);

        await expect(engine.executeAction('crm_lead', 'convert_lead_impl', {})).resolves.toEqual({ ran: true });
        expect(handler).toHaveBeenCalledTimes(1);
    });
});
