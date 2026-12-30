// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #46825: `closeWithheldFields`, the step that closes a withheld field in the
// `fields` map of `/auth/me/permissions`. The persons and the agreement with
// the served definition are on a real boot in dogfood's
// `closed-field-answer-46825.dogfood.test.ts`; here is what a boot cannot stage:
// a service that lacks a projection, answers nothing or throws, no service at
// all, and how many questions a caller costs.

import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { MePermissionsResponseSchema } from '@objectstack/spec/api';
import { closeWithheldFields } from './closed-fields';
import { registerCurrentUserEndpoints } from './current-user-endpoints';

const SCHEMAS: Record<string, { fields: Record<string, unknown> }> = {
    item: { fields: { name: {}, cost: {}, margin: {} } },
    rate: { fields: { name: {}, daily: {} } },
    hidden: { fields: { name: {}, secret: {} } },
};
const READABLE: Record<string, string[]> = {
    item: ['id', 'name'], rate: ['id', 'name'], hidden: ['id', 'name'],
};
const objects = { '*': { allowRead: true }, item: { allowRead: true }, rate: { allowRead: true }, hidden: { allowRead: false } };
const administrator = { systemPermissions: ['setup.access'] } as never;
const member = { systemPermissions: ['some.capability'] } as never;
const CLOSED = { readable: false, editable: false };

type Security = NonNullable<Parameters<typeof closeWithheldFields>[0]['security']>;
const judge = () => vi.fn(async (object: string) => READABLE[object]);

async function run(
    security: Security | null,
    context: never,
    fields: Record<string, { readable: boolean; editable: boolean }> = {},
) {
    const warn = vi.fn();
    await closeWithheldFields({ fields, objects, context, security, schemaOf: (name) => SCHEMAS[name], logger: { warn } });
    return { fields, warn };
}

describe('[#46825] closeWithheldFields', () => {
    it('tells a caller served the whole definition of every withheld field of the objects they may read', async () => {
        const getMetadataReadableFields = judge();
        const { fields } = await run({ getMetadataReadableFields }, administrator);
        expect(fields).toEqual({ 'item.cost': CLOSED, 'item.margin': CLOSED, 'rate.daily': CLOSED });
        expect(getMetadataReadableFields.mock.calls.map(([object]) => object).sort()).toEqual(['item', 'rate']);
    });

    it('tells anyone else no name, and asks only about the objects their own rows name', async () => {
        const getMetadataReadableFields = judge();
        expect((await run({ getMetadataReadableFields }, member)).fields).toEqual({});
        expect(getMetadataReadableFields).not.toHaveBeenCalled();
        const { fields } = await run({ getMetadataReadableFields }, member, {
            'item.cost': { readable: true, editable: false },
            'item.name': { readable: true, editable: true },
        });
        expect(fields).toEqual({ 'item.cost': CLOSED, 'item.name': { readable: true, editable: true } });
        expect(getMetadataReadableFields.mock.calls.map(([object]) => object)).toEqual(['item']);
    });

    it('keeps the write of a write-only row as far as the write gate does', async () => {
        const row = () => ({
            'item.cost': { readable: false, editable: true },
            'item.margin': { readable: false, editable: true },
        });
        const getWritableFields = vi.fn(async () => ['name', 'cost']);
        const { fields } = await run({ getMetadataReadableFields: judge(), getWritableFields }, member, row());
        expect(fields).toEqual({ 'item.cost': { readable: false, editable: true }, 'item.margin': CLOSED });
        // A service without that projection leaves what the row says.
        expect((await run({ getMetadataReadableFields: judge() }, member, row())).fields).toEqual(row());
    });

    it('leaves a row that names no field of the object, or no known object', async () => {
        const rows = () => ({ 'item.typo': { readable: true, editable: true }, 'gone.name': { readable: true, editable: true } });
        expect((await run({ getMetadataReadableFields: judge() }, member, rows())).fields).toEqual(rows());
    });

    it('asks the older projection where the metadata one is absent, and nothing where neither is', async () => {
        const { fields } = await run({ getReadableFields: judge() }, administrator);
        expect(fields).toHaveProperty(['item.cost'], CLOSED);
        expect((await run({}, administrator)).fields).toEqual({});
        expect((await run(null, administrator)).fields).toEqual({});
    });

    it('leaves an object without an answer as granted, closes the others, and logs a throw once', async () => {
        const none = await run({ getMetadataReadableFields: async (object) => (object === 'item' ? undefined : READABLE[object]) }, administrator);
        expect(none.fields).toEqual({ 'rate.daily': CLOSED });
        expect(none.warn).not.toHaveBeenCalled();
        const thrown = await run({
            getMetadataReadableFields: async (object) => {
                if (object === 'item') throw new Error('store away');
                return READABLE[object];
            },
        }, administrator, { 'item.cost': { readable: true, editable: true } });
        expect(thrown.fields).toEqual({ 'item.cost': { readable: true, editable: true }, 'rate.daily': CLOSED });
        expect(thrown.warn).toHaveBeenCalledTimes(1);
        expect(thrown.warn.mock.calls[0][1]).toEqual({ objects: ['item'], err: 'store away' });
    });
});

describe('[#46825] GET /auth/me/permissions', () => {
    const answer = async (security?: Record<string, unknown>) => {
        const services: Record<string, unknown> = {
            auth: { api: { getSession: async () => ({ user: { id: 'usr_1', email: 'a@example.com' }, session: { userId: 'usr_1' } }) } },
            objectql: {
                find: async () => [],
                registry: { getAllApps: () => [], getAllObjects: () => [] },
                getSchema: (name: string) => (SCHEMAS[name] ? { name, ...SCHEMAS[name] } : undefined),
            },
            metadata: {},
            ...(security ? { security } : {}),
        };
        const app = new Hono();
        registerCurrentUserEndpoints({
            rawApp: app,
            ctx: {
                getService: <T,>(name: string) => {
                    if (!(name in services)) throw new Error(`no service ${name}`);
                    return services[name] as T;
                },
            },
        });
        const res = await app.request('/api/v1/auth/me/permissions');
        expect(res.status).toBe(200);
        const body: any = await res.json();
        expect(MePermissionsResponseSchema.safeParse(body).success).toBe(true);
        return body;
    };

    it('serves the closed entry of a row the caller\'s set opened', async () => {
        const body = await answer({
            resolvePermissionSetsForContext: async () => [{
                name: 'opens', objects: { item: { allowRead: true } }, fields: { 'item.cost': { readable: true, editable: false } },
            }],
            getMetadataReadableFields: judge(),
        });
        expect(body.fields).toEqual({ 'item.cost': CLOSED });
    });

    it('a caller who resolves no permission set is told nothing, and nothing is asked', async () => {
        const getMetadataReadableFields = judge();
        const body = await answer({ resolvePermissionSetsForContext: async () => [], getMetadataReadableFields });
        expect(body).toMatchObject({ permissionSets: [], fields: {}, systemPermissions: [] });
        expect(getMetadataReadableFields).not.toHaveBeenCalled();
    });

    it('without a security service the answer stays the open one, with no field named', async () => {
        const body = await answer();
        expect(body).toMatchObject({ authenticated: true, objects: {}, fields: {} });
        expect(body).not.toHaveProperty('systemPermissions');
    });
});
