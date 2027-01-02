// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47900] A connector's "Used by" answer names what uses it.
 *
 * `connector` is a stored kind but no declared metadata type, so the derived
 * index has no site for it and the answer was `{ references: [] }` for every
 * connector, which the panel renders as "Safe to delete.".
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { FlowSchema } from '@objectstack/spec/automation';
import { DatasourceSchema, MappingSchema } from '@objectstack/spec/data';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { CONNECTOR_REFERENCE_SITES } from './reference-sites.js';

/** Same registry-backed stub the sibling derivation suite uses. */
function protocolWith(items: Record<string, Array<Record<string, unknown>>>) {
    const engine: any = {
        async find() { return []; },
        async findOne(object: string, query?: EngineFindOneQueryInput) {
                          assertEngineFindOnePredicate(object, query); return null; },
        async count() { return 0; },
        registry: {
            listItems: (type: string) => items[type] ?? [],
            getItem: () => undefined,
            getObject: () => undefined,
            isPackageDisabled: () => false,
            getPackage: () => undefined,
            registerItem: () => {},
            registerObject: () => {},
            applyNavContributions: (app: unknown) => app,
        },
    };
    return new ObjectStackProtocolImplementation(engine as never);
}

const call = (connectorId: string, input: Record<string, unknown> = {}) => ({
    id: 'call', type: 'connector_action', label: 'Call', connectorConfig: { connectorId, actionId: 'request', input },
});
const flow = (name: string, nodes: unknown[]) => ({ name, label: name, type: 'autolaunched', nodes, edges: [] });
const mapping = (name: string, connectorSource: Record<string, unknown>) => ({
    name, label: name, targetObject: 'account', mode: 'upsert', upsertKey: ['code'],
    fieldMapping: [{ source: 'code', target: 'code' }], connectorSource,
});

const FLOW = flow('notify_erp', [call('erp_api')]);
const NESTED = flow('sync_lines', [
    { id: 'each', type: 'loop', label: 'Each', config: { collection: '{lines}', iteratorVariable: 'line', body: { nodes: [call('erp_api')], edges: [] } } },
]);
const MAPPING = mapping('erp_accounts', { connector: 'erp_api', action: 'request' });
const DATASOURCE = { name: 'erp', label: 'ERP', driver: 'rest_records', schemaMode: 'external', config: {}, external: { connector: 'erp_api' } };

/** Each holds the name `erp_api` as DATA; none of them uses the connector. */
const NOT_A_USE = {
    flow: [flow('other_flow', [
        call('crm_api', { connectorId: 'erp_api', connector: 'erp_api' }),
        { id: 'write', type: 'create_record', label: 'Write', config: { objectName: 'account', fields: { connectorId: 'erp_api' } } },
    ])],
    mapping: [mapping('other_mapping', { connector: 'crm_api', action: 'request', input: { connector: 'erp_api' } })],
    datasource: [{ name: 'other_ds', driver: 'rest_records', config: { connector: 'erp_api' } }],
};

describe('[#47900] a connector in use is never answered as used by nothing', () => {
    it('the fixtures are items their schemas accept', () => {
        for (const [schema, item] of [[FlowSchema, FLOW], [FlowSchema, NESTED], [MappingSchema, MAPPING], [DatasourceSchema, DATASOURCE]] as const) {
            expect(schema.safeParse(item).error).toBeUndefined();
        }
    });

    it('names the flows, the mapping and the datasource, a step inside a loop included, and the same under the plural', async () => {
        const protocol = protocolWith({
            flow: [FLOW, NESTED, ...NOT_A_USE.flow],
            mapping: [MAPPING, ...NOT_A_USE.mapping],
            datasource: [DATASOURCE, ...NOT_A_USE.datasource],
        });
        const expected = [
            { type: 'datasource', name: 'erp', label: 'ERP', path: 'external.connector', kind: 'datasource connector' },
            { type: 'flow', name: 'notify_erp', label: 'notify_erp', path: 'nodes[].connectorConfig.connectorId', kind: 'flow connectorId' },
            { type: 'flow', name: 'sync_lines', label: 'sync_lines', path: 'nodes[].config.body.nodes[].connectorConfig.connectorId', kind: 'flow connectorId' },
            { type: 'mapping', name: 'erp_accounts', label: 'erp_accounts', path: 'connectorSource.connector', kind: 'mapping connector' },
        ];
        for (const type of ['connector', 'connectors']) {
            expect((await protocol.findReferencesToMeta({ type, name: 'erp_api' })).references, type).toEqual(expected);
        }
    });

    it('a connector nothing calls is still answered empty: its name as data elsewhere is no use of it', async () => {
        expect((await protocolWith(NOT_A_USE).findReferencesToMeta({ type: 'connector', name: 'erp_api' })).references).toEqual([]);
    });

    it('a source type that could not be read fails the answer instead of shortening it', async () => {
        for (const broken of CONNECTOR_REFERENCE_SITES.keys()) {
            const protocol = protocolWith({});
            protocol.getMetaItems = (async ({ type }: { type: string }) => {
                if (type === broken) throw new Error(`${type} unreadable`);
                return { type, items: [] };
            }) as never;
            await expect(protocol.findReferencesToMeta({ type: 'connector', name: 'erp_api' }), broken).rejects.toThrow(`${broken} unreadable`);
        }
    });
});
