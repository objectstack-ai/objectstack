// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Saving a second flow under the name of a flow another package ships, each
 * with an inbound webhook and a secret of its own — on the real composition,
 * every save, delete and post through its HTTP door.
 *
 * What is pinned, live and over a restart, in either order of creation:
 *  - each webhook answers at its namespace address, runs its own flow, and
 *    accepts its own secret only: the other flow's, a wrong one and none are 401;
 *  - the bare address names neither flow while two packages hold the name;
 *  - deleting the second flow leaves the first as it was, at once;
 *  - a shipped flow with no secret of its own takes no post, whatever the other
 *    package holds, and a second one with none is refused by the save.
 *
 * Every value is a probe sentinel, not a credential.
 */
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { declaredOverride, ensurePair, inPair } from './customization-pair.js';

/** Two boots at most, and every post waits for the run it starts. */
const CASE_LIMIT = 120_000;
const CORE = 'com.dogfood.hookcore';
const OTHER = 'com.dogfood.hookother';
const FLOW = 'zz_two_flows_hook';
const REF = 'ZZ_TWO_FLOWS_HOOK_KEY';
const SECRETS = {
    literal: 'pin-two-flows-literal-3f71',
    named: 'pin-two-flows-named-90ac',
    admin: 'pin-two-flows-admin-b25d',
    second: 'pin-two-flows-second-e846',
    wrong: 'pin-two-flows-wrong-17c0',
};
const ADMIN_SIGN = 'pin-two-flows-admin-sign-4d9b';
type Secret = keyof typeof SECRETS;
const SYSTEM = { isSystem: true } as const;

/** start (hook `h1`) → write one record titled `who`, and optionally → an outbound call. */
function hooked(who: 'shipped' | 'second', config: Record<string, unknown>, call?: Record<string, unknown>) {
    const ids = ['start', 'mark', ...(call ? ['call'] : []), 'end'];
    return {
        name: FLOW,
        label: `${who} hook`,
        type: 'api',
        status: 'active',
        runAs: 'system',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { hookId: 'h1', ...config } },
            { id: 'mark', type: 'create_record', label: 'Mark', config: { objectName: who === 'shipped' ? 'hookcore_ping' : 'hookother_ping', fields: { title: who } } },
            ...(call ? [{ id: 'call', type: 'http', label: 'Call', config: { url: 'https://example.invalid/out', method: 'POST', timeoutMs: 1000, ...call } }] : []),
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: ids.slice(1).map((target, i) => ({ id: `e${i}`, source: ids[i], target })),
    };
}
const ping = (name: string) => ({
    name, label: 'Ping', nameField: 'title', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } },
});
/** An app whose one package ships the flow with `config`, or, without it, ships no flow. */
const app = (config?: Record<string, unknown>) => ({
    manifest: { id: 'com.dogfood.hookapp', name: 'hookapp', namespace: 'hookapp', version: '1.0.0', type: 'app' },
    requires: ['automation', 'triggers', 'queue', 'job'],
    objects: [],
    packages: [{
        manifest: {
            id: CORE, name: 'hookcore', namespace: 'hookcore', version: '1.0.0', type: 'app',
            objects: [ping('hookcore_ping')],
            ...(config ? { flows: [hooked('shipped', config)] } : {}),
        },
    }],
});

describe('a second flow of a shipped flow\'s name, each with its own webhook', () => {
    let dir: string | undefined;
    let stack: VerifyStack | undefined;
    let admin: string;

    beforeAll(() => {
        process.env[REF] = SECRETS.named;
    });
    afterAll(() => {
        delete process.env[REF];
    });
    afterEach(async () => {
        await stack?.stop();
        stack = undefined;
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    }, CASE_LIMIT);

    /** Boot the app over the case's one database; called again, it is a restart. */
    async function boot(config?: Record<string, unknown>): Promise<void> {
        await stack?.stop();
        dir ??= mkdtempSync(join(tmpdir(), 'dogfood-two-flows-hook-'));
        stack = await bootStack(app(config) as never, { databaseFile: join(dir, 'verify.db') } as never);
        admin = await stack.signIn();
    }
    async function send(method: string, path: string, body?: unknown): Promise<{ status: number; text: string }> {
        const res = await stack!.apiAs(admin, method, path, body as never);
        // The re-arm a metadata write raises is not awaited by the door.
        await new Promise((resolve) => setTimeout(resolve, 300));
        return { status: res.status, text: await res.text() };
    }
    async function ok(method: string, path: string, body?: unknown): Promise<void> {
        const answered = await send(method, path, body);
        expect(answered.status, `${method} ${path}: ${answered.text}`).toBeLessThan(300);
    }
    async function makeOther(): Promise<void> {
        await ok('POST', '/packages', { id: OTHER, name: OTHER, namespace: 'hookother', version: '1.0.0', type: 'app' });
        await ok('PUT', `/meta/object/hookother_ping?package=${OTHER}`, ping('hookother_ping'));
    }
    const second = `/meta/flow/${FLOW}?package=${OTHER}`;
    const saveSecond = (call?: Record<string, unknown>) => ok('PUT', second, hooked('second', { secret: SECRETS.second }, call));

    /** The titles of the records the runs wrote, in both packages. */
    async function written(): Promise<string[]> {
        const ql: any = await stack!.kernel.getServiceAsync('objectql');
        const out: string[] = [];
        for (const object of ['hookcore_ping', 'hookother_ping']) {
            if (!ql.registry.getObject(object)) continue;
            const found = await ql.find(object, { context: SYSTEM });
            out.push(...(Array.isArray(found) ? found : found.records).map((row: { title: string }) => row.title));
        }
        return out;
    }
    /** One post signed with each secret and one unsigned: the ones accepted, and the flow each ran. Every other answer is 401. */
    async function accepts(address: string): Promise<Record<string, string>> {
        const out: Record<string, string> = {};
        for (const secret of [...Object.keys(SECRETS) as Secret[], undefined]) {
            const before = await written();
            const body = JSON.stringify({ probe: secret ?? 'unsigned' });
            const t = Math.floor(Date.now() / 1000);
            const signature = secret && `t=${t},v1=` + createHmac('sha256', SECRETS[secret]).update(`${t}.${body}`, 'utf8').digest('hex');
            const res = await stack!.raw(`/api/v1/automation/hooks/${address}/h1`, {
                method: 'POST', body, headers: { 'Content-Type': 'application/json', ...(signature ? { 'x-objectstack-signature': signature } : {}) },
            });
            const ranSince = async () => {
                const rest = await written();
                for (const title of before) rest.splice(rest.indexOf(title), 1);
                return rest;
            };
            if (res.status === 401) {
                expect(await ranSince(), `${address}, ${secret ?? 'unsigned'}`).toEqual([]);
                continue;
            }
            expect(res.status, `${address}, ${secret ?? 'unsigned'}: ${await res.text()}`).toBe(202);
            await expect.poll(ranSince, { timeout: 10_000 }).toHaveLength(1);
            out[secret ?? 'unsigned'] = (await ranSince())[0]!;
        }
        return out;
    }
    const everywhere = async () => ({
        core: await accepts(`hookcore/${FLOW}`),
        other: await accepts(`hookother/${FLOW}`),
        bare: await accepts(FLOW),
    });

    it('the shipped flow keeps its secret in its body: both answer, live and restarted, and deleting the second leaves the first', async () => {
        const alone = { core: { literal: 'shipped' }, other: {}, bare: { literal: 'shipped' } };
        const both = { core: { literal: 'shipped' }, other: { second: 'second' }, bare: {} };
        await boot({ secret: SECRETS.literal });
        await makeOther();
        expect(await everywhere(), 'the shipped flow alone').toEqual(alone);
        await saveSecond();
        expect(await everywhere(), 'the second one saved').toEqual(both);
        await boot({ secret: SECRETS.literal });
        expect(await everywhere(), 'restarted').toEqual(both);
        await ok('DELETE', second);
        expect(await everywhere(), 'the second one deleted').toEqual(alone);
    }, CASE_LIMIT);

    it('the second flow is there first, and an upgrade ships the name with `config.secretRef`: both answer', async () => {
        await boot();
        await makeOther();
        await saveSecond();
        expect(await accepts(FLOW), 'the saved flow alone').toEqual({ second: 'second' });
        await boot({ secretRef: REF });
        expect(await everywhere()).toEqual({ core: { named: 'shipped' }, other: { second: 'second' }, bare: {} });
        await ok('DELETE', second);
        expect(await everywhere(), 'the second one deleted').toEqual({ core: { named: 'shipped' }, other: {}, bare: { named: 'shipped' } });
    }, CASE_LIMIT);

    it('the shipped flow is customized: it takes the administrator\'s secret, the second its own, and neither signs with the other\'s', async () => {
        await boot({ secret: SECRETS.literal });
        await makeOther();
        await saveSecond({});
        await ensurePair(stack!, admin, CORE);
        await ok('PUT', inPair(`/meta/flow/${FLOW}`, CORE), declaredOverride(hooked('shipped', { secret: SECRETS.admin }, { signingSecret: ADMIN_SIGN }), CORE, '1.0.0'));
        expect(await everywhere()).toEqual({ core: { admin: 'shipped' }, other: { second: 'second' }, bare: {} });
        const automation: any = await stack!.kernel.getServiceAsync('automation');
        const signsWith = (packageId: string) => automation.resolveFlowCredential(automation.flowSlotKey(packageId, FLOW), 'call', 'signingSecret');
        expect([await signsWith(CORE), await signsWith(OTHER)]).toEqual([ADMIN_SIGN, undefined]);
    }, CASE_LIMIT);

    it('a flow with no secret of its own takes no post: the shipped one is never armed with the second\'s, and a second one is refused by the save', async () => {
        await boot({});
        await makeOther();
        const refused = await send('PUT', second, hooked('second', {}));
        expect([refused.status, JSON.parse(refused.text).code]).toEqual([422, 'INVALID_METADATA']);
        await saveSecond();
        expect(await everywhere()).toEqual({ core: {}, other: { second: 'second' }, bare: {} });
    }, CASE_LIMIT);
});
