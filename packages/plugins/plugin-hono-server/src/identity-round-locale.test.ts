// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #42403 — the hand-over itself: what an identity round's reads leave for the
// call that opened it, and every case where they leave nothing (the endpoint
// then reads the row itself). The endpoint's answers are pinned in
// `current-user-endpoints-localization.test.ts`, the real engine and the real
// session read in plugin-auth's `me-localization-user-reads.test.ts`.

import { describe, it, expect } from 'vitest';
import { withIdentityRoundLocale } from './identity-round-locale';

const SYSTEM = { isSystem: true };

type Middleware = (op: any, next: () => Promise<void>) => Promise<void>;

/** The one seam the module uses: middlewares run around an operation that leaves `result` on its context. */
function engine() {
    const middlewares: Middleware[] = [];
    return {
        middlewares,
        registrations: [] as unknown[],
        registerMiddleware(fn: Middleware, options?: unknown) {
            middlewares.push(fn);
            this.registrations.push(options);
        },
        async run(op: Record<string, unknown>, result: unknown) {
            const ctx: Record<string, unknown> = { ...op };
            let i = 0;
            const next = async (): Promise<void> => {
                const fn = middlewares[i++];
                if (fn) await fn(ctx, next);
                else ctx.result = result;
            };
            await next();
            return ctx.result;
        },
    };
}

const read = (over: Record<string, unknown> = {}) => ({ operation: 'find', object: 'sys_user', context: SYSTEM, ...over });

describe('withIdentityRoundLocale', () => {
    it.each([
        ['find', [{ id: 'u1', locale: 'zh-CN' }]],
        ['findOne', { id: 'u1', locale: 'zh-CN' }],
    ])('hands on the locale a system %s of the row read', async (operation, result) => {
        const ql = engine();
        const round = await withIdentityRoundLocale(ql, async () => {
            await ql.run(read({ operation }), result);
            return 'who';
        });
        expect(round.result).toBe('who');
        expect(round.localeOf('u1')).toEqual({ value: 'zh-CN' });
        expect(round.localeOf('u2')).toBeUndefined();
    });

    it('an unset column is an answer (nothing left to read), a column the read did not carry is not', async () => {
        const ql = engine();
        const unset = await withIdentityRoundLocale(ql, () => ql.run(read(), [{ id: 'u1', locale: null }]));
        expect(unset.localeOf('u1')).toEqual({ value: null });
        const projected = await withIdentityRoundLocale(ql, () => ql.run(read(), [{ id: 'u1', email: 'a@b.c' }]));
        expect(projected.localeOf('u1')).toBeUndefined();
    });

    it('ignores a caller-context read, another object and an operation that is not a row read', async () => {
        const ql = engine();
        const { localeOf } = await withIdentityRoundLocale(ql, async () => {
            await ql.run(read({ context: { userId: 'u1' } }), [{ id: 'u1', locale: 'zh-CN' }]);
            await ql.run(read({ context: undefined }), [{ id: 'u1', locale: 'zh-CN' }]);
            await ql.run(read({ object: 'sys_member' }), [{ id: 'u1', locale: 'zh-CN' }]);
            await ql.run(read({ operation: 'update' }), { id: 'u1', locale: 'zh-CN' });
            await ql.run(read(), null);
        });
        expect(localeOf('u1')).toBeUndefined();
    });

    it('two interleaved rounds each see only their own reads, and another engine\'s reads are not this round\'s', async () => {
        const ql = engine();
        const other = engine();
        await withIdentityRoundLocale(other, async () => undefined);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const [first, second] = await Promise.all([
            withIdentityRoundLocale(ql, async () => {
                await gate;
                await ql.run(read(), [{ id: 'u1', locale: 'zh-CN' }]);
            }),
            withIdentityRoundLocale(ql, async () => {
                await ql.run(read(), [{ id: 'u2', locale: 'fr-FR' }]);
                await other.run(read(), [{ id: 'u3', locale: 'de-DE' }]);
                release();
            }),
        ]);
        expect([first.localeOf('u1'), first.localeOf('u2')]).toEqual([{ value: 'zh-CN' }, undefined]);
        expect([second.localeOf('u2'), second.localeOf('u1'), second.localeOf('u3')]).toEqual([{ value: 'fr-FR' }, undefined, undefined]);
    });

    it('a read that outlives the round, and a read outside any round, leave nothing', async () => {
        const ql = engine();
        let late!: () => void;
        const settled = new Promise<void>((resolve) => { late = resolve; });
        let straggler!: Promise<unknown>;
        const { localeOf } = await withIdentityRoundLocale(ql, async () => {
            straggler = settled.then(() => ql.run(read(), [{ id: 'u1', locale: 'zh-CN' }]));
        });
        late();
        await straggler;
        await ql.run(read(), [{ id: 'u1', locale: 'zh-CN' }]);
        expect(localeOf('u1')).toBeUndefined();
    });

    it('observes an engine once, for every object: an object-scoped middleware would read as enforcement', async () => {
        const ql = engine();
        for (let i = 0; i < 3; i++) await withIdentityRoundLocale(ql, async () => undefined);
        expect(ql.registrations).toEqual([undefined]);
    });

    it('runs the round and hands on nothing for an engine that cannot be observed', async () => {
        const throwing = { registerMiddleware() { throw new Error('sealed'); } };
        for (const ql of [undefined, null, {}, throwing]) {
            const round = await withIdentityRoundLocale(ql, async () => 'who');
            expect(round.result).toBe('who');
            expect(round.localeOf('u1')).toBeUndefined();
        }
    });

    it('a round that rejects rejects the call', async () => {
        await expect(withIdentityRoundLocale(engine(), async () => { throw new Error('store down'); })).rejects.toThrow('store down');
    });
});
