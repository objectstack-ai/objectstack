// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow whose name no package holds uses only a stored credential that names
 * no package; a flow a package stores keeps that package's credential.
 *
 * On the real composition: ObjectKernel, ObjectQLPlugin with its metadata
 * protocol, driver-sql on a better-sqlite3 file, the automation service, and an
 * HTTP receiver the `http` step really sends to. Every case saves a flow with
 * its credentials through the metadata save door in one boot and reads it in
 * the next. Both kernel shapes run: one that loads stored flows into its
 * registry, and one that does not. Every value is a probe sentinel, not a
 * credential.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, signHttpBody, type Plugin, type PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SysSecret } from '@objectstack/platform-objects';
import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine, FlowTriggerBinding } from './engine.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const PKG = 'com.qa.stored-credential';
const FLOW = 'qa_stored_credential';
const HOOK = 'pin-stored-hook-6e02';
const SIGN = 'pin-stored-sign-b91d';
const SIGNATURE = 'x-objectstack-signature';

let server: Server;
let baseUrl: string;
const received: Array<{ signature: unknown; body: string }> = [];
const kernels: ObjectKernel[] = [];
const dirs: string[] = [];

beforeAll(async () => {
    // The receiver listens on loopback, which the outbound guard refuses unless allowlisted.
    vi.stubEnv('OS_EGRESS_ALLOWED_TARGETS', '127.0.0.1');
    server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
            received.push({ signature: req.headers[SIGNATURE], body: Buffer.concat(chunks).toString('utf8') });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
    received.length = 0;
});
afterEach(async () => {
    vi.restoreAllMocks();
    for (const k of kernels.splice(0)) await k.shutdown().catch(() => {});
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const cipher = {
    encrypt: async (plain: string) => ({ id: `sec_${plain}`, kmsKeyId: 'test', alg: 'test-rev', version: 1, ciphertext: [...plain].reverse().join('') }),
    decrypt: async (handle: { ciphertext: string }) => [...handle.ciphertext].reverse().join(''),
    rotateKey: async (handle: object) => handle,
    digest: (plain: string) => `d:${plain.length}`,
    keyedDigest: async (plain: string) => `k:${plain.length}`,
};

/** An inbound flow whose `http` step signs; `autolaunched`: the same flow with no webhook. */
const flowBody = (secrets: { hook?: string; sign?: string } = {}, type: 'api' | 'autolaunched' = 'api') => ({
    name: FLOW,
    label: 'Stored credential',
    type,
    status: 'active',
    nodes: [
        {
            id: 'begin', type: 'start', label: 'Start',
            ...(type === 'api' ? { config: { triggerType: 'api', hookId: 'h1', ...(secrets.hook ? { secret: secrets.hook } : {}) } } : {}),
        },
        {
            id: 'callout', type: 'http', label: 'Callout',
            config: { url: `${baseUrl}/out`, method: 'POST', body: { a: 1 }, ...(secrets.sign ? { signingSecret: secrets.sign } : {}) },
        },
        { id: 'finish', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'begin', target: 'callout' },
        { id: 'e2', source: 'callout', target: 'finish' },
    ],
});

const SHAPES = [
    { shape: 'a kernel that loads stored flows into its registry', options: {} },
    { shape: 'a kernel that does not load stored flows into its registry', options: { environmentId: 'env_qa' } },
] as const;

async function boot(file: string, options: { environmentId?: string }, start?: (engine: AutomationEngine) => void) {
    const kernel = new ObjectKernel({ logger: { level: 'fatal' }, gracefulShutdown: false } as never);
    kernels.push(kernel);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
    const armed = new Map<string, FlowTriggerBinding>();
    const warned: string[] = [];
    await kernel.use({
        name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
        async init(ctx: PluginContext) {
            ctx.registerService('driver.default', driver);
            const warn = ctx.logger.warn.bind(ctx.logger);
            vi.spyOn(ctx.logger, 'warn').mockImplementation((message: string, meta?: Record<string, unknown>) => {
                warned.push(`${message} ${JSON.stringify(meta ?? {})}`);
                warn(message, meta);
            });
        },
    } as Plugin);
    await kernel.use(new ObjectQLPlugin(options as never));
    await kernel.use(new AutomationServicePlugin());
    await kernel.use({
        name: 'test.host', type: 'standard', version: '1.0.0',
        dependencies: ['com.objectstack.engine.objectql', 'com.objectstack.service-automation'],
        async init(ctx: PluginContext) {
            const ql = ctx.getService<ObjectQL>('objectql');
            ql.registry.registerObject(SysSecret as never, 'test.host');
            ql.setCryptoProvider(cipher as never);
            // With an environment id the metadata plugin, not ObjectQL, provides the metadata tables.
            if (options.environmentId) {
                await ctx.getService<{ register(m: unknown): Promise<void> }>('manifest').register({
                    id: 'com.objectstack.metadata-objects', name: 'Metadata Platform Objects', version: '1.0.0', type: 'plugin', scope: 'system',
                    objects: [SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject, SysMetadataAuditObject],
                });
            }
            ctx.getService<AutomationEngine>('automation').registerTrigger({
                type: 'api',
                start: (binding: FlowTriggerBinding) => { armed.set(binding.flowName, binding); },
                stop: (name: string) => { armed.delete(name); },
            } as never);
        },
        async start(ctx: PluginContext) {
            start?.(ctx.getService<AutomationEngine>('automation'));
        },
    } as Plugin);
    await kernel.bootstrap();
    const ql = kernel.getService<ObjectQL>('objectql');
    await installDefaultOrganization(ql as never);
    return {
        engine: kernel.getService<AutomationEngine>('automation'),
        protocol: kernel.getService<{ saveMetaItem(r: object): Promise<unknown> }>('protocol'),
        ql, armed, warned,
        passedOver: () => warned.filter((line) => line.includes('is not used. No package holds this flow')),
        stop: async () => { await kernel.shutdown(); },
    };
}

/** A database where PKG saved the flow with both credentials. `gone`: its stored flow is no longer there. */
async function saved(options: { environmentId?: string }, gone = false): Promise<string> {
    const dir = mkdtempSync(join(tmpdir(), 'os-stored-credential-'));
    dirs.push(dir);
    const file = join(dir, 'qa.db');
    const { protocol, ql, stop } = await boot(file, options);
    (ql.registry as unknown as { installPackage(m: object, kind: string): unknown })
        .installPackage({ id: PKG, name: PKG, version: '1.0.0' }, 'authored');
    await protocol.saveMetaItem({ type: 'flow', name: FLOW, packageId: PKG, item: flowBody({ hook: HOOK, sign: SIGN }) });
    const rows = await ql.find('sys_flow_credential', { context: { isSystem: true } } as never) as Array<{ flow_package?: unknown }>;
    expect(rows.map((row) => row.flow_package)).toEqual([PKG, PKG]);
    if (gone) await ql.delete('sys_metadata', { where: { type: 'flow', name: FLOW }, multi: true, context: { isSystem: true } } as never);
    await stop();
    return file;
}

describe.each(SHAPES)('$shape', ({ options }) => {
    it('a flow a package stores keeps its webhook and its signing secret, and nothing is said', async () => {
        const { engine, armed, passedOver } = await boot(await saved(options), options);
        expect(await armed.get(FLOW)?.resolveSecret?.()).toBe(HOOK);
        expect((await engine.execute(FLOW)).success).toBe(true);
        expect(received).toHaveLength(1);
        expect(received[0].signature).toBe(signHttpBody(received[0].body, SIGN));
        expect(passedOver()).toEqual([]);
    });

    it('a flow registered in code uses only a stored credential that names no package, and each step without one is named once', async () => {
        const file = await saved(options, true);
        const refused: string[] = [];
        const { engine, armed, passedOver } = await boot(file, options, (automation) => {
            try {
                automation.registerFlow(FLOW, flowBody() as never);
            } catch (err) {
                refused.push((err as Error).message);
            }
            automation.registerFlow(FLOW, flowBody({}, 'autolaunched') as never);
        });
        expect(refused).toHaveLength(1);
        expect(refused[0]).toContain(FLOW);
        expect(armed.has(FLOW)).toBe(false);

        // Named while the kernel boots, before the step ever runs.
        const said = passedOver();
        expect(said.map((line) => /step '(\w+)'/.exec(line)?.[1]).sort()).toEqual(['begin', 'callout']);
        for (const line of said) {
            expect(line).toContain(`flow '${FLOW}'`);
            for (const kept of [PKG, HOOK, SIGN]) expect(line).not.toContain(kept);
        }
        await engine.execute(FLOW);
        await engine.execute(FLOW);
        expect(received.map((request) => request.signature)).toEqual([undefined, undefined]);
        expect(passedOver()).toEqual(said);
    });
});
