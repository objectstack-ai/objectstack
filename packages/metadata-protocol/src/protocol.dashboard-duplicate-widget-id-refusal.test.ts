// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The dashboard save door refuses a dashboard that declares one widget id
 * twice, in every save mode.
 *
 * The rule lives in the spec parse (`duplicateWidgetIds`, the `widgets`
 * refinement of `DashboardSchema`), and `saveMetaItem` parses with that
 * schema, so `PUT /api/v1/meta/dashboard/X` answers `422 INVALID_METADATA` at
 * the second declaration's id and stores nothing, with no mode, with
 * `mode: 'publish'` and with `mode: 'draft'` alike.
 */
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/lint';

const TEST_PKG = 'test_pkg';

/** The engine surface the repository write path touches (as the container-issue-descent harness). */
function makeProtocol() {
    const rows = new Map<string, Record<string, unknown>>();
    let nextId = 0;
    const engine: any = {
        async findOne(object: string, query?: EngineFindOneQueryInput) {
            assertEngineFindOnePredicate(object, query); return null; },
        async find() { return []; },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            if (table === 'sys_metadata') rows.set(`${data.type}|${data.name}`, data);
            return { id: `r_${nextId}` };
        },
        async update(_t: string, data: Record<string, unknown>, opts?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, opts);
            return { id: null };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        // [#38174] a create names an installed writable package (ADR-0070 D1).
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            // The dataset the widgets bind, so a publish-gated control meets no
            // `widget-dataset-unknown` finding and only the id rule is in play.
            listItems: (type: string) => {
                if (type === 'object') return [{ name: 'task', fields: [{ name: 'status', type: 'text' }] }];
                if (type === 'dataset') {
                    return [{ name: 'task_metrics', object: 'task', measures: [{ name: 'task_count', aggregate: 'count' }] }];
                }
                return [];
            },
            getItem: () => undefined,
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    const protocol: any = new ObjectStackProtocolImplementation(engine, () => new Map());
    return { protocol, rows };
}

async function rejection(promise: Promise<unknown>): Promise<any> {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error('expected the save to be rejected, but it resolved');
}

const MODES = [
    ['no mode', {}],
    ['publish', { mode: 'publish' }],
    ['draft', { mode: 'draft' }],
] as const;

const widget = (id: string, x = 0) => ({
    id,
    type: 'metric',
    dataset: 'task_metrics',
    values: ['task_count'],
    layout: { x, y: 0, w: 3, h: 2 },
});

const boardWith = (widgets: unknown[]) => ({
    name: 'dup_board',
    label: 'Dup Board',
    widgets,
});

describe('the save door refuses a dashboard that declares one widget id twice', () => {
    for (const [label, mode] of MODES) {
        it(`${label}: two widgets under \`aa\` answer 422 INVALID_METADATA at widgets.1.id, and nothing is stored`, async () => {
            const { protocol, rows } = makeProtocol();

            const err = await rejection(protocol.saveMetaItem({
                type: 'dashboard', name: 'dup_board', packageId: TEST_PKG, ...mode,
                item: boardWith([widget('aa'), widget('aa', 3)]),
            }));

            expect(err.code).toBe('INVALID_METADATA');
            expect(err.status).toBe(422);
            expect(err.issues).toEqual([expect.objectContaining({ path: 'widgets.1.id', code: 'custom' })]);
            expect(err.issues[0].message.startsWith(
                "This dashboard declares the widget id 'aa' twice in widgets: widgets[0] and widgets[1].",
            )).toBe(true);
            expect(rows.size).toBe(0);
        });

        it(`${label}: control, the same dashboard with distinct widget ids saves`, async () => {
            const { protocol, rows } = makeProtocol();

            const result = await protocol.saveMetaItem({
                type: 'dashboard', name: 'dup_board', packageId: TEST_PKG, ...mode,
                item: boardWith([widget('aa'), widget('bb', 3)]),
            });

            expect(result.success).toBe(true);
            expect(rows.size).toBe(1);
        });
    }
});
