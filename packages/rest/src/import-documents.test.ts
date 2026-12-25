// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44963] What an import of documents asks before its first row, where the
 * database cannot undo a document. The rest of the door runs over a real stack
 * in `packages/qa/dogfood/test/import-documents-44963.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import '@objectstack/objectql'; // paid at collection, not in the first case that reaches it
import { admitDocumentImport, type DocumentImportHost } from './import-documents.js';

const answer = () => {
    const sent: { status?: number; body?: any } = {};
    const res = { status: (n: number) => { sent.status = n; return res; }, json: (b: any) => { sent.body = b; return res; }, header: () => res };
    return { res, sent };
};
const prepared = (dryRun: boolean, replacesLines = false): any =>
    ({ rows: [], matchFields: [], dryRun, documents: { lines: { objectName: 'order_line' }, filled: [], documentLabel: 'Order', replacesLines } });
const hostWith = (engine: unknown): DocumentImportHost & { enforceApiAccess: ReturnType<typeof vi.fn> } => ({
    objectQLProvider: (async () => engine) as never,
    resolveRequestEnvironmentId: async () => undefined as never,
    enforceApiAccess: vi.fn(async () => false) as never,
}) as never;
const ask = (host: DocumentImportHost, res: any, what: any) =>
    admitDocumentImport(host, { req: {}, res, p: {}, environmentId: undefined, context: {} }, what);

describe('[#44963] admitDocumentImport', () => {
    const noUndo = {
        transaction: async () => undefined, getDefaultDriverName: () => 'd',
        getDriverByName: () => ({ beginTransaction: async () => undefined, supports: { transactionsUnsupported: true } }),
    };

    it.each([
        ['no engine', undefined], ['an engine without transactions', {}], ['a database that cannot undo a write', noUndo],
    ])('answers 501 before any row for %s, on a dry run too', async (_what, engine) => {
        for (const dryRun of [true, false]) {
            const { res, sent } = answer();
            expect(await ask(hostWith(engine), res, prepared(dryRun))).toBeUndefined();
            expect(sent.status).toBe(501);
            expect(sent.body.error.code).toBe('NOT_IMPLEMENTED');
        }
    });

    it('asks the exposure of the lines for the create, and for the delete only where lines are replaced', async () => {
        const engine = { transaction: async () => undefined };
        for (const [replaces, operations] of [[false, ['import']], [true, ['import', 'delete']]] as const) {
            const host = hostWith(engine);
            expect(await ask(host, answer().res, prepared(false, replaces))).toBeTypeOf('function');
            expect(host.enforceApiAccess.mock.calls.map(([req, , , , operation]) => [req.params.object, operation]))
                .toEqual(operations.map((operation) => ['order_line', operation]));
        }
    });
});
