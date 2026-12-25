// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { answeringFailedSave, saveReceiptOf } from './save-once.js';

/** An engine whose default driver stores one save per key. */
const engine = {
    transaction: async () => undefined,
    getDefaultDriverName: () => 'remote',
    getDriverByName: () => ({ supports: { shortTransactions: true }, beginShortTransaction: async () => ({}) }),
};

function ask(headers: Record<string, unknown>, context: { tenantId?: string; userId?: string } | undefined, on: unknown = engine) {
    const sent: Array<{ status: number; body: any }> = [];
    let status = 200;
    const res = { status(code: number) { status = code; return res; }, json(body: unknown) { sent.push({ status, body }); return res; }, header() { return res; } };
    return { receipt: saveReceiptOf({ headers }, res, on, context, ['POST /batch', []]), sent };
}

describe('[#44544] the key a request names its save by', () => {
    it('belongs to the user who saves', () => {
        const a = ask({ 'idempotency-key': 'key-00001' }, { userId: 'a' });
        const b = ask({ 'idempotency-key': 'key-00001' }, { userId: 'b' });
        expect(a.receipt).toMatchObject({ id: expect.any(String) });
        expect((a.receipt as { id: string }).id).not.toBe((b.receipt as { id: string }).id);
        expect([...a.sent, ...b.sent]).toEqual([]);
    });

    it.each([undefined, {}, { tenantId: 'org' }])('is refused without one: all of those would share their keys (%o)', (context) => {
        const { receipt, sent } = ask({ 'idempotency-key': 'key-00001' }, context);
        expect(receipt).toBe('refused');
        expect(sent).toMatchObject([{ status: 400 }]);
    });

    it('is not read where the engine keeps no receipt', () => {
        expect(ask({ 'idempotency-key': 'x' }, undefined, {})).toEqual({ receipt: undefined, sent: [] });
    });

    it('a refusal inside a short transaction is never answered 404, 405 or 501, whether or not it names an operation', () => {
        const statusOf = (status: number, inShortTransaction: boolean, op?: { index: number; object: string }) => {
            const sent: unknown[] = [];
            const res = { status: (code: number) => { sent.push(code); return res; }, json: (body: unknown) => { sent.push(body); } };
            answeringFailedSave(res, new Error('no'), op, inShortTransaction).status(status).json({ code: 'X' });
            return sent;
        };
        const op = { index: 1, object: 'line' };
        for (const status of [404, 405, 501]) {
            expect(statusOf(status, true, op)).toEqual([422, { code: 'X', failedOperation: op }]);
            expect(statusOf(status, true)).toEqual([422, { code: 'X' }]);
            expect(statusOf(status, false, op)).toEqual([status, { code: 'X', failedOperation: op }]);
        }
        expect(statusOf(403, true)).toEqual([403, { code: 'X' }]);
    });
});
