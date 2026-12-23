// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow credential belongs to one flow of one package — on the real
 * composition (the CRM app with one more shipped flow, ObjectQL over SQLite,
 * security, REST and the dispatcher, the automation service, the host crypto
 * provider), every save, publish and delete through its HTTP door.
 *
 * The shipped flow and a writable package's own flow have one name, one start
 * node id and one `http` node id. Each door is pinned from both sides: the
 * package that writes gets its own credential, and the other flow keeps its.
 *
 * The inbound door is the real `ApiTrigger` on the real engine, asked the way
 * the mounted route asks it (the engine routes the address, the trigger
 * verifies). Every write is made by a person who holds `manage_metadata` and
 * nothing else; a person without it reaches the store through no door. Every
 * value is a probe sentinel, not a credential.
 */
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { createInProcessAuthoringRegistry } from '@objectstack/runtime';
import { ApiTrigger } from '@objectstack/trigger-api';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { declaredOverride, ensurePair, inPair } from './customization-pair.js';

const CRM = 'com.example.crm';
const CRM_NS = 'crm';
const OWN = 'com.dogfood.second';
const OWN_NS = 'dogsecond';
const THIRD = 'com.dogfood.third';
const SHIPPED = 'zz_pkg_hook';
const STORED = 'zz_pkg_stored';

const SHIPPED_HOOK = 'pin-pkgcred-shipped-hook-81f0';
const SHIPPED_SIGN = 'pin-pkgcred-shipped-sign-c2d4';
const ADMIN_HOOK = 'pin-pkgcred-admin-hook-7be1';
const ADMIN_SIGN = 'pin-pkgcred-admin-sign-019c';
const OWN_HOOK = 'pin-pkgcred-own-hook-55aa';
const OWN_HOOK_2 = 'pin-pkgcred-own-hook-2-e40b';
const OWN_SIGN = 'pin-pkgcred-own-sign-93d7';
const THIRD_HOOK = 'pin-pkgcred-third-hook-6c12';
const SYSTEM = { isSystem: true } as const;
const AUTHOR_SET = 'zz_pkgcred_author';
const AUTHOR = 'pkgcred.author@example.com';
const MEMBER = 'pkgcred.member@example.com';

function inbound(name: string, secrets: { hook?: string; sign?: string } = {}, label = 'Inbound probe') {
    return {
        name,
        label,
        type: 'api',
        status: 'active',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { hookId: 'h1', ...(secrets.hook !== undefined ? { secret: secrets.hook } : {}) } },
            {
                id: 'call',
                type: 'http',
                label: 'Call',
                config: { url: 'https://example.invalid/out', method: 'POST', ...(secrets.sign !== undefined ? { signingSecret: secrets.sign } : {}) },
            },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'call' },
            { id: 'e2', source: 'call', target: 'end' },
        ],
    };
}

const sign = (secret: string, body: string) => {
    const t = Math.floor(Date.now() / 1000);
    return `t=${t},v1=` + createHmac('sha256', secret).update(`${t}.${body}`, 'utf8').digest('hex');
};
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : Array.isArray(r?.value) ? r.value : []);

/** Rewrite every row as an earlier release left it: keyed by the position alone, naming no package. */
async function asEarlierRelease(ql: any): Promise<void> {
    const seen = new Set<string>();
    for (const row of rowsOf(await ql.find('sys_flow_credential', { where: { flow_name: SHIPPED }, context: SYSTEM }))) {
        const at = JSON.stringify([row.state, row.node_id, row.credential_key]);
        if (seen.has(at)) {
            await ql.delete('sys_flow_credential', { where: { id: row.id }, context: SYSTEM });
            continue;
        }
        seen.add(at);
        const position = createHash('sha256').update(JSON.stringify([row.node_id, row.credential_key]), 'utf8').digest('hex');
        await ql.update('sys_flow_credential', { id: row.id, position, flow_package: null }, { context: SYSTEM });
    }
}

describe('a flow credential belongs to one flow of one package, at every door', () => {
    let stack: VerifyStack;
    let token: string;
    let member: string;
    let ql: any;
    let automation: any;
    let trigger: ApiTrigger;

    beforeAll(async () => {
        const app = crmStack as unknown as { flows?: unknown[] };
        stack = await bootStack(
            { ...app, flows: [...(app.flows ?? []), inbound(SHIPPED, { hook: SHIPPED_HOOK, sign: SHIPPED_SIGN })] } as never,
            { automation: true },
        );
        const admin = await stack.signIn();
        ql = await stack.kernel.getServiceAsync('objectql');
        automation = await stack.kernel.getServiceAsync('automation');
        trigger = new ApiTrigger(() => ({ publish: async () => 'msg', subscribe: async () => {}, unsubscribe: async () => {} }), { info() {}, warn() {}, debug() {} });
        automation.registerTrigger(trigger);
        const pair = await ensurePair(stack, admin, CRM);
        const authorSet = await stack.apiAs(admin, 'PUT', `/meta/permission/${AUTHOR_SET}?package=${pair}`, {
            name: AUTHOR_SET, label: 'Metadata author', objects: {}, systemPermissions: ['manage_metadata'],
        });
        expect(authorSet.status, await authorSet.clone().text()).toBe(200);
        token = await stack.signUp(AUTHOR);
        member = await stack.signUp(MEMBER);
        const author = await ql.findOne('sys_user', { where: { email: AUTHOR }, context: SYSTEM });
        await ql.insert('sys_user_permission_set', { user_id: author.id, permission_set: AUTHOR_SET }, { context: SYSTEM });
        for (const [id, namespace] of [[OWN, OWN_NS], [THIRD, 'dogthird']]) {
            const res = await stack.apiAs(admin, 'POST', '/packages', { id, name: id, namespace, version: '1.0.0', type: 'app' });
            expect(res.status, await res.clone().text()).toBeLessThan(300);
        }
    }, 180_000);

    afterAll(async () => {
        await stack?.stop();
    });

    const send = async (method: string, path: string, body?: unknown, as = token) => {
        const res = await stack.apiAs(as, method, path, body as never);
        // The re-arm a metadata write raises is not awaited by the door.
        await new Promise((r) => setTimeout(r, 300));
        return { status: res.status, text: await res.text() };
    };
    const save = async (name: string, packageId: string, body: unknown, query = '') => {
        const res = await send('PUT', `/meta/flow/${name}?package=${packageId}${query}`, body);
        expect(res.status, res.text).toBe(200);
    };

    /** The slot an address reaches, as the mounted route asks the engine; `undefined`: none, the door's one refusal. */
    function keyAt(name: string, namespace?: string): string | undefined {
        const address = namespace === undefined ? undefined : { qualifier: namespace, namespaceOwners: ql.registry.getNamespaceOwners(namespace) ?? [] };
        const slot = automation.inboundHookSlot(name, address);
        if (slot === undefined) return name;
        return slot.status === 'served' ? slot.key : undefined;
    }
    async function post(name: string, namespace: string | undefined, secret: string): Promise<number> {
        const key = keyAt(name, namespace);
        if (key === undefined) return 401;
        const body = JSON.stringify({ probe: Math.random() });
        return (await trigger.handleRequest({ flowName: key, hookId: 'h1', rawBody: body, signatureHeader: sign(secret, body) })).status;
    }
    const signsWith = (name: string, namespace?: string): Promise<string | undefined> =>
        automation.resolveFlowCredential(keyAt(name, namespace), 'call', 'signingSecret');
    const rows = async (name: string): Promise<any[]> =>
        rowsOf(await ql.find('sys_flow_credential', { where: { flow_name: name }, context: SYSTEM }));

    /** The draft-saving tool the MCP door and an AI assistant serve, for the person signed in as `as`. */
    async function saveDraftByTool(as: string, name: string, packageId: string, item: unknown) {
        const registry = await createInProcessAuthoringRegistry(stack.kernel as never, { executionContext: (await stack.contextFor(as)) as never });
        const answer = await registry.execute({
            type: 'tool-call', toolCallId: 'c1', toolName: 'save_metadata_draft', input: { type: 'flow', name, package: packageId, item },
        } as never);
        return { admitted: registry.admitted, text: JSON.stringify(answer), isError: (answer as { isError?: boolean }).isError === true };
    }

    it('a person without `manage_metadata` is refused at every door; one who holds only that is not', async () => {
        const held = await stack.contextFor(token) as { systemPermissions?: string[]; positions?: string[] };
        expect(held.systemPermissions).toEqual(['manage_metadata']);
        expect(held.positions ?? []).not.toContain('platform_admin');
        const body = inbound(SHIPPED, { hook: THIRD_HOOK }, 'Member');
        for (const [method, path, sent] of [
            ['PUT', `/meta/flow/${SHIPPED}?package=${OWN}`, body],
            ['PUT', `/meta/flow/${SHIPPED}?package=${OWN}&mode=draft`, body],
            ['POST', `/meta/flow/${SHIPPED}/publish?package=${OWN}`, {}],
            ['DELETE', `/meta/flow/${SHIPPED}?package=${OWN}`, undefined],
            ['POST', `/packages/${OWN}/publish-drafts`, {}],
            ['POST', `/automation/${SHIPPED}/clone`, { name: 'zz_member_copy', label: 'Copy', package: OWN }],
            ['PUT', `/automation/${SHIPPED}`, body],
        ] as const) {
            const res = await send(method, path, sent, member);
            expect(res.status, `${method} ${path}: ${res.text}`).toBe(403);
        }
        const tool = await saveDraftByTool(member, SHIPPED, OWN, body);
        expect([tool.admitted, tool.isError], tool.text).toEqual([false, true]);
        expect(await rows(SHIPPED)).toEqual([]);
        expect(await post(SHIPPED, undefined, SHIPPED_HOOK)).toBe(202);
    });

    it('direct save: a package\'s own flow gets its own secrets, and the shipped flow of that name keeps its', async () => {
        // An administrator's customization of the shipped flow set these two.
        const customized = await send('PUT', inPair(`/meta/flow/${SHIPPED}`, CRM), declaredOverride(inbound(SHIPPED, { hook: ADMIN_HOOK, sign: ADMIN_SIGN }), CRM, '1.0.0'));
        expect(customized.status, customized.text).toBe(200);
        expect(await post(SHIPPED, undefined, ADMIN_HOOK)).toBe(202);

        await save(SHIPPED, OWN, inbound(SHIPPED, { hook: OWN_HOOK, sign: OWN_SIGN }, 'Own'));
        expect(await post(SHIPPED, CRM_NS, ADMIN_HOOK)).toBe(202);
        expect(await post(SHIPPED, CRM_NS, OWN_HOOK)).toBe(401);
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK)).toBe(202);
        expect(await post(SHIPPED, OWN_NS, ADMIN_HOOK)).toBe(401);
        expect(await signsWith(SHIPPED, CRM_NS)).toBe(ADMIN_SIGN);
        expect(await signsWith(SHIPPED, OWN_NS)).toBe(OWN_SIGN);
        // The bare hook names neither flow.
        for (const secret of [ADMIN_HOOK, OWN_HOOK, SHIPPED_HOOK]) expect(await post(SHIPPED, undefined, secret)).toBe(401);
    });

    it('a second save, in the served form or with a new secret, still reaches its own flow only', async () => {
        await save(SHIPPED, OWN, inbound(SHIPPED, {}, 'Edited'));
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK)).toBe(202);
        await save(SHIPPED, OWN, inbound(SHIPPED, { hook: OWN_HOOK_2 }, 'Rotated'));
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK_2)).toBe(202);
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK)).toBe(401);
        expect(await post(SHIPPED, CRM_NS, ADMIN_HOOK)).toBe(202);
    });

    it('draft save and publish: the draft\'s secret goes live for its own package\'s flow only', async () => {
        await save(SHIPPED, OWN, inbound(SHIPPED, { hook: OWN_HOOK }, 'Drafted'), '&mode=draft');
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK_2)).toBe(202);
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK)).toBe(401);
        const published = await send('POST', `/meta/flow/${SHIPPED}/publish?package=${OWN}`, {});
        expect(published.status, published.text).toBe(200);
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK)).toBe(202);
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK_2)).toBe(401);
        expect(await post(SHIPPED, CRM_NS, ADMIN_HOOK)).toBe(202);
        expect(await signsWith(SHIPPED, CRM_NS)).toBe(ADMIN_SIGN);
        expect((await rows(SHIPPED)).filter((r) => r.state === 'draft')).toEqual([]);
    });

    it('draft save by the authoring tool: the same rule', async () => {
        const saved = await saveDraftByTool(token, SHIPPED, OWN, inbound(SHIPPED, { hook: OWN_HOOK_2 }, 'By tool'));
        expect([saved.admitted, saved.isError], saved.text).toEqual([true, false]);
        for (const secret of [OWN_HOOK_2, ADMIN_HOOK]) expect(saved.text).not.toContain(secret);
        expect((await rows(SHIPPED)).filter((r) => r.state === 'draft').map((r) => r.flow_package)).toEqual([OWN]);
        const published = await send('POST', `/meta/flow/${SHIPPED}/publish?package=${OWN}`, {});
        expect(published.status, published.text).toBe(200);
        expect(await post(SHIPPED, OWN_NS, OWN_HOOK_2)).toBe(202);
        expect(await post(SHIPPED, CRM_NS, ADMIN_HOOK)).toBe(202);
        expect(await signsWith(SHIPPED, CRM_NS)).toBe(ADMIN_SIGN);
    });

    it('clone: a flow that holds a secret is not copied, by its address or by the bare name', async () => {
        for (const at of [`${CRM_NS}/${SHIPPED}`, `${OWN_NS}/${SHIPPED}`, SHIPPED]) {
            const res = await send('POST', `/automation/${at}/clone`, { name: 'zz_pkg_copy', label: 'Copy', package: OWN });
            expect(res.status, `${at}: ${res.text}`).toBe(409);
        }
        // One of the two disabled: the bare name is then the enabled flow's, and still refused.
        const off = await send('PATCH', `/packages/${OWN}/disable`, {});
        expect(off.status, off.text).toBe(200);
        try {
            for (const at of [SHIPPED, `${CRM_NS}/${SHIPPED}`]) {
                const res = await send('POST', `/automation/${at}/clone`, { name: 'zz_pkg_copy', label: 'Copy' });
                expect(res.status, `${at}: ${res.text}`).toBe(409);
                expect(res.text).toContain('cannot be cloned in one step');
            }
        } finally {
            const on = await send('PATCH', `/packages/${OWN}/enable`, {});
            expect(on.status, on.text).toBe(200);
        }
        expect(await rows('zz_pkg_copy')).toEqual([]);
    });

    it('check: a package\'s flow with no secret set is refused as having none', async () => {
        const direct = await send('PUT', `/meta/flow/${SHIPPED}?package=${THIRD}`, inbound(SHIPPED, {}, 'Third'));
        expect(direct.status, direct.text).toBe(422);
        await save(SHIPPED, THIRD, inbound(SHIPPED, {}, 'Third'), '&mode=draft');
        const published = await send('POST', `/meta/flow/${SHIPPED}/publish?package=${THIRD}`, {});
        expect(published.status, published.text).toBe(422);
        const dropped = await send('DELETE', `/meta/flow/${SHIPPED}?package=${THIRD}&state=draft`);
        expect(dropped.status, dropped.text).toBeLessThan(300);
    });

    it('delete: the package\'s own secrets go with its flow, and the shipped flow keeps the ones it had', async () => {
        const deleted = await send('DELETE', `/meta/flow/${SHIPPED}?package=${OWN}`);
        expect(deleted.status, deleted.text).toBe(200);
        expect([...new Set((await rows(SHIPPED)).map((r) => r.flow_package))]).toEqual([CRM]);
        expect(await post(SHIPPED, undefined, ADMIN_HOOK)).toBe(202);
        expect(await post(SHIPPED, undefined, OWN_HOOK)).toBe(401);
        expect(await signsWith(SHIPPED)).toBe(ADMIN_SIGN);
    });

    it('two writable packages: each flow has its own secrets, and deleting one leaves the other', async () => {
        await save(STORED, OWN, inbound(STORED, { hook: OWN_HOOK, sign: OWN_SIGN }));
        expect(await post(STORED, undefined, OWN_HOOK)).toBe(202);
        await save(STORED, THIRD, inbound(STORED, { hook: THIRD_HOOK }));
        expect((await rows(STORED)).map((r) => `${r.flow_package}:${r.node_id}`).sort()).toEqual([`${OWN}:call`, `${OWN}:start`, `${THIRD}:start`]);
        const deleted = await send('DELETE', `/meta/flow/${STORED}?package=${THIRD}`);
        expect(deleted.status, deleted.text).toBe(200);
        expect(await post(STORED, undefined, OWN_HOOK)).toBe(202);
        expect(await post(STORED, undefined, THIRD_HOOK)).toBe(401);
        expect(await signsWith(STORED)).toBe(OWN_SIGN);
    });

    it('a secret saved by an earlier release works for one package, and is refused once a second holds the name, until it is saved again', async () => {
        const customize = (secrets: { hook?: string; sign?: string }) =>
            send('PUT', inPair(`/meta/flow/${SHIPPED}`, CRM), declaredOverride(inbound(SHIPPED, secrets), CRM, '1.0.0'));
        await asEarlierRelease(ql);
        expect(await post(SHIPPED, undefined, ADMIN_HOOK)).toBe(202);
        expect(await signsWith(SHIPPED)).toBe(ADMIN_SIGN);

        const second = async () => {
            expect(await post(SHIPPED, OWN_NS, OWN_HOOK)).toBe(202);
            expect(await post(SHIPPED, OWN_NS, ADMIN_HOOK)).toBe(401);
            expect(await signsWith(SHIPPED, OWN_NS)).toBe(OWN_SIGN);
        };
        await save(SHIPPED, OWN, inbound(SHIPPED, { hook: OWN_HOOK, sign: OWN_SIGN }, 'Own'));
        await second();
        for (const secret of [ADMIN_HOOK, SHIPPED_HOOK, OWN_HOOK]) expect(await post(SHIPPED, CRM_NS, secret)).toBe(503);
        await expect(signsWith(SHIPPED, CRM_NS)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        const withheld = await customize({});
        expect(withheld.status, withheld.text).toBe(409);
        expect(withheld.text).toContain(`Flow '${SHIPPED}' of package`);
        expect(withheld.text).toContain('Set it again on the flow and save');
        await second();

        const again = await customize({ hook: ADMIN_HOOK, sign: ADMIN_SIGN });
        expect(again.status, again.text).toBe(200);
        expect(await post(SHIPPED, CRM_NS, ADMIN_HOOK)).toBe(202);
        expect(await signsWith(SHIPPED, CRM_NS)).toBe(ADMIN_SIGN);
        await second();
    });
});

describe('the first boot after an upgrade', () => {
    /** Boot, run `prepare`, leave the store as an earlier release left it, and boot again: the second stack, and what it logged. */
    async function upgraded(prepare: (stack: VerifyStack, admin: string) => Promise<void>): Promise<{ stack: VerifyStack; admin: string; lines: string[] }> {
        const databaseFile = join(mkdtempSync(join(tmpdir(), 'dogfood-flow-credential-')), 'verify.db');
        const app = crmStack as unknown as { flows?: unknown[] };
        const boot = () => bootStack(
            { ...app, flows: [...(app.flows ?? []), inbound(SHIPPED, { hook: SHIPPED_HOOK, sign: SHIPPED_SIGN })] } as never,
            { automation: true, databaseFile },
        );
        const before = await boot();
        try {
            const admin = await before.signIn();
            await ensurePair(before, admin, CRM);
            const created = await before.apiAs(admin, 'POST', '/packages', { id: OWN, name: OWN, namespace: OWN_NS, version: '1.0.0', type: 'app' });
            expect(created.status, await created.clone().text()).toBeLessThan(300);
            await put(before, admin, inPair(`/meta/flow/${SHIPPED}`, CRM), declaredOverride(inbound(SHIPPED, { hook: ADMIN_HOOK, sign: ADMIN_SIGN }), CRM, '1.0.0'));
            await prepare(before, admin);
            const ql: any = await before.kernel.getServiceAsync('objectql');
            await asEarlierRelease(ql);
            await ql.delete('sys_migration', { where: { id: 'flow-credential-owners' }, context: SYSTEM });
        } finally {
            await before.stop();
        }
        const lines: string[] = [];
        const spies = [process.stdout, process.stderr].map((stream) =>
            vi.spyOn(stream, 'write').mockImplementation((chunk) => { lines.push(...String(chunk).split('\n')); return true; }));
        try {
            const stack = await boot();
            return { stack, admin: await stack.signIn(), lines: lines.filter((line) => line.includes(`[Automation] flow '${SHIPPED}'`) && line.includes('credential')) };
        } finally {
            for (const spy of spies) spy.mockRestore();
        }
    }
    async function put(stack: VerifyStack, as: string, path: string, body: unknown): Promise<void> {
        const res = await stack.apiAs(as, 'PUT', path, body as never);
        expect(res.status, await res.clone().text()).toBe(200);
        await new Promise((r) => setTimeout(r, 300));
    }
    /** The secret `packageId`'s flow verifies its posts with. */
    async function hookOf(stack: VerifyStack, packageId: string): Promise<string | undefined> {
        const automation: any = await stack.kernel.getServiceAsync('automation');
        return automation.resolveFlowCredential(automation.flowSlotKey(packageId, SHIPPED) ?? SHIPPED, 'start', 'secret');
    }
    const own = `/meta/flow/${SHIPPED}?package=${OWN}`;

    it('one package holds the name: its secret keeps working when a second takes the name later', async () => {
        const { stack, admin, lines } = await upgraded(async () => {});
        try {
            expect(lines).toEqual([]);
            expect(await hookOf(stack, CRM)).toBe(ADMIN_HOOK);
            await put(stack, admin, own, inbound(SHIPPED, { hook: OWN_HOOK }, 'Own'));
            expect([await hookOf(stack, CRM), await hookOf(stack, OWN)]).toEqual([ADMIN_HOOK, OWN_HOOK]);
        } finally {
            await stack.stop();
        }
    }, 120_000);

    it('a second package has only a draft of it: reading, publishing and deleting drafts leave the live secret working', async () => {
        const { stack, admin, lines } = await upgraded(async (before, as) => {
            await put(before, as, `${own}&mode=draft`, inbound(SHIPPED, {}, 'Drafted'));
        });
        try {
            expect(lines).toHaveLength(1);
            expect(lines[0]).toContain('was left as it was');
            const pair = inPair(`/meta/flow/${SHIPPED}`, CRM);
            const works = async (after: string) => expect(await hookOf(stack, CRM), after).toBe(ADMIN_HOOK);
            await works('the boot');
            const read = await stack.apiAs(admin, 'GET', `${own}&state=draft`);
            expect(read.status, await read.clone().text()).toBe(200);
            await works('a read of the other draft');
            await put(stack, admin, `${pair}&mode=draft`, declaredOverride(inbound(SHIPPED, {}, 'Relabelled'), CRM, '1.0.0'));
            const published = await stack.apiAs(admin, 'POST', inPair(`/meta/flow/${SHIPPED}/publish`, CRM), {} as never);
            expect(published.status, await published.clone().text()).toBe(200);
            await works('the publish of its own draft');
            const dropped = await stack.apiAs(admin, 'DELETE', `${own}&state=draft`);
            expect(dropped.status, await dropped.clone().text()).toBe(200);
            await works('the delete of the other draft');
        } finally {
            await stack.stop();
        }
    }, 120_000);

    it('two hold it, one of them disabled: neither is given it, and the log says once what to do', async () => {
        const { stack, admin, lines } = await upgraded(async (before, as) => {
            await put(before, as, own, inbound(SHIPPED, { hook: OWN_HOOK }, 'Own'));
            expect((await before.apiAs(as, 'PATCH', `/packages/${OWN}/disable`, {} as never)).status).toBe(200);
        });
        try {
            expect(lines).toHaveLength(1);
            for (const text of [`package '${CRM}'`, 'Set it again on the flow and save']) expect(lines[0]).toContain(text);
            for (const secret of [ADMIN_HOOK, OWN_HOOK, SHIPPED_HOOK]) expect(lines[0]).not.toContain(secret);
            await expect(hookOf(stack, CRM)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
            await put(stack, admin, inPair(`/meta/flow/${SHIPPED}`, CRM), declaredOverride(inbound(SHIPPED, { hook: ADMIN_HOOK, sign: ADMIN_SIGN }), CRM, '1.0.0'));
            expect(await hookOf(stack, CRM)).toBe(ADMIN_HOOK);
        } finally {
            await stack.stop();
        }
    }, 120_000);
});
