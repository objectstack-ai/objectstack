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

/**
 * The two seams the module uses: middlewares run around an operation that
 * leaves `result` on its context, and the unit-of-work report, which answers
 * at once when no unit is open and after the read when one is.
 */
function engine() {
    const middlewares: Middleware[] = [];
    return {
        /** How the unit open right now will end; `undefined` = none is open. */
        unit: undefined as string | undefined,
        settle: [] as Array<() => void>,
        runWhenOpenUnitSettles(settled: (outcome: string) => void, transaction?: unknown) {
            const unit = this.unit;
            if (transaction) settled('unknown');
            else if (unit) this.settle.push(() => settled(unit));
            else settled('committed');
        },
        registrations: [] as unknown[],
        registerMiddleware(fn: Middleware, options?: unknown) {
            middlewares.push(fn);
            this.registrations.push(options);
        },
        async run(op: Record<string, unknown>, result: unknown, meanwhile?: Promise<unknown>) {
            const ctx: Record<string, unknown> = { ...op };
            let i = 0;
            const next = async (): Promise<void> => {
                const fn = middlewares[i++];
                if (fn) await fn(ctx, next);
                else { await meanwhile; ctx.result = result; }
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

    it('ignores a read inside an open unit of work, however the unit ends: it can see what is then rolled back', async () => {
        for (const outcome of ['rolled-back', 'committed']) {
            const ql = engine();
            const { localeOf } = await withIdentityRoundLocale(ql, async () => {
                ql.unit = outcome;
                await ql.run(read(), [{ id: 'u1', locale: 'zh-CN' }]);
                for (const settle of ql.settle) settle();
            });
            expect(ql.settle).toHaveLength(1);
            expect(localeOf('u1')).toBeUndefined();
        }
        const ql = engine();
        const { localeOf } = await withIdentityRoundLocale(ql, () =>
            ql.run(read({ context: { ...SYSTEM, transaction: {} } }), [{ id: 'u1', locale: 'zh-CN' }]));
        expect(localeOf('u1')).toBeUndefined();
    });

    it('a read that started before the round opened is not handed to it: it may be older than the request', async () => {
        const ql = engine();
        await withIdentityRoundLocale(ql, async () => undefined);
        let answer!: () => void;
        const store = new Promise<void>((resolve) => { answer = resolve; });
        let early!: Promise<unknown>;
        // An earlier round is open, so the read is observed at all.
        const first = withIdentityRoundLocale(ql, () => (early = ql.run(read(), [{ id: 'u1', locale: 'zh-CN' }], store)));
        const second = withIdentityRoundLocale(ql, async () => { answer(); await early; });
        expect((await first).localeOf('u1')).toEqual({ value: 'zh-CN' });
        expect((await second).localeOf('u1')).toBeUndefined();
    });

    it('a read that a concurrent request started meanwhile serves the same user, and never another engine\'s round', async () => {
        const ql = engine();
        const other = engine();
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const [first, second, elsewhere] = await Promise.all([
            withIdentityRoundLocale(ql, () => gate),
            withIdentityRoundLocale(ql, async () => {
                await ql.run(read(), [{ id: 'u1', locale: 'fr-FR' }]);
                release();
            }),
            withIdentityRoundLocale(other, () => gate),
        ]);
        expect(first.localeOf('u1')).toEqual({ value: 'fr-FR' });
        expect(second.localeOf('u1')).toEqual({ value: 'fr-FR' });
        expect(elsewhere.localeOf('u1')).toBeUndefined();
    });

    it('a read outside any round leaves nothing for the next one', async () => {
        const ql = engine();
        await withIdentityRoundLocale(ql, async () => undefined);
        await ql.run(read(), [{ id: 'u1', locale: 'zh-CN' }]);
        const { localeOf } = await withIdentityRoundLocale(ql, async () => undefined);
        expect(localeOf('u1')).toBeUndefined();
    });

    it('observes an engine once, for every object: an object-scoped middleware would read as enforcement', async () => {
        const ql = engine();
        for (let i = 0; i < 3; i++) await withIdentityRoundLocale(ql, async () => undefined);
        expect(ql.registrations).toEqual([undefined]);
    });

    it('runs the round and hands on nothing for an engine that cannot be observed', async () => {
        const throwing = { registerMiddleware() { throw new Error('sealed'); }, runWhenOpenUnitSettles() {} };
        const noUnitReport = { registerMiddleware() { throw new Error('must not be registered'); } };
        for (const ql of [undefined, null, {}, throwing, noUnitReport]) {
            const round = await withIdentityRoundLocale(ql, async () => 'who');
            expect(round.result).toBe('who');
            expect(round.localeOf('u1')).toBeUndefined();
        }
    });

    it('a round that rejects rejects the call', async () => {
        await expect(withIdentityRoundLocale(engine(), async () => { throw new Error('store down'); })).rejects.toThrow('store down');
    });
});
