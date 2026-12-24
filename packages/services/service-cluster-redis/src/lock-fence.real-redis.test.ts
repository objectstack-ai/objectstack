// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The life of a fence counter: `RedisLock` keeps one Redis key per lock key to
 * number its acquisitions, and that key must expire without ever letting a
 * token go backwards. And the order of the tokens it hands out: a later holder
 * always has a higher one, however the callers' commands interleave.
 *
 * Every case runs twice: against a real `redis-server` (skipped, and saying
 * so, where the binary is not on PATH) and against `ioredis-mock`, so a runner
 * without the binary still pins the behaviour. The lock contract itself runs
 * on the mock in `redis.contract.test.ts`; here it runs on the real server too.
 *
 * The counter lives for a day past the lease, so a lapse is brought about by
 * shortening its remaining life from outside, never by waiting it out.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Redis } from 'ioredis';
// @ts-expect-error — ioredis-mock has no published types
import RedisMock from 'ioredis-mock';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runLockContract } from '@objectstack/service-cluster/testing';

import { RedisLock } from './lock.js';

const REDIS_SERVER = spawnSync('redis-server', ['--version'], { stdio: 'ignore' }).status === 0;
const DAY_MS = 24 * 60 * 60 * 1000;

let suffix = 0;
const uniquePrefix = () => `f${++suffix}:`;

/** Let the counters under `prefix` run out of life, and wait until they are gone. */
async function lapseCounters(client: Redis, prefix: string): Promise<void> {
    const counters = await client.keys(`${prefix}fence:*`);
    expect(counters.length).toBeGreaterThan(0);
    for (const key of counters) await client.pexpire(key, 1);
    await new Promise((r) => setTimeout(r, 20));
}

/** The server's clock in microseconds. */
async function serverMicros(client: Redis): Promise<bigint> {
    const [seconds, micros] = await client.time();
    return BigInt(seconds) * 1_000_000n + BigInt(micros);
}

/** A gate that a command waits at while it is shut. */
function gate() {
    let open = () => {};
    let passed = Promise.resolve();
    let arrived = () => {};
    return {
        /** Shut the gate; resolves once a command waits at it. */
        shut(): Promise<void> {
            passed = new Promise((r) => { open = r; });
            return new Promise((r) => { arrived = r; });
        },
        open: () => open(),
        pass: () => { arrived(); return passed; },
    };
}

/** `client`, whose `command` waits at `at` before it is sent, as one queued across a reconnect does. */
function delayed(client: Redis, command: 'set' | 'eval', at: ReturnType<typeof gate>): Redis {
    return new Proxy(client, {
        get(target, name) {
            const value = Reflect.get(target, name, target) as unknown;
            if (typeof value !== 'function') return value;
            if (name !== command) return value.bind(target);
            return async (...args: unknown[]) => { await at.pass(); return value.apply(target, args); };
        },
    });
}

function runFenceCases(connectTo: (db: number) => Redis): void {
    async function open() {
        const client = connectTo(0);
        const prefix = uniquePrefix();
        const lock = new RedisLock({ client, keyPrefix: prefix });
        return { client, prefix, lock, close: async () => { await lock.close(); await client.quit(); } };
    }

    it('every distinct key leaves a counter that expires, and none remains after it does', async () => {
        const { client, prefix, lock, close } = await open();
        const before = await serverMicros(client);
        for (let i = 0; i < 64; i += 1) {
            const h = await lock.acquire(`k${i}`, { ttlMs: 5_000 });
            // Started from the clock: after the first reading, and never ahead of it.
            expect(h!.fencingToken).toBeGreaterThan(before);
            expect(h!.fencingToken).toBeLessThanOrEqual((await serverMicros(client)) + 1n);
            await h!.release();
            const life = await client.pttl(`${prefix}fence:k${i}`);
            expect(life).toBeGreaterThan(DAY_MS);
            expect(life).toBeLessThanOrEqual(DAY_MS + 5_000);
        }
        await lapseCounters(client, prefix);
        expect(await client.keys(`${prefix}*`)).toEqual([]);
        await close();
    });

    it('starts from the clock in the first tenth of a second too, where the microseconds have leading zeros', async () => {
        const { client, lock, close } = await open();
        let before = await serverMicros(client);
        while (before % 1_000_000n > 50_000n) {
            await new Promise((r) => setTimeout(r, 5));
            before = await serverMicros(client);
        }
        const h = await lock.acquire('k');
        expect(h!.fencingToken).toBeGreaterThan(before);
        await h!.release();
        await close();
    });

    it('tokens count up while the counter lives, and a refused acquire takes none', async () => {
        const { lock, close } = await open();
        const h1 = await lock.acquire('k');
        expect(await lock.acquire('k')).toBeNull();
        await h1!.release();
        const h2 = await lock.acquire('k');
        expect(h2!.fencingToken).toBe(h1!.fencingToken + 1n);
        await h2!.release();
        await close();
    });

    it('an acquire after the counter lapsed gets a higher token than every earlier one', async () => {
        const { client, prefix, lock, close } = await open();
        let last = 0n;
        for (let round = 0; round < 3; round += 1) {
            for (let i = 0; i < 20; i += 1) {
                const h = await lock.acquire('k');
                expect(h!.fencingToken).toBeGreaterThan(last);
                last = h!.fencingToken;
                await h!.release();
            }
            await lapseCounters(client, prefix);
        }
        await close();
    });

    it('a counter that lapses under a held and renewed lock does not let the next holder fall below it', async () => {
        const { client, prefix, lock, close } = await open();
        for (let i = 0; i < 5; i += 1) await (await lock.acquire('k'))!.release();
        const held = await lock.acquire('k', { ttlMs: 2_000 });
        await lapseCounters(client, prefix);
        await held!.renew();
        expect(await lock.acquire('k')).toBeNull();
        await held!.release();
        const next = await lock.acquire('k');
        expect(next!.fencingToken).toBeGreaterThan(held!.fencingToken);
        await next!.release();
        await close();
    });

    it('an acquire with a short TTL does not shorten the life a long lease armed', async () => {
        const { client, prefix, lock, close } = await open();
        const long = await lock.acquire('k', { ttlMs: 7 * DAY_MS });
        await long!.release();
        const short = await lock.acquire('k', { ttlMs: 1_000 });
        expect(await client.pttl(`${prefix}fence:k`)).toBeGreaterThan(7 * DAY_MS);
        await short!.release();
        await close();
    });

    it('a counter stored without an expiry keeps counting, gains one, and restarts above itself', async () => {
        const { client, prefix, lock, close } = await open();
        await client.set(`${prefix}fence:k`, '41');
        const h1 = await lock.acquire('k');
        expect(h1!.fencingToken).toBe(42n);
        expect(await client.pttl(`${prefix}fence:k`)).toBeGreaterThan(DAY_MS);
        await h1!.release();
        await lapseCounters(client, prefix);
        const h2 = await lock.acquire('k');
        expect(h2!.fencingToken).toBeGreaterThan(42n);
        await h2!.release();
        await close();
    });

    it('[#42867] a caller whose SET arrives after a later caller held the lock gets the higher token', async () => {
        const { client, prefix, lock, close } = await open();
        const at = gate();
        const slow = new RedisLock({ client: delayed(client, 'set', at), counterClient: client, keyPrefix: prefix });
        const waiting = at.shut();
        const first = slow.acquire('k');
        await waiting;
        const second = await lock.acquire('k');
        await second!.release();
        at.open();
        expect((await first)!.fencingToken).toBeGreaterThan(second!.fencingToken);
        await close();
    });

    it('[#42867] a waiter that gets the lock after a later caller gets the higher token', async () => {
        const { client, prefix, lock, close } = await open();
        const at = gate();
        const slow = new RedisLock({ client: delayed(client, 'set', at), counterClient: client, keyPrefix: prefix });
        const held = await lock.acquire('k');
        // The gate is open: the waiter's first SET goes out in this call.
        const waiter = slow.acquire('k', { waitMs: 5_000 });
        await at.shut(); // refused once; its next poll now waits at the gate
        await held!.release();
        const later = await lock.acquire('k');
        await later!.release();
        at.open();
        const h = await waiter;
        expect(h!.fencingToken).toBeGreaterThan(later!.fencingToken);
        await h!.release();
        await close();
    });

    it('[#42867] a free lock is granted though its token takes longer than the TTL, which starts with the handle', async () => {
        const { client, prefix, close } = await open();
        const at = gate();
        const slow = new RedisLock({ client, counterClient: delayed(client, 'eval', at), keyPrefix: prefix });
        const waiting = at.shut();
        const pending = slow.acquire('k', { ttlMs: 30 });
        await waiting;
        await new Promise((r) => setTimeout(r, 60));
        at.open();
        const h = await pending;
        expect(h).not.toBeNull();
        expect(await client.pttl(`${prefix}lock:k`)).toBeLessThanOrEqual(30);
        await h!.release();
        await close();
    });

    it('[#42867] a caller whose lease ran out before its token arrived does not hold the lock', async () => {
        const { client, prefix, lock, close } = await open();
        const at = gate();
        const slow = new RedisLock({ client, counterClient: delayed(client, 'eval', at), keyPrefix: prefix });
        const waiting = at.shut();
        const first = slow.acquire('k');
        await waiting;
        await client.del(`${prefix}lock:k`); // as its expiry does
        const second = await lock.acquire('k');
        at.open();
        // Its token is the higher one, so it must not get a handle beside the holder.
        expect(await first).toBeNull();
        expect(await client.exists(`${prefix}lock:k`)).toBe(1);
        await second!.renew();
        await second!.release();
        const third = await lock.acquire('k');
        expect(third!.fencingToken).toBeGreaterThan(second!.fencingToken);
        await third!.release();
        await close();
    });

    it('[#42867] a waiter whose lease ran out before its token arrived tries again, and takes a new token', async () => {
        const { client, prefix, lock, close } = await open();
        const at = gate();
        const slow = new RedisLock({ client, counterClient: delayed(client, 'eval', at), keyPrefix: prefix });
        const waiting = at.shut();
        const waiter = slow.acquire('k', { waitMs: 5_000 });
        await waiting;
        await client.del(`${prefix}lock:k`); // as its expiry does
        const holder = await lock.acquire('k');
        at.open();
        await holder!.renew();
        await holder!.release();
        const h = await waiter;
        // Above the holder's by two: the token of the lost attempt was not reused.
        expect(h!.fencingToken).toBe(holder!.fencingToken + 2n);
        await h!.release();
        await close();
    });

    it('[#42867] a token that cannot be taken fails the acquire and leaves the lock free', async () => {
        const { client, prefix, lock, close } = await open();
        await client.set(`${prefix}fence:k`, 'not a number');
        await expect(lock.acquire('k')).rejects.toThrow();
        expect(await client.exists(`${prefix}lock:k`)).toBe(0);
        await close();
    });

    it('counts, expires and restarts on a counter client that is not the lock client', async () => {
        const client = connectTo(0);
        const counterClient = connectTo(1);
        const prefix = uniquePrefix();
        const lock = new RedisLock({ client, counterClient, keyPrefix: prefix });
        const h1 = await lock.acquire('k');
        expect(await client.keys(`${prefix}*`)).toEqual([`${prefix}lock:k`]);
        expect(await counterClient.keys(`${prefix}*`)).toEqual([`${prefix}fence:k`]);
        expect(await counterClient.pttl(`${prefix}fence:k`)).toBeGreaterThan(DAY_MS);
        await h1!.release();
        await lapseCounters(counterClient, prefix);
        const h2 = await lock.acquire('k');
        expect(h2!.fencingToken).toBeGreaterThan(h1!.fencingToken);
        await h2!.release();
        await lock.close();
        await client.quit();
        await counterClient.quit();
    });
}

/**
 * Make the mock's `TIME` one clock that never runs backwards; returns the undo.
 *
 * The mock answers `Math.round(new Date() / 1000)` beside the sub-second part
 * of `process.hrtime()`: two readings, taken one after the other. Whatever they
 * read, the microseconds can wrap after the seconds were taken, and that `TIME`
 * is a second too low. So `new Date()` keeps its reading, and `hrtime` answers
 * from that one instead of taking a second. It is done on the globals because a
 * script's `redis.call("TIME")` reaches the mock's own function, never the
 * client's `time` method; from here both read the same clock.
 */
function oneMockClock(): () => void {
    const { Date: OuterDate } = globalThis;
    const { hrtime } = process;
    let reading = 0;
    globalThis.Date = new Proxy(OuterDate, {
        construct(target, args, newTarget) {
            if (args.length === 0) args = [reading = Math.max(reading, target.now())];
            return Reflect.construct(target, args, newTarget) as object;
        },
    });
    // 500 ms on, because the mock rounds its seconds instead of cutting them.
    const nanos = () => ((reading + 500) % 1000) * 1e6;
    process.hrtime = Object.assign(() => [0, nanos()] as [number, number], { bigint: hrtime.bigint });
    return () => { globalThis.Date = OuterDate; process.hrtime = hrtime; };
}

describe('RedisLock fence counter — redis(mock)', () => {
    let restoreClock = () => {};
    beforeAll(() => { restoreClock = oneMockClock(); });
    afterAll(() => restoreClock());

    runFenceCases((db) => new RedisMock({ db }));

    it('[#44662] the mock clock steps over a second without going back, for the client and the script', async () => {
        const OuterDate = globalThis.Date;
        // Every reading of the clock is a millisecond after the one before it.
        // The mock's second steps at 500 ms; both starts, so that the step
        // falls between the two halves of a `TIME` that takes two readings.
        for (const start of [1_798_097_582_400, 1_798_097_582_401]) {
            let ms = start;
            const tick = () => ms++;
            globalThis.Date = new Proxy(OuterDate, {
                construct: (target, args) => Reflect.construct(target, args.length ? args : [tick()]) as object,
                get: (target, name) => (name === 'now' ? tick : Reflect.get(target, name) as unknown),
            });
            const restore = oneMockClock();
            try {
                const client: Redis = new RedisMock();
                let last = await serverMicros(client);
                const first = last;
                while (ms < start + 200) {
                    const inScript = await client.eval(
                        'local t = redis.call("TIME") return t[1] .. string.format("%06d", tonumber(t[2]))', 0,
                    );
                    for (const now of [BigInt(inScript as string), await serverMicros(client)]) {
                        expect(now).toBeGreaterThan(last);
                        last = now;
                    }
                }
                expect(last / 1_000_000n).toBe(first / 1_000_000n + 1n);
                await client.quit();
            } finally {
                restore();
                globalThis.Date = OuterDate;
            }
        }
    });
});

describe.skipIf(!REDIS_SERVER)(
    'RedisLock on a real redis-server (skipped when redis-server is not on PATH)',
    () => {
        let dir = '';
        let port = 0;
        let server: ChildProcess | undefined;

        beforeAll(async () => {
            dir = mkdtempSync(join(tmpdir(), 'os-redis-fence-'));
            port = await new Promise<number>((answer, fail) => {
                const probe = createServer();
                probe.once('error', fail);
                probe.listen(0, '127.0.0.1', () => {
                    const free = (probe.address() as AddressInfo).port;
                    probe.close(() => answer(free));
                });
            });
            server = spawn(
                'redis-server',
                ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no', '--dir', dir],
                { stdio: 'ignore' },
            );
            // ioredis retries the refused connections until the server listens.
            const client = new Redis({ port, host: '127.0.0.1', maxRetriesPerRequest: null });
            client.on('error', () => {});
            await client.ping();
            await client.quit();
        }, 15_000);

        afterAll(async () => {
            if (server && server.exitCode === null) {
                const exited = new Promise((r) => server!.once('exit', r));
                server.kill('SIGKILL');
                await exited;
            }
            if (dir) rmSync(dir, { recursive: true, force: true });
        });

        const connectTo = (db: number) => new Redis({ port, host: '127.0.0.1', db });

        describe('fence counter', () => runFenceCases(connectTo));

        const clients: Redis[] = [];
        afterAll(async () => { await Promise.all(clients.map((c) => c.quit())); });
        runLockContract('redis(real)', async () => {
            const client = connectTo(0);
            clients.push(client);
            return new RedisLock({ client, keyPrefix: uniquePrefix() });
        });
    },
);
