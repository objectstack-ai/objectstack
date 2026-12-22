// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42940] A save is answered as a success only when its record is stored — the
 * real `createData` (the method `POST /api/v1/data/:object` serves) over a real
 * `ObjectQL` and a real `SqlDriver`.
 *
 * The object declares a `beforeInsert` hook, so the write opens a unit of work
 * and ends in the driver's COMMIT. Two ways that COMMIT stores nothing:
 *
 *  - the database refuses it. Every dialect; driven here with a deferred
 *    constraint, which is judged at COMMIT.
 *  - on PostgreSQL only, an `afterInsert` hook hit a database error and caught
 *    it. The transaction is aborted all the same, and COMMIT answers
 *    `ROLLBACK`. SQLite undoes the failed statement alone, so there the record
 *    is stored and the save succeeds.
 *
 * The driver half, MySQL included, is pinned on live servers in CI by
 * `packages/drivers/driver-sql/src/sql-driver-42940-commit-outcome.test.ts`.
 * Without `OS_TEST_POSTGRES_URL` the PostgreSQL cell here is a named skip.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const OWNER_PACKAGE = 'com.objectstack.test.commit_outcome';

const TASK = { name: 'zz_task', fields: { title: { type: 'text' } } };
const LEDGER = { name: 'zz_ledger', fields: { code: { type: 'text', unique: true } } };
const CHILD = { name: 'zz_child', fields: { parent: { type: 'text', maxLength: 255 } } };

type AfterInsert = (engine: ObjectQL) => Promise<unknown>;

/** The hook of a careless author: it writes, and keeps the database's error to itself. */
const catchesItsOwnError: AfterInsert = (engine) =>
    engine.insert('zz_ledger', { code: 'DUP' }).catch(() => undefined);

/** Leaves a violated deferred constraint behind, which only COMMIT judges. */
const breaksADeferredConstraint: AfterInsert = (engine) =>
    engine.insert('zz_child', { parent: 'absent' });

for (const cell of [
    { id: 'sqlite', label: 'better-sqlite3', available: true },
    { id: 'pg', label: 'live postgres (OS_TEST_POSTGRES_URL)', available: !!PG_URL },
] as const) {
    describe.skipIf(!cell.available)(`a save whose COMMIT stored nothing — ${cell.label}`, { timeout: 60_000 }, () => {
        const cleanups: Array<() => Promise<void>> = [];
        afterEach(async () => {
            for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
        });

        async function newDriver(): Promise<SqlDriver> {
            if (cell.id === 'sqlite') {
                return new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
            }
            const schema = `os_commit_outcome_${randomUUID().slice(0, 8)}`;
            const admin = new SqlDriver({ client: 'pg', connection: PG_URL });
            await admin.getKnex().raw('create schema ??', [schema]);
            cleanups.push(async () => {
                await admin.getKnex().raw('drop schema if exists ?? cascade', [schema]);
                await admin.disconnect();
            });
            return new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [schema] });
        }

        async function rig(afterInsert: AfterInsert) {
            const driver = await newDriver();
            await driver.execute('create table zz_parent (id varchar(255) primary key)');
            await driver.execute(
                'create table zz_child (id varchar(255) primary key, '
                    + 'parent varchar(255) references zz_parent (id) deferrable initially deferred)',
            );
            await driver.initObjects([TASK, LEDGER, CHILD] as never);
            const engine = new ObjectQL();
            engine.registerDriver(driver as never, true);
            await engine.init();
            cleanups.push(() => engine.destroy());
            for (const object of [TASK, LEDGER, CHILD]) engine.registry.registerObject(object as never, OWNER_PACKAGE);
            await engine.insert('zz_ledger', { code: 'DUP' });
            engine.registerHook('beforeInsert', async () => {}, { object: 'zz_task', packageId: OWNER_PACKAGE, meta: { name: 'opens_the_unit' } });
            engine.registerHook('afterInsert', async () => { await afterInsert(engine); }, { object: 'zz_task' });
            const protocol: any = new ObjectStackProtocolImplementation(engine as never);
            const save = () => protocol.createData({ object: 'zz_task', data: { title: 'kept?' } })
                .then(() => null, (error: unknown) => error);
            return { save, stored: () => driver.count('zz_task') };
        }

        it('an after hook caught its own database error', async () => {
            const { save, stored } = await rig(catchesItsOwnError);
            const error = await save();
            if (cell.id === 'pg') {
                expect(error).toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
                expect(await stored()).toBe(0);
            } else {
                expect(error).toBeNull();
                expect(await stored()).toBe(1);
            }
        });

        it('the database refused the COMMIT', async () => {
            const { save, stored } = await rig(breaksADeferredConstraint);
            expect(await save()).toBeInstanceOf(Error);
            expect(await stored()).toBe(0);
        });
    });
}
