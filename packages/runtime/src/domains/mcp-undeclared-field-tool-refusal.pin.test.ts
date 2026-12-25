// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [engine-undeclared-field-refusal] The no-readable-field-schema refusal binds
 * the MCP TOOL path only, and only for an object the registry HOLDS.
 *
 * An MCP caller names the object it reads freely, so one the registry holds
 * WITHOUT a resolvable field set (an external-datasource object, or a package
 * object with no registered schema) is refused at the bridge's own entry rather
 * than served a query that no field name can be checked against — for
 * `query_records`, `get_record` and `aggregate_records` alike (the bridge's
 * `query`, `get`, `aggregate`). A name the registry does NOT hold is left to
 * pass: the engine verbs settle its existence and answer `OBJECT_NOT_FOUND`,
 * so a mistyped object name is a 404, never a field refusal. The signal is the
 * bridge's OWN entry, stated by this server code; it is never carried on the
 * request. The gate runs AFTER the disabled-package and exposure verdicts.
 *
 * The same object reached through `callData` by a route that is NOT the MCP
 * tool surface — a custom endpoint that names its object in its own
 * declaration, an internal deferred-reference probe — is left as it was: that
 * is pinned green and untouched by `endpoint-policy.auth-gate.pin.test.ts`,
 * `dispatcher-plugin.endpoint-fallback*.integration.test.ts` and
 * `seed-org-scoped-references.integration.test.ts`. This file pins only the
 * MCP tool door, with a double engine so the control object's read path is
 * exercised without a real driver.
 */

import '@objectstack/metadata'; // [test-source-alias] pay the transform at collection: the source under test reaches a dynamic import('@objectstack/metadata')
import { describe, it, expect, vi } from 'vitest';
import { HttpDispatcher } from '../http-dispatcher.js';
import { buildMcpBridge } from './mcp.js';

const WITH_SCHEMA = 'crm_note';
const HELD_NO_SCHEMA = 'legacy_external_ledger'; // held by the registry, no field set
const UNKNOWN = 'mistyped_object'; // the registry does not hold this name

/** A caller that is not a system context — like every MCP tool caller. */
const EC = { userId: 'u1', tenantId: 'org_1', systemPermissions: [] };

const objectNotFound = (object: string) =>
    Object.assign(new Error(`Object '${object}' was not found`), { code: 'OBJECT_NOT_FOUND', status: 404, object });

function harness() {
    // The engine answers a name it does not hold with OBJECT_NOT_FOUND, as the
    // real read path does once the gate lets the name through.
    const find = vi.fn(async (object: string) => { if (object === UNKNOWN) throw objectNotFound(object); return []; });
    const aggregate = vi.fn(async (object: string) => { if (object === UNKNOWN) throw objectNotFound(object); return []; });
    // The engine the MCP entry resolves to judge the named object. `getObject`
    // answers a field schema for the registered object, a schema-less object
    // for the held-without-a-field-set one, and NOTHING for a name it does not
    // hold.
    const engine = {
        registry: {
            getObject: (name: string) =>
                name === WITH_SCHEMA
                    ? { name: WITH_SCHEMA, fields: { title: { type: 'text', label: 'Title' } } }
                    : name === HELD_NO_SCHEMA
                        ? { name: HELD_NO_SCHEMA }
                        : undefined,
        },
        find,
        aggregate,
    };
    const kernel: any = { context: { getService: (n: string) => (n === 'objectql' ? engine : null) } };
    const ctx: any = {
        request: { method: 'POST', url: '/api/v1/mcp', headers: { host: 'acme.test' } },
        environmentId: 'platform',
        executionContext: EC,
    };
    const deps = (new HttpDispatcher(kernel) as any).domainDeps;
    const bridge = buildMcpBridge(deps, ctx);
    return { bridge, find, aggregate };
}

const refusesSchemaLess = async (p: Promise<unknown>) => {
    await expect(p).rejects.toMatchObject({
        code: 'INVALID_FIELD',
        status: 400,
        object: HELD_NO_SCHEMA,
    });
    await p.catch((e: any) => expect(String(e?.message)).toContain('exposes no declared field schema'));
};

describe('the MCP tool door refuses an object held without a readable field schema', () => {
    it('query_records is refused for a held schema-less object', async () => {
        const { bridge, find } = harness();
        await refusesSchemaLess(bridge.query(HELD_NO_SCHEMA, { where: { id: 'x' } }));
        expect(find).not.toHaveBeenCalled(); // refused before the read
    });

    it('get_record is refused for a held schema-less object', async () => {
        const { bridge } = harness();
        await refusesSchemaLess(bridge.get(HELD_NO_SCHEMA, 'x'));
    });

    it('aggregate_records is refused for a held schema-less object', async () => {
        const { bridge } = harness();
        await refusesSchemaLess(bridge.aggregate(HELD_NO_SCHEMA, { aggregations: [{ op: 'count', alias: 'n' }] }));
    });
});

describe('the gate passes a name the registry does not hold — the engine answers existence', () => {
    const answers404 = async (p: Promise<unknown>) => {
        await expect(p).rejects.toMatchObject({ code: 'OBJECT_NOT_FOUND', status: 404 });
        // never the schema-less field refusal — the gate let the name through
        await p.catch((e: any) => expect(String(e?.message)).not.toContain('exposes no declared field schema'));
    };

    it('query_records on a mistyped name is OBJECT_NOT_FOUND, not a field refusal', async () => {
        const { bridge, find } = harness();
        await answers404(bridge.query(UNKNOWN, { where: { id: 'x' } }));
        expect(find).toHaveBeenCalled(); // the gate passed; the engine settled existence
    });

    it('aggregate_records on a mistyped name is OBJECT_NOT_FOUND, not a field refusal', async () => {
        const { bridge, aggregate } = harness();
        await answers404(bridge.aggregate(UNKNOWN, { aggregations: [{ op: 'count', alias: 'n' }] }));
        expect(aggregate).toHaveBeenCalled();
    });
});

describe('a registered object is NOT refused by this guard — its read path runs', () => {
    it('query, aggregate and get reach the read path for a schema object', async () => {
        const { bridge, find, aggregate } = harness();
        await expect(bridge.query(WITH_SCHEMA, {})).resolves.toMatchObject({ object: WITH_SCHEMA, records: [] });
        await expect(bridge.aggregate(WITH_SCHEMA, { aggregations: [{ op: 'count', alias: 'n' }] }))
            .resolves.toEqual([]);
        // `get` reaches the read path too: a miss is RECORD_NOT_FOUND, never the
        // schema-less refusal.
        await bridge.get(WITH_SCHEMA, 'missing').then(
            (r: any) => expect(r).toBeNull(),
            (e: any) => expect(String(e?.message)).not.toContain('exposes no declared field schema'),
        );
        expect(find).toHaveBeenCalled();
        expect(aggregate).toHaveBeenCalled();
    });
});
