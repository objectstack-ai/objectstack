// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D8] The write half of the organization rule on its own: which calls
 * are judged, and that the protocol stays the class instance it is. The rule
 * through a whole pull is pinned in `datasource-pull.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectorPullProtocol } from './connector-pull.js';
import { ORGANIZATION_MISMATCH, writesInOrganization } from './sync-organization-wall.js';

const TARGET = { name: 'order_copy', managedBy: 'synced', fields: { organization_id: { type: 'lookup' } } };
const JOB = { isSystem: true, tenantId: 'org_a' };
const OWN = { name: 'x', organization_id: 'org_a' };
const OTHER = { name: 'y', organization_id: 'org_b' };

/** A protocol whose members read a private field: calling one on anything else throws. */
class Door {
    #calls: Array<[string, unknown]> = [];
    get calls() { return this.#calls; }
    async findData() { this.#calls.push(['find', undefined]); return { records: [] }; }
    async createData(args: unknown) { this.#calls.push(['create', args]); return {}; }
    async updateData(args: unknown) { this.#calls.push(['update', args]); return {}; }
    async insertManyData({ records }: { records: unknown[] }) { this.#calls.push(['insertMany', records]); return { outcomes: records.map(() => ({ ok: true })) }; }
    async createManyData({ records }: { records: unknown[] }) { this.#calls.push(['createMany', records]); return { records }; }
}
const doorOf = () => new Door() as Door & ConnectorPullProtocol;

describe('writesInOrganization', () => {
    beforeEach(() => { vi.stubEnv('OS_TENANCY_POSTURE', 'isolated'); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it('refuses a create and an update that name another organization, before the write, naming the field and the way out', async () => {
        const door = doorOf();
        const writes = writesInOrganization(door, TARGET, JOB, 'orders');
        for (const write of [
            () => writes.createData({ object: 'order_copy', data: OTHER } as never),
            () => writes.updateData({ object: 'order_copy', id: '1', data: OTHER } as never),
        ]) {
            await expect(write()).rejects.toMatchObject({
                code: ORGANIZATION_MISMATCH, field: 'organization_id', message: expect.stringContaining('one job per organization'),
            });
        }
        expect(door.calls).toEqual([]);
    });

    it('refuses a bulk create whole before it writes anything, so the runner gives each row its own verdict', async () => {
        const door = doorOf();
        const writes = writesInOrganization(door, TARGET, JOB, 'orders');
        for (const bulk of [writes.insertManyData!, writes.createManyData!]) {
            await expect(bulk({ object: 'order_copy', records: [OWN, OTHER] } as never)).rejects.toMatchObject({ code: ORGANIZATION_MISMATCH });
        }
        expect(door.calls).toEqual([]);
        await writes.insertManyData!({ object: 'order_copy', records: [OWN, { name: 'z' }] } as never);
        expect(door.calls).toEqual([['insertMany', [OWN, { name: 'z' }]]]);
    });

    it('never quotes the organization the row names: a refusal is logged, and the value is the source\'s', async () => {
        const writes = writesInOrganization(doorOf(), TARGET, JOB, 'orders');
        const message = await writes.createData({ object: 'order_copy', data: OTHER } as never).then(() => '', (e: Error) => e.message);
        expect(message).not.toContain('org_b');
    });

    it('calls every other member on the protocol itself', async () => {
        const door = doorOf();
        await writesInOrganization(door, TARGET, JOB, 'orders').findData({} as never);
        expect(door.calls).toEqual([['find', undefined]]);
    });

    it.each([
        ['a target served as authored, without the injected column', { ...TARGET, fields: {} }, true],
        ['a target that declares its own tenant field', { ...TARGET, tenancy: { tenantField: 'plant' }, fields: { plant: {}, organization_id: {} } }, false],
        ['a target outside tenancy', { ...TARGET, tenancy: { enabled: false } }, false],
    ])('%s', async (_name, target, refused) => {
        const door = doorOf();
        const wrote = await writesInOrganization(door, target, JOB, 'orders').createData({ object: 'order_copy', data: OTHER } as never).then(() => true, () => false);
        expect(wrote).toBe(!refused);
    });

    it.each([[{ isSystem: true }], [{ tenantId: '' }], [undefined]])('refuses a pull that names no organization, whatever its target: %j', (context) => {
        for (const target of [TARGET, { ...TARGET, tenancy: { enabled: false } }]) {
            expect(() => writesInOrganization(doorOf(), target, context, 'orders')).toThrow(expect.objectContaining({
                code: 'VALIDATION_ERROR', status: 400, reason: 'job_organization_missing', mapping: 'orders',
            }));
        }
    });

    it('answers the protocol itself under single, with an organization or without', () => {
        const door = doorOf();
        vi.stubEnv('OS_TENANCY_POSTURE', 'single');
        expect(writesInOrganization(door, TARGET, JOB, 'orders')).toBe(door);
        expect(writesInOrganization(door, TARGET, { isSystem: true }, 'orders')).toBe(door);
    });
});
