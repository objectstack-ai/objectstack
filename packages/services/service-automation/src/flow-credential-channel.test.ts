// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20790] The write-only flow credential channel, on a real ObjectQL engine
 * over SQLite — the #7799 seam it reuses (a `secret`-typed field the engine
 * encrypts, masks and dereferences) is the engine's, so nothing about it is
 * stubbed here.
 *
 * Pinned: a channel write and its masked reads; the per-position write rule
 * (absent keeps, an explicit value rotates, `''` clears, a vanished position
 * is dropped); a draft never touches the live credential until it is
 * promoted; a restore strip writes nothing; and with no crypto provider a
 * save carrying a credential is refused before anything is written.
 *
 * Every value is a probe sentinel, not a credential.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import { SECRET_MASK } from '@objectstack/spec/data';
import type { CryptoContext, CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';

import {
    FLOW_CREDENTIAL_OBJECT,
    FLOW_CREDENTIAL_OWNERS_MIGRATION_ID,
    FLOW_CREDENTIAL_UNAVAILABLE_CODE,
    FLOW_CREDENTIAL_UNAVAILABLE_STATUS,
    FlowCredentialChannel,
    FlowCredentialChannelRefusal,
    FlowCredentialUnresolvableError,
    isUnplacedFlowCredentialRow,
    type FlowCredentialOwnership,
} from './flow-credential-channel.js';
import { AutomationEngine } from './engine.js';
import type { FlowTriggerBinding } from './engine.js';
import { redactFlowCredentials } from './flow-credential-projection.js';
import { SysMigration } from '@objectstack/platform-objects';
import { SysFlowCredential } from './sys-flow-credential.object.js';

const HOOK = 'pin-channel-hook-7a1c';
const SIGN = 'pin-channel-sign-3e9b';
const NESTED = 'pin-channel-nested-5d20';
const ROTATED = 'pin-channel-rotated-c4f1';
const DRAFTED = 'pin-channel-drafted-08aa';
const PACKAGED = 'pin-channel-packaged-literal-e2b6';
const ALL = [HOOK, SIGN, NESTED, ROTATED, DRAFTED];
const SYSTEM = { isSystem: true } as const;

/** Reversible stand-in cipher — the seam's behaviour is the engine's, not the cipher's. */
function fakeCrypto(): ICryptoProvider {
    let n = 0;
    return {
        async encrypt(plain: string, _ctx: CryptoContext): Promise<CryptoHandle> {
            n += 1;
            return { id: `sec_${n}`, kmsKeyId: 'test', alg: 'test-rev', version: 1, ciphertext: [...plain].reverse().join('') };
        },
        async decrypt(handle: CryptoHandle): Promise<string> {
            return [...handle.ciphertext].reverse().join('');
        },
        async rotateKey(handle: CryptoHandle): Promise<CryptoHandle> {
            return { ...handle, version: handle.version + 1 };
        },
        digest: (plain: string) => `d:${plain.length}`,
        keyedDigest: async (plain: string) => `k:${plain.length}`,
    };
}

const engines: ObjectQL[] = [];
afterEach(async () => {
    for (const e of engines.splice(0)) {
        try { await (e as any).destroy?.(); } catch { /* noop */ }
    }
});

async function boot(withCrypto = true, objects: unknown[] = []): Promise<ObjectQL> {
    const ql = new ObjectQL();
    engines.push(ql);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    await ql.init();
    (ql as any).registry.registerObject(SysSecret as never, 'test');
    (ql as any).registry.registerObject(SysFlowCredential as never, 'test');
    for (const object of objects) (ql as any).registry.registerObject(object as never, 'test');
    await ql.syncSchemas();
    if (withCrypto) ql.setCryptoProvider(fakeCrypto());
    return ql;
}

/** An inbound flow whose `http` node signs — one more inside a loop body. */
function inbound(secrets: { hook?: string; sign?: string; nested?: string } = {}) {
    const startConfig: Record<string, unknown> = { triggerType: 'api', hookId: 'h1' };
    if (secrets.hook !== undefined) startConfig.secret = secrets.hook;
    const signConfig: Record<string, unknown> = { url: 'https://example.invalid/out', method: 'POST' };
    if (secrets.sign !== undefined) signConfig.signingSecret = secrets.sign;
    const nestedConfig: Record<string, unknown> = { url: 'https://example.invalid/each', method: 'POST' };
    if (secrets.nested !== undefined) nestedConfig.signingSecret = secrets.nested;
    return {
        name: 'pin_inbound',
        label: 'Pin inbound',
        type: 'api',
        nodes: [
            { id: 'begin', type: 'start', label: 'Start', config: startConfig },
            { id: 'callout', type: 'http', label: 'Callout', config: signConfig },
            {
                id: 'each',
                type: 'loop',
                label: 'Each',
                config: {
                    collection: { dialect: 'cel', source: 'items' },
                    body: { nodes: [{ id: 'inner_call', type: 'http', label: 'Inner', config: nestedConfig }], edges: [] },
                },
            },
            { id: 'finish', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'begin', target: 'callout' },
            { id: 'e2', source: 'callout', target: 'each' },
            { id: 'e3', source: 'each', target: 'finish' },
        ],
    };
}

async function channelRows(ql: ObjectQL): Promise<any[]> {
    return (await ql.find(FLOW_CREDENTIAL_OBJECT, { context: SYSTEM } as never)) as any[];
}

const startNodeOf = (flow: any) => flow.nodes.find((n: any) => n.type === 'start');
const calloutOf = (flow: any) => flow.nodes.find((n: any) => n.id === 'callout');

describe('[#20790] a channel write, and its masked reads', () => {
    it('moves every credential out of the body, at every depth; stores ciphertext; every read returns the mask', async () => {
        const ql = await boot();
        const channel = new FlowCredentialChannel(() => ql as never);
        const body = inbound({ hook: HOOK, sign: SIGN, nested: NESTED });

        const stored = await channel.store({ name: 'pin_inbound', state: 'active', body });

        // The stored body is exactly what a read serves — no credential in it.
        expect(stored).toEqual(redactFlowCredentials(body).item);
        for (const s of ALL) expect(JSON.stringify(stored)).not.toContain(s);
        // …and the caller's body is untouched (copy-on-write).
        expect(startNodeOf(body).config.secret).toBe(HOOK);

        // One row per position; every engine read masks the value.
        const rows = await channelRows(ql);
        expect(rows.map((r) => `${r.node_id}.${r.credential_key}:${r.state}`).sort()).toEqual([
            'begin.secret:active',
            'callout.signingSecret:active',
            'inner_call.signingSecret:active',
        ]);
        for (const row of rows) expect(row.value).toBe(SECRET_MASK);
        for (const s of ALL) expect(JSON.stringify(rows)).not.toContain(s);
        // The ciphertext is not the cleartext either.
        const ciphers = (await ql.find('sys_secret', { context: SYSTEM } as never)) as any[];
        expect(ciphers).toHaveLength(3);
        for (const s of ALL) expect(JSON.stringify(ciphers)).not.toContain(s);

        // Only the privileged dereference gets the value back.
        expect(channel.holds('pin_inbound', 'begin', 'secret')).toBe(true);
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBe(HOOK);
        expect(await channel.resolve('pin_inbound', 'inner_call', 'signingSecret')).toBe(NESTED);
        expect(await channel.resolve('pin_inbound', 'finish', 'secret')).toBeUndefined();
    });

    it('a fresh channel reads which positions are held back from the store (the boot index)', async () => {
        const ql = await boot();
        await new FlowCredentialChannel(() => ql as never).store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: HOOK }) });
        const fresh = new FlowCredentialChannel(() => ql as never);
        expect(fresh.holds('pin_inbound', 'begin', 'secret')).toBe(false);
        expect(await fresh.loadIndex()).toBe(true);
        expect(fresh.holds('pin_inbound', 'begin', 'secret')).toBe(true);
        expect(fresh.held('pin_inbound')).toEqual([{ nodeId: 'begin', key: 'secret' }]);
    });
});

describe('[#20790] the per-position write rule', () => {
    it('absent keeps; an explicit value rotates; `\'\'` clears; a vanished position is dropped', async () => {
        const ql = await boot();
        const channel = new FlowCredentialChannel(() => ql as never);
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: HOOK, sign: SIGN }) });

        // The served (withheld) form round-trips: nothing changes.
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound() });
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBe(HOOK);
        expect(await channel.resolve('pin_inbound', 'callout', 'signingSecret')).toBe(SIGN);

        // Only an explicit value rotates.
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: ROTATED }) });
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBe(ROTATED);
        expect(await channel.resolve('pin_inbound', 'callout', 'signingSecret')).toBe(SIGN);

        // The cleared form removes the row and is stored as written.
        const cleared = await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ sign: '' }) });
        expect(calloutOf(cleared).config.signingSecret).toBe('');
        expect(await channel.resolve('pin_inbound', 'callout', 'signingSecret')).toBeUndefined();
        expect(channel.holds('pin_inbound', 'callout', 'signingSecret')).toBe(false);

        // A node whose kind no longer holds the credential loses its row.
        const retyped: any = inbound();
        startNodeOf(retyped).type = 'decision';
        await channel.store({ name: 'pin_inbound', state: 'active', body: retyped });
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBeUndefined();
        expect(await channelRows(ql)).toEqual([]);
    });

    it('a start node that names its secret by config.secretRef loses the held row, and the gate is told nothing', async () => {
        const ql = await boot();
        const channel = new FlowCredentialChannel(() => ql as never);
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: HOOK, sign: SIGN }) });

        const referenced: any = inbound();
        startNodeOf(referenced).config.secretRef = 'PIN_INBOUND_HOOK_SECRET';
        expect(await channel.heldPaths({ name: 'pin_inbound', state: 'active', item: referenced })).toEqual([
            'nodes.1.config.signingSecret',
        ]);
        const stored = await channel.store({ name: 'pin_inbound', state: 'active', body: referenced });
        // The reference is stored as written — it is a name, not a credential.
        expect(startNodeOf(stored).config).toEqual({ triggerType: 'api', hookId: 'h1', secretRef: 'PIN_INBOUND_HOOK_SECRET' });
        expect(channel.holds('pin_inbound', 'begin', 'secret')).toBe(false);
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBeUndefined();
        // The other credential is untouched.
        expect(await channel.resolve('pin_inbound', 'callout', 'signingSecret')).toBe(SIGN);
        expect((await channelRows(ql)).map((r) => r.credential_key)).toEqual(['signingSecret']);
    });

    it('the runtime gate is told where a withheld credential is held — never where one is cleared', async () => {
        const ql = await boot();
        const channel = new FlowCredentialChannel(() => ql as never);
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: HOOK, sign: SIGN }) });

        expect(await channel.heldPaths({ name: 'pin_inbound', state: 'active', item: inbound() })).toEqual([
            'nodes.0.config.secret',
            'nodes.1.config.signingSecret',
        ]);
        expect(await channel.heldPaths({ name: 'pin_inbound', state: 'active', item: inbound({ hook: '' }) })).toEqual([
            'nodes.1.config.signingSecret',
        ]);
        expect(await channel.heldPaths({ name: 'other_flow', state: 'active', item: inbound() })).toEqual([]);
    });
});

describe('[#20790] a draft-to-active promotion', () => {
    it('a draft save never touches the live credential; publishing the draft promotes it', async () => {
        const ql = await boot();
        const channel = new FlowCredentialChannel(() => ql as never);
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: HOOK, sign: SIGN }) });

        const draftBody = await channel.store({ name: 'pin_inbound', state: 'draft', body: inbound({ hook: DRAFTED }) });
        expect(JSON.stringify(draftBody)).not.toContain(DRAFTED);
        // The live hook still verifies with the published secret.
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBe(HOOK);
        // The publish gate reads the draft's withheld secret as present.
        expect(await channel.heldPaths({ name: 'pin_inbound', state: 'draft', item: draftBody })).toContain('nodes.0.config.secret');

        const { promoted } = await channel.promote({ name: 'pin_inbound', body: draftBody });
        expect(promoted).toBe(1);
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBe(DRAFTED);
        // A position the draft left withheld keeps its live credential.
        expect(await channel.resolve('pin_inbound', 'callout', 'signingSecret')).toBe(SIGN);
        // The draft's rows are consumed.
        expect((await channelRows(ql)).filter((r) => r.state === 'draft')).toEqual([]);
    });

    it('a draft that clears a credential removes the live one when published', async () => {
        const ql = await boot();
        const channel = new FlowCredentialChannel(() => ql as never);
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: HOOK, sign: SIGN }) });
        const draftBody = await channel.store({ name: 'pin_inbound', state: 'draft', body: inbound({ sign: '' }) });
        // Until published, the live callout still signs.
        expect(await channel.resolve('pin_inbound', 'callout', 'signingSecret')).toBe(SIGN);
        await channel.promote({ name: 'pin_inbound', body: draftBody });
        expect(await channel.resolve('pin_inbound', 'callout', 'signingSecret')).toBeUndefined();
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBe(HOOK);
    });

    it('deleting the stored rows drops the credentials of every state whose row is gone', async () => {
        const ql = await boot();
        const channel = new FlowCredentialChannel(() => ql as never);
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: HOOK }) });
        await channel.store({ name: 'pin_inbound', state: 'draft', body: inbound({ hook: DRAFTED }) });
        // Only the draft was discarded: the live credential stays.
        await channel.prune({ name: 'pin_inbound', liveStates: new Set(['active']) });
        expect((await channelRows(ql)).map((r) => r.state)).toEqual(['active']);
        // The flow is gone: so is its credential, and a later flow of the
        // same name never inherits it.
        await channel.prune({ name: 'pin_inbound', liveStates: new Set() });
        expect(await channelRows(ql)).toEqual([]);
        expect(channel.holds('pin_inbound', 'begin', 'secret')).toBe(false);
    });
});

/** Who holds the flow name, as the engine's registry answers it: nobody, one package, or two (`''`: the environment). */
function heldBy(...packages: string[]): FlowCredentialOwnership {
    const holder = (id: string) => (id === '' ? { kind: 'environment' as const } : { kind: 'package' as const, packageId: id });
    return {
        resolutionOf: (name) => {
            if (packages.length === 0) return { status: 'not-found' };
            if (packages.length === 1) return { status: 'resolved', item: {}, holder: holder(packages[0]) as never, via: 'unique-holder' };
            return {
                status: 'refused',
                reason: 'ambiguous-in-environment',
                type: 'flow',
                name,
                callerPackageId: null,
                candidates: packages.map(holder) as never,
                message: `The flow "${name}" is held by ${packages.length} packages in this environment (${packages.map((id) => `package "${id}"`).join(', ')}).`,
            };
        },
    };
}

const P1 = 'com.acme.alpha';
const P2 = 'com.acme.beta';
const OTHER = 'pin-channel-other-package-61d7';
const NAME = 'pin_inbound';
const withoutCallout = (body: any) => ({ ...body, nodes: body.nodes.filter((n: any) => n.id !== 'callout') });
const channelFor = (ql: ObjectQL, ...packages: string[]) => new FlowCredentialChannel(() => ql as never, heldBy(...packages));
const conflictOf = async (attempt: Promise<unknown>) => {
    const refused = await attempt.then(() => undefined, (e: unknown) => e);
    expect(refused).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    return (refused as Error).message;
};

describe('a flow credential belongs to one flow of one package', () => {
    it('two packages that each save a flow of one name keep a credential each, at the same positions', async () => {
        const ql = await boot();
        await channelFor(ql, P1).store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: HOOK, sign: SIGN }) });
        // P2's first save: only P1 holds the name while it is judged.
        await channelFor(ql, P1).store({ name: NAME, packageId: P2, state: 'active', body: inbound({ hook: OTHER, sign: NESTED }) });

        const channel = channelFor(ql, P1, P2);
        expect(await channel.resolve(NAME, 'begin', 'secret', P1)).toBe(HOOK);
        expect(await channel.resolve(NAME, 'callout', 'signingSecret', P1)).toBe(SIGN);
        expect(await channel.resolve(NAME, 'begin', 'secret', P2)).toBe(OTHER);
        expect(await channel.resolve(NAME, 'callout', 'signingSecret', P2)).toBe(NESTED);
        expect((await channelRows(ql)).map((r) => `${r.node_id}:${r.flow_package}`).sort())
            .toEqual([`begin:${P1}`, `begin:${P2}`, `callout:${P1}`, `callout:${P2}`]);

        // A rotation, a clear and a dropped position reach the saving package's rows only.
        await channel.store({ name: NAME, packageId: P2, state: 'active', body: withoutCallout(inbound({ hook: ROTATED })) });
        expect(await channel.resolve(NAME, 'begin', 'secret', P2)).toBe(ROTATED);
        expect(await channel.resolve(NAME, 'callout', 'signingSecret', P2)).toBeUndefined();
        expect(await channel.resolve(NAME, 'begin', 'secret', P1)).toBe(HOOK);
        expect(await channel.resolve(NAME, 'callout', 'signingSecret', P1)).toBe(SIGN);
        await channel.store({ name: NAME, packageId: P2, state: 'active', body: inbound({ hook: '' }) });
        expect(await channel.resolve(NAME, 'begin', 'secret', P2)).toBeUndefined();
        expect(await channel.resolve(NAME, 'begin', 'secret', P1)).toBe(HOOK);
    });

    it('a draft of one package never touches the other\'s, live or draft, and its publish promotes its own', async () => {
        const ql = await boot();
        const channel = channelFor(ql, P1, P2);
        await channel.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: HOOK }) });
        await channel.store({ name: NAME, packageId: P1, state: 'draft', body: inbound({ hook: DRAFTED }) });
        await channel.store({ name: NAME, packageId: P2, state: 'draft', body: inbound({ hook: OTHER }) });

        await channel.promote({ name: NAME, packageId: P2, body: inbound() });
        expect(await channel.resolve(NAME, 'begin', 'secret', P2)).toBe(OTHER);
        expect(await channel.resolve(NAME, 'begin', 'secret', P1)).toBe(HOOK);
        await channel.promote({ name: NAME, packageId: P1, body: inbound() });
        expect(await channel.resolve(NAME, 'begin', 'secret', P1)).toBe(DRAFTED);
        expect(await channel.resolve(NAME, 'begin', 'secret', P2)).toBe(OTHER);
    });

    it('the gate is told of the saving package\'s credential only', async () => {
        const ql = await boot();
        const channel = channelFor(ql, P1, P2);
        await channel.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: HOOK }) });
        expect(await channel.heldPaths({ name: NAME, packageId: P1, state: 'active', item: inbound() })).toEqual(['nodes.0.config.secret']);
        expect(await channel.heldPaths({ name: NAME, packageId: P2, state: 'active', item: inbound() })).toEqual([]);
        expect(await channel.heldPaths({ name: NAME, packageId: P2, state: 'draft', item: inbound() })).toEqual([]);
    });

    it('deleting one package\'s flow drops its credentials and leaves the other\'s', async () => {
        const ql = await boot();
        const both = channelFor(ql, P1, P2);
        await both.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: HOOK }) });
        await both.store({ name: NAME, packageId: P2, state: 'active', body: inbound({ hook: OTHER }) });
        // P2's flow has left the registry by the time its credentials are dropped.
        const channel = channelFor(ql, P1);
        await channel.prune({ name: NAME, packageId: P2, liveStates: new Set() });
        expect((await channelRows(ql)).map((r) => r.flow_package)).toEqual([P1]);
        expect(await channel.resolve(NAME, 'begin', 'secret')).toBe(HOOK);
    });

    it('a package\'s customization of its own flow writes the package\'s credential', async () => {
        const ql = await boot();
        const channel = channelFor(ql, P1);
        await channel.store({ name: NAME, packageId: `${P1}.custom`, state: 'active', body: inbound({ hook: HOOK }) });
        expect((await channelRows(ql)).map((r) => r.flow_package)).toEqual([P1]);
        expect(await channel.resolve(NAME, 'begin', 'secret', P1)).toBe(HOOK);
    });

    it('a save that names no package, under a name two hold, is refused when it would touch a credential, and writes nothing', async () => {
        const ql = await boot();
        const channel = channelFor(ql, P1, P2);
        await channel.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: HOOK }) });
        await channel.store({ name: NAME, packageId: P2, state: 'active', body: inbound({ sign: SIGN }) });
        const before = await channelRows(ql);
        const ciphers = await ql.find('sys_secret', { context: SYSTEM } as never);
        for (const body of [inbound({ hook: OTHER }), inbound({ sign: '' }), inbound({ nested: OTHER })]) {
            const message = await conflictOf(channel.store({ name: NAME, state: 'active', body }));
            expect(message).toContain(`package "${P1}"`);
            expect(message).toContain(`package "${P2}"`);
        }
        // One that touches no row still saves, and so does its publish.
        await channel.store({ name: NAME, state: 'active', body: inbound({ nested: '' }) });
        await channel.store({ name: NAME, state: 'active', body: withoutCallout(inbound()) });
        await channel.promote({ name: NAME, body: withoutCallout(inbound()) });
        expect(await channelRows(ql)).toEqual(before);
        expect(await ql.find('sys_secret', { context: SYSTEM } as never)).toEqual(ciphers);
    });

    it('CONTROL: under a name one package holds, a save rotates, clears and drops, whether or not it names the package', async () => {
        for (const packageId of [P1, undefined]) {
            const ql = await boot();
            const channel = channelFor(ql, P1);
            await channel.store({ name: NAME, packageId, state: 'active', body: inbound({ hook: HOOK, sign: SIGN }) });
            await channel.store({ name: NAME, packageId, state: 'active', body: withoutCallout(inbound({ hook: ROTATED })) });
            expect(await channel.resolve(NAME, 'begin', 'secret')).toBe(ROTATED);
            expect((await channelRows(ql)).map((r) => `${r.node_id}:${r.flow_package}`)).toEqual([`begin:${P1}`]);
        }
    });
});

/** A credential as an earlier release filed it: by the flow's name and the position alone. */
async function earlier(ql: ObjectQL, flowPackage: string | null, secrets: { hook?: string; sign?: string }, state: 'active' | 'draft' = 'active') {
    await new FlowCredentialChannel(() => ql as never).store({ name: NAME, state, body: inbound(secrets) });
    for (const row of await channelRows(ql)) {
        if (row.state !== state) continue;
        const position = createHash('sha256').update(JSON.stringify([row.node_id, row.credential_key]), 'utf8').digest('hex');
        await ql.update(FLOW_CREDENTIAL_OBJECT, { id: row.id, position, flow_package: flowPackage }, { context: SYSTEM } as never);
    }
}
const always = () => true;

describe('a credential stored before it belonged to one package', () => {
    /** Refile a row as the earlier release did: by position alone, naming `flowPackage` or none. */

    it('serves its flow while one package holds the name, and is refused once a second appears, until its author saves it again', async () => {
        for (const named of [null, P1]) {
            const ql = await boot();
            await earlier(ql, named, { hook: HOOK });
            const alone = channelFor(ql, P1);
            await alone.loadIndex();
            expect((await alone.settleStoredRows(always)).unplaced).toEqual([]);
            expect(alone.holds(NAME, 'begin', 'secret')).toBe(true);
            expect(await alone.resolve(NAME, 'begin', 'secret')).toBe(HOOK);
            expect(await alone.heldPaths({ name: NAME, packageId: P1, state: 'active', item: inbound() })).toEqual(['nodes.0.config.secret']);
            // A save that does not set it changes nothing about it.
            await alone.store({ name: NAME, packageId: P1, state: 'active', body: inbound() });

            await alone.store({ name: NAME, packageId: P2, state: 'active', body: inbound({ hook: OTHER }) });
            const both = channelFor(ql, P1, P2);
            await expect(both.resolve(NAME, 'begin', 'secret', P1)).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
            expect(await both.resolve(NAME, 'begin', 'secret', P2)).toBe(OTHER);
            await both.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: ROTATED }) });
            expect(await both.resolve(NAME, 'begin', 'secret', P1)).toBe(ROTATED);
            expect(await both.resolve(NAME, 'begin', 'secret', P2)).toBe(OTHER);
        }
    });

    it('saved again while its flow is the only one, stays that flow\'s when a second package appears', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: HOOK });
        await channelFor(ql, P1).store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: ROTATED }) });
        expect(await channelRows(ql)).toHaveLength(1);
        const both = channelFor(ql, P1, P2);
        expect(await both.resolve(NAME, 'begin', 'secret', P1)).toBe(ROTATED);
        expect(await both.resolve(NAME, 'begin', 'secret', P2)).toBeUndefined();
    });

    it('serves nobody where two packages hold the name: every read is refused, and the boot names the flow', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: HOOK });
        const channel = channelFor(ql, P1, P2);
        await channel.loadIndex();
        for (const placed of [false, true]) {
            if (placed) expect((await channel.settleStoredRows(always)).unplaced).toEqual([{ name: NAME, packages: [P1, P2], keys: ['secret'] }]);
            for (const pkg of [P1, P2]) {
                expect(channel.holds(NAME, 'begin', 'secret', pkg)).toBe(true);
                expect(() => channel.held(NAME, pkg)).toThrow(FlowCredentialUnresolvableError);
                const refused = await channel.resolve(NAME, 'begin', 'secret', pkg).catch((e: unknown) => e as Error);
                expect(refused).toBeInstanceOf(FlowCredentialUnresolvableError);
                expect((refused as Error).message).toContain(`Flow '${NAME}' of package "${pkg}"`);
                expect((refused as Error).message).toContain('Set it again on the flow and save');
                expect((refused as Error).message).not.toContain(HOOK);
            }
        }
        // The author who saves the flow without setting it is told the same, and nothing is written.
        const before = await channelRows(ql);
        const message = await conflictOf(channel.heldPaths({ name: NAME, packageId: P1, state: 'active', item: inbound() }));
        expect(message).toContain(`Flow '${NAME}' of package "${P1}"`);
        expect(message).toContain('Set it again on the flow and save');
        expect(await channelRows(ql)).toEqual(before);
    });

    it('that names a package is not proof of it: refused for that package, and never another\'s', async () => {
        const ql = await boot();
        await earlier(ql, P1, { hook: HOOK });
        const channel = channelFor(ql, P1, P2);
        await channel.loadIndex();
        await expect(channel.resolve(NAME, 'begin', 'secret', P1)).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
        expect(await channel.resolve(NAME, 'begin', 'secret', P2)).toBeUndefined();
        expect(channel.holds(NAME, 'begin', 'secret', P2)).toBe(false);
    });

    it('is replaced for a package by that package\'s next save of the credential', async () => {
        for (const named of [null, P1]) {
            const ql = await boot();
            await earlier(ql, named, { hook: HOOK });
            const channel = channelFor(ql, P1, P2);
            await channel.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: ROTATED }) });
            expect(await channel.resolve(NAME, 'begin', 'secret', P1)).toBe(ROTATED);
            expect(await channel.heldPaths({ name: NAME, packageId: P1, state: 'active', item: inbound() })).toEqual(['nodes.0.config.secret']);
            // P2 never saved one: still refused where the row could be its own.
            if (named === null) await expect(channel.resolve(NAME, 'begin', 'secret', P2)).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
            else expect(await channel.resolve(NAME, 'begin', 'secret', P2)).toBeUndefined();
        }
    });

    it('left with no owner, stays so after the other package has gone', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: HOOK });
        await channelFor(ql, P1, P2).settleStoredRows(always);
        const alone = channelFor(ql, P1);
        await alone.prune({ name: NAME, packageId: P2, liveStates: new Set() });
        await expect(alone.resolve(NAME, 'begin', 'secret')).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
        await alone.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: ROTATED }) });
        expect(await alone.resolve(NAME, 'begin', 'secret')).toBe(ROTATED);
        expect(await channelRows(ql)).toHaveLength(1);
    });

    it('is met by the delete that leaves one holder, not handed to that holder', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: HOOK });
        const alone = channelFor(ql, P1);
        await alone.prune({ name: NAME, packageId: P2, liveStates: new Set() });
        await expect(alone.resolve(NAME, 'begin', 'secret')).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
    });

    it('goes with the stored flow it was saved on, and the package that ships the name does not get it', async () => {
        // The stored flow names no package, or is the shipping package's own customization.
        for (const packageId of [null, P1, `${P1}.custom`]) {
            for (const named of [null, P1]) {
                const ql = await boot();
                await earlier(ql, named, { hook: HOOK, sign: SIGN });
                const shipped = channelFor(ql, P1);
                // One position saved again since: a row of each kind stands at the same flow.
                await shipped.store({ name: NAME, packageId, state: 'active', body: inbound({ hook: ROTATED }) });
                expect(await shipped.resolve(NAME, 'callout', 'signingSecret', P1)).toBe(SIGN);
                const held = await channelRows(ql);
                const at = `deleted ${packageId}, row names ${named}`;
                expect(await shipped.prune({ name: NAME, packageId, liveStates: new Set() }), at).toBe(held.length);
                expect(await channelRows(ql), at).toEqual([]);
                expect(shipped.holds(NAME, 'begin', 'secret', P1), at).toBe(false);
                expect(await shipped.resolve(NAME, 'begin', 'secret', P1), at).toBeUndefined();
                expect(await shipped.resolve(NAME, 'callout', 'signingSecret', P1), at).toBeUndefined();
            }
        }
    });

    it('of a draft goes with that draft, and the live one stays', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: HOOK });
        const live = await channelRows(ql);
        await earlier(ql, null, { hook: DRAFTED }, 'draft');
        const shipped = channelFor(ql, P1);
        expect(await shipped.prune({ name: NAME, packageId: null, deletedState: 'draft', liveStates: new Set(['active']) })).toBe(1);
        expect(await channelRows(ql)).toEqual(live);
        expect(await shipped.resolve(NAME, 'begin', 'secret', P1)).toBe(HOOK);
    });

    it('that names a package missing now is not removed with another package\'s flow', async () => {
        const ql = await boot();
        await earlier(ql, P2, { hook: HOOK });
        const alone = channelFor(ql, P1);
        expect(await alone.prune({ name: NAME, packageId: null, liveStates: new Set() })).toBe(0);
        expect(await channelRows(ql)).toHaveLength(1);
        await expect(alone.resolve(NAME, 'begin', 'secret', P1)).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
        expect(await channelFor(ql, P2).resolve(NAME, 'begin', 'secret', P2)).toBe(HOOK);
    });

    it('left with no owner, answers the package an operator binds it to', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: HOOK });
        const channel = channelFor(ql, P1, P2);
        await channel.settleStoredRows(always);
        const [row] = await channelRows(ql);
        expect(isUnplacedFlowCredentialRow(row)).toBe(true);
        await ql.update(FLOW_CREDENTIAL_OBJECT, { id: row.id, flow_package: P2 }, { context: SYSTEM } as never);
        expect(await channel.resolve(NAME, 'begin', 'secret', P2)).toBe(HOOK);
        expect(await channel.resolve(NAME, 'begin', 'secret', P1)).toBeUndefined();
    });

    it('in a draft, is not handed to a second package\'s draft', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: DRAFTED }, 'draft');
        // Neither draft is in the registry; P1's is stored.
        const channel = new FlowCredentialChannel(() => ql as never, { ...heldBy(), storedPackagesOf: async (_n, states) => (states.includes('draft') ? [P1] : []) });
        await channel.store({ name: NAME, packageId: P2, state: 'draft', body: inbound() });
        await channel.promote({ name: NAME, packageId: P2, body: inbound() });
        expect(await channelFor(ql, P1, P2).resolve(NAME, 'begin', 'secret', P2)).toBeUndefined();
        // P1's own publish, once P2 has a draft too, is told to save it again, and still is after P2 leaves.
        const both = new FlowCredentialChannel(() => ql as never, { ...heldBy(), storedPackagesOf: async () => [P1, P2] });
        const publish = { name: NAME, packageId: P1, state: 'draft', item: inbound() } as const;
        await conflictOf(both.heldPaths(publish));
        await channel.prune({ name: NAME, packageId: P2, deletedState: 'draft', liveStates: new Set() });
        await conflictOf(channel.heldPaths(publish));
        await channel.store({ name: NAME, packageId: P1, state: 'draft', body: inbound({ hook: ROTATED }) });
        expect(await both.heldPaths(publish)).toEqual(['nodes.0.config.secret']);
        await both.promote({ name: NAME, packageId: P1, body: inbound() });
        expect(await channelFor(ql, P1, P2).resolve(NAME, 'begin', 'secret', P1)).toBe(ROTATED);
    });

    it('in the only draft of its name, is published with it', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: DRAFTED }, 'draft');
        const channel = new FlowCredentialChannel(() => ql as never, { ...heldBy(), storedPackagesOf: async (_n, states) => (states.includes('draft') ? [P1] : []) });
        expect(await channel.heldPaths({ name: NAME, packageId: P1, state: 'draft', item: inbound() })).toEqual(['nodes.0.config.secret']);
        await channel.promote({ name: NAME, packageId: P1, body: inbound() });
        expect(await channelFor(ql, P1).resolve(NAME, 'begin', 'secret')).toBe(DRAFTED);
    });

    it('of a name nobody holds, is not the next package\'s to use', async () => {
        for (const named of [null, P1]) {
            const ql = await boot();
            await earlier(ql, named, { hook: HOOK });
            expect((await channelFor(ql).settleStoredRows(always)).unplaced).toEqual([]);
            const next = channelFor(ql, P2);
            await expect(next.resolve(NAME, 'begin', 'secret')).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
            await conflictOf(next.heldPaths({ name: NAME, packageId: P2, state: 'active', item: inbound() }));
            await next.store({ name: NAME, packageId: P2, state: 'active', body: inbound({ hook: OTHER }) });
            expect(await next.resolve(NAME, 'begin', 'secret')).toBe(OTHER);
        }
    });

    it('that names one package, is not another\'s to use, though it holds the name alone', async () => {
        const ql = await boot();
        await earlier(ql, P1, { hook: HOOK });
        await expect(channelFor(ql, P2).resolve(NAME, 'begin', 'secret')).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
        expect(await channelFor(ql, P1).resolve(NAME, 'begin', 'secret')).toBe(HOOK);
    });

    it('survives a boot its package is missing from: the stored flow still says who holds the name', async () => {
        for (const [stored, state] of [[P1, 'active'], [`${P1}.custom`, 'active'], [P1, 'draft']] as const) {
            const ql = await boot();
            await earlier(ql, null, { hook: HOOK });
            const missing = new FlowCredentialChannel(() => ql as never, {
                ...heldBy(), storedPackagesOf: async (_name, states) => (states.includes(state) ? [stored] : []),
            });
            expect((await missing.settleStoredRows(always)).unplaced).toEqual([]);
            const back = channelFor(ql, P1);
            expect((await back.settleStoredRows(always)).unplaced).toEqual([]);
            expect(await back.resolve(NAME, 'begin', 'secret'), `${stored} ${state}`).toBe(HOOK);
        }
    });

    it('is marked by nothing when who holds the name could not be read', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: HOOK });
        const before = await channelRows(ql);
        const failing = new FlowCredentialChannel(() => ql as never, { ...heldBy(), storedPackagesOf: async () => { throw new Error('store down'); } });
        await expect(failing.settleStoredRows(always)).rejects.toThrow('store down');
        expect(await channelRows(ql)).toEqual(before);
    });

    it('is marked by nothing before every package has arrived', async () => {
        const ql = await boot();
        await earlier(ql, null, { hook: HOOK });
        const before = await channelRows(ql);
        const early = new FlowCredentialChannel(() => ql as never, { ...heldBy(P1, P2), isComplete: () => false });
        await early.store({ name: NAME, packageId: P1, state: 'active', body: inbound() });
        await early.settleStoredRows(always);
        expect(await channelRows(ql)).toEqual(before);
        expect(await channelFor(ql, P1).resolve(NAME, 'begin', 'secret')).toBe(HOOK);
    });
});

describe('a flow registered in code, whose name no package holds', () => {
    /** The answer of both reads for the hook secret. */
    const readBy = async (channel: FlowCredentialChannel) => {
        await channel.loadIndex();
        return [channel.holds(NAME, 'begin', 'secret'), await channel.resolve(NAME, 'begin', 'secret')];
    };

    it('uses no credential that names a package; that package\'s own flow uses it', async () => {
        const saved = async (ql: ObjectQL) => {
            await channelFor(ql, P1).store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: HOOK }) });
        };
        const savedEarlier = (ql: ObjectQL) => earlier(ql, P1, { hook: HOOK });
        for (const save of [saved, savedEarlier]) {
            const ql = await boot();
            await save(ql);
            const inCode = channelFor(ql);
            expect(await readBy(inCode), save.name).toEqual([false, undefined]);
            expect(inCode.held(NAME)).toEqual([]);
            // CONTROL: the package holds the name again.
            expect(await readBy(channelFor(ql, P1)), save.name).toEqual([true, HOOK]);
        }
    });

    it('nor one that names a package and is marked as nobody\'s', async () => {
        const ql = await boot();
        await earlier(ql, P1, { hook: HOOK });
        const inCode = channelFor(ql);
        await inCode.settleStoredRows(always);
        expect((await channelRows(ql)).map((row) => isUnplacedFlowCredentialRow(row))).toEqual([true]);
        expect(await readBy(inCode)).toEqual([false, undefined]);
    });

    it('CONTROL: gets one that names no package, also beside a package\'s at the same position', async () => {
        const ql = await boot();
        await channelFor(ql, P1).store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: OTHER }) });
        const inCode = channelFor(ql);
        await inCode.store({ name: NAME, state: 'active', body: inbound({ hook: HOOK }) });
        expect(await readBy(inCode)).toEqual([true, HOOK]);
        expect(await readBy(channelFor(ql, P1))).toEqual([true, OTHER]);

        const older = await boot();
        await earlier(older, null, { hook: HOOK });
        expect(await readBy(channelFor(older))).toEqual([true, HOOK]);
    });
});

describe('a flow no package holds, beside the flows packages store', () => {
    /** Nobody holds the name in the registry; `active` stores an active flow of it. `asks` counts the store's answers. */
    const storedBy = (ql: ObjectQL, active: () => readonly string[], registered?: () => unknown) => {
        const seen = { asks: 0, warned: [] as Array<[string, unknown]> };
        const channel = new FlowCredentialChannel(
            () => ql as never,
            {
                ...heldBy(),
                storedPackagesOf: async (_name, states) => {
                    seen.asks += 1;
                    return states.includes('active') ? active() : [];
                },
            },
            { logger: { warn: (message: string, meta?: unknown) => { seen.warned.push([message, meta]); } }, registeredFlow: () => registered?.() },
        );
        return { channel, seen };
    };
    const savedBy = async (packageId: string, secrets: { hook?: string; sign?: string }) => {
        const ql = await boot();
        await channelFor(ql, packageId).store({ name: NAME, packageId, state: 'active', body: inbound(secrets) });
        return ql;
    };
    const down = () => { throw new Error('store down'); };

    it('a package\'s credential answers while that package stores an active flow of the name', async () => {
        const ql = await savedBy(P1, { hook: HOOK });
        for (const [active, expected] of [[[P1], HOOK], [[P2, P1], HOOK], [[P2], undefined], [[`${P1}.custom`], undefined], [[], undefined]] as const) {
            const { channel } = storedBy(ql, () => active);
            await channel.loadIndex();
            expect(channel.holds(NAME, 'begin', 'secret'), String(active)).toBe(expected !== undefined);
            expect(await channel.resolve(NAME, 'begin', 'secret'), String(active)).toBe(expected);
        }
    });

    it('is refused while the stored flows cannot be read, and answers once they can', async () => {
        const ql = await savedBy(P1, { hook: HOOK });
        let active: () => readonly string[] = down;
        const { channel, seen } = storedBy(ql, () => active(), () => inbound());
        await channel.loadIndex();
        // Held, never "no credential": an `http` step is refused rather than sent unsigned.
        expect(channel.holds(NAME, 'begin', 'secret')).toBe(true);
        expect(() => channel.held(NAME)).toThrow(FlowCredentialUnresolvableError);
        await expect(channel.resolve(NAME, 'begin', 'secret')).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        const refused = await channel.resolve(NAME, 'begin', 'secret').catch((e: unknown) => e) as Error;
        for (const kept of [P1, HOOK]) expect(refused.message).not.toContain(kept);
        expect(seen.warned).toEqual([]);

        active = () => [P1];
        expect(await channel.resolve(NAME, 'begin', 'secret')).toBe(HOOK);
        expect(channel.held(NAME)).toEqual([{ nodeId: 'begin', key: 'secret' }]);

        // A later read that fails drops what was known.
        active = down;
        await channel.loadIndex();
        await expect(channel.resolve(NAME, 'begin', 'secret')).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    });

    it('CONTROL: a credential that names no package answers without the stored flows', async () => {
        const ql = await boot();
        await channelFor(ql).store({ name: NAME, state: 'active', body: inbound({ hook: HOOK }) });
        const { channel, seen } = storedBy(ql, down);
        await channel.loadIndex();
        expect(await channel.resolve(NAME, 'begin', 'secret')).toBe(HOOK);
        expect(seen.asks).toBe(0);
    });

    it('asks the store once for each load of the index, not for each read', async () => {
        const ql = await savedBy(P1, { hook: HOOK, sign: SIGN });
        const { channel, seen } = storedBy(ql, () => [P1]);
        await channel.loadIndex();
        for (let i = 0; i < 3; i += 1) expect(await channel.resolve(NAME, 'begin', 'secret')).toBe(HOOK);
        expect(seen.asks).toBe(1);
        // Nor for a name a package holds.
        const held = new FlowCredentialChannel(() => ql as never, { ...heldBy(P1), storedPackagesOf: async () => { seen.asks += 1; return []; } });
        await held.loadIndex();
        expect(await held.resolve(NAME, 'begin', 'secret')).toBe(HOOK);
        expect(seen.asks).toBe(1);
    });

    it('a flow stored after the index was loaded answers at once, and one deleted since no longer does', async () => {
        const ql = await boot();
        let active: readonly string[] = [];
        const { channel } = storedBy(ql, () => active);
        await channel.loadIndex();
        // The save door writes the credential first, and the flow's row after it.
        await channel.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: HOOK }) });
        expect(channel.holds(NAME, 'begin', 'secret')).toBe(true);
        active = [P1];
        expect(await channel.resolve(NAME, 'begin', 'secret')).toBe(HOOK);

        active = [];
        await channel.loadIndex();
        expect(channel.holds(NAME, 'begin', 'secret')).toBe(false);
        expect(await channel.resolve(NAME, 'begin', 'secret')).toBeUndefined();
    });

    it('a credential that is not used is said once for each step of the flow, by flow and step only', async () => {
        const ql = await savedBy(P1, { hook: HOOK, sign: SIGN });
        const { channel, seen } = storedBy(ql, () => [], () => inbound());
        await channel.loadIndex();
        // Said by the load itself: an `http` step says it before it first sends.
        expect(seen.warned.map(([, meta]) => meta)).toEqual([{ flow: NAME, step: 'begin' }, { flow: NAME, step: 'callout' }]);
        for (const [message] of seen.warned) {
            expect(message).toContain(NAME);
            for (const kept of [P1, HOOK, SIGN]) expect(message).not.toContain(kept);
        }
        await channel.loadIndex();
        channel.holds(NAME, 'callout', 'signingSecret');
        await channel.resolve(NAME, 'callout', 'signingSecret');
        expect(seen.warned).toHaveLength(2);
    });

    it('nothing is said for a flow whose credential answers, one that carries its own, or one nobody registered', async () => {
        const ql = await savedBy(P1, { hook: HOOK, sign: SIGN });
        for (const [active, registered] of [
            [[P1], inbound()],
            [[], inbound({ hook: OTHER, sign: OTHER })],
            [[], undefined],
        ] as const) {
            const { channel, seen } = storedBy(ql, () => active, () => registered);
            await channel.loadIndex();
            await channel.settleStoredRows(always);
            if (registered) channel.holds(NAME, 'begin', 'secret');
            expect(seen.warned).toEqual([]);
        }
    });

    it('a flow being registered is said for the step it asks about', async () => {
        const ql = await savedBy(P1, { hook: HOOK, sign: SIGN });
        const { channel, seen } = storedBy(ql, () => []);
        await channel.loadIndex();
        expect(channel.holds(NAME, 'begin', 'secret')).toBe(false);
        expect(seen.warned.map(([, meta]) => meta)).toEqual([{ flow: NAME, step: 'begin' }]);
    });
});

describe('the first boot settles whose each credential saved by an earlier release is', () => {
    const ledgerBoot = () => boot(true, [SysMigration]);
    const read = (channel: FlowCredentialChannel, flowPackage?: string) => channel.resolve(NAME, 'begin', 'secret', flowPackage);
    const refusedRead = async (channel: FlowCredentialChannel, flowPackage?: string) => {
        await expect(read(channel, flowPackage)).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
    };
    const receipts = async (ql: ObjectQL) => (await ql.find('sys_migration', { where: { id: FLOW_CREDENTIAL_OWNERS_MIGRATION_ID }, context: SYSTEM } as never)) as unknown[];
    const nothing = { unplaced: [], unheld: [], undecided: [] };

    it('one package holds the name: the credential is its for good, whoever takes the name later', async () => {
        for (const [named, state] of [[null, 'active'], [P1, 'active'], [null, 'draft']] as const) {
            const ql = await ledgerBoot();
            await earlier(ql, named, { hook: HOOK }, state);
            expect(await channelFor(ql, P1).settleStoredRows(always)).toEqual(nothing);
            expect((await channelRows(ql)).map((row) => row.flow_package)).toEqual([P1]);
            const both = channelFor(ql, P1, P2);
            if (state === 'draft') await both.promote({ name: NAME, packageId: P1, body: inbound() });
            await both.store({ name: NAME, packageId: P2, state: 'active', body: inbound({ hook: OTHER }) });
            expect([await read(both, P1), await read(both, P2)]).toEqual([HOOK, OTHER]);
            // The next boot, with both, changes nothing.
            const next = channelFor(ql, P1, P2);
            expect(await next.settleStoredRows(always)).toEqual(nothing);
            expect([await read(next, P1), await read(next, P2)]).toEqual([HOOK, OTHER]);
            await next.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: ROTATED }) });
            expect([await read(next, P1), await read(next, P2)]).toEqual([ROTATED, OTHER]);
            expect(await channelRows(ql)).toHaveLength(2);
        }
    });

    it('two packages hold it at that boot: it is given to neither, also after one of them has gone', async () => {
        const ql = await ledgerBoot();
        await earlier(ql, P1, { hook: HOOK });
        const both = channelFor(ql, P1, P2);
        expect(await both.settleStoredRows(always)).toEqual({ ...nothing, unplaced: [{ name: NAME, packages: [P1], keys: ['secret'] }] });
        expect(await receipts(ql)).toHaveLength(1);
        await refusedRead(both, P1);
        expect(await read(both, P2)).toBeUndefined();
        const alone = channelFor(ql, P1);
        expect((await alone.settleStoredRows(always)).unplaced).toEqual([{ name: NAME, packages: [P1], keys: ['secret'] }]);
        await refusedRead(alone);
        await alone.store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: ROTATED }) });
        expect(await read(alone)).toBe(ROTATED);
    });

    it('nobody holds it: it is named once and given to no later holder', async () => {
        const ql = await ledgerBoot();
        await earlier(ql, null, { hook: HOOK });
        expect(await channelFor(ql).settleStoredRows(always)).toEqual({ ...nothing, unheld: [NAME] });
        expect(await channelFor(ql).settleStoredRows(always)).toEqual(nothing);
        await refusedRead(channelFor(ql, P2));
    });

    it('its package is missing from that boot: the credential is left as it was, and works when the package is back', async () => {
        const ql = await ledgerBoot();
        await earlier(ql, null, { hook: HOOK });
        const missing = new FlowCredentialChannel(() => ql as never, {
            ...heldBy(), storedPackagesOf: async (_name, states) => (states.includes('active') ? [`${P1}.custom`] : []),
        });
        const before = await channelRows(ql);
        expect(await missing.settleStoredRows(always)).toEqual({ ...nothing, undecided: [NAME] });
        expect(await channelRows(ql)).toEqual(before);
        expect(await read(channelFor(ql, P1))).toBe(HOOK);
        await refusedRead(channelFor(ql, P1, P2), P1);
    });

    it('a second package has only a draft of it: the credential is given to nobody, and works until that draft is live', async () => {
        const ql = await ledgerBoot();
        await earlier(ql, null, { hook: HOOK });
        const alone = new FlowCredentialChannel(() => ql as never, {
            ...heldBy(P1), storedPackagesOf: async (_name, states) => (states.includes('draft') ? [P1, P2] : [P1]),
        });
        expect(await alone.settleStoredRows(always)).toEqual({ ...nothing, undecided: [NAME] });
        expect(await read(alone)).toBe(HOOK);
        // Not given later either, when the draft is gone.
        expect(await channelFor(ql, P1).settleStoredRows(always)).toEqual(nothing);
        await refusedRead(channelFor(ql, P1, P2), P1);
    });

    it('only a stored flow that names no package holds it: the credential is left as it was, and follows the flow to the package that ships it', async () => {
        const ql = await ledgerBoot();
        await earlier(ql, null, { hook: HOOK });
        const before = await channelRows(ql);
        const alone = channelFor(ql, '');
        expect(await alone.settleStoredRows(always)).toEqual(nothing);
        expect(await channelRows(ql)).toEqual(before);
        expect(await read(alone)).toBe(HOOK);
        expect(await receipts(ql)).toHaveLength(1);
        // The shipping package is back: the stored flow is its customization.
        const shipped = channelFor(ql, P1);
        expect(await shipped.settleStoredRows(always)).toEqual(nothing);
        expect(await read(shipped, P1)).toBe(HOOK);
    });

    it('a second package has only a draft of it: no read, judgement or draft delete changes the live credential', async () => {
        for (const named of [null, P1]) {
            const ql = await ledgerBoot();
            await earlier(ql, named, { hook: HOOK });
            // P1 is live and has a draft too; P2 has a draft.
            const channel = new FlowCredentialChannel(() => ql as never, {
                ...heldBy(P1), storedPackagesOf: async (_name, states) => (states.includes('draft') ? [P1, P2] : [P1]),
            });
            await channel.settleStoredRows(always);
            const before = await channelRows(ql);
            const unchanged = async (after: string) => {
                expect(await channelRows(ql), after).toEqual(before);
                expect(await read(channel), after).toBe(HOOK);
            };
            // P2's draft, read or judged, has no credential of its own to keep.
            const judged = channel.heldPaths({ name: NAME, packageId: P2, state: 'draft', item: inbound() });
            if (named === null) await conflictOf(judged);
            else expect(await judged).toEqual([]);
            await unchanged('the judgement of the other draft');
            // P1's own draft in the served form keeps the live credential, and publishes with it.
            expect(await channel.heldPaths({ name: NAME, packageId: P1, state: 'draft', item: inbound() })).toEqual(['nodes.0.config.secret']);
            await channel.promote({ name: NAME, packageId: P1, body: inbound() });
            await unchanged('the publish of its own draft');
            const alone = channelFor(ql, P1);
            await alone.prune({ name: NAME, packageId: P2, deletedState: 'draft', liveStates: new Set() });
            await unchanged('the delete of the other draft');
            // CONTROL: a package whose live flow went did hold the name.
            await alone.prune({ name: NAME, packageId: P2, liveStates: new Set() });
            await refusedRead(alone);
        }
    });

    it('a save refused for want of a crypto provider leaves every stored credential as it was', async () => {
        const ql = await ledgerBoot();
        await earlier(ql, null, { hook: HOOK });
        const before = await channelRows(ql);
        (ql as unknown as { setCryptoProvider(provider: unknown): void }).setCryptoProvider(undefined);
        await expect(channelFor(ql, P1, P2).store({ name: NAME, packageId: P1, state: 'active', body: inbound({ hook: ROTATED }) })).rejects.toMatchObject({ status: 503 });
        expect(await channelRows(ql)).toEqual(before);
    });

    it('who holds a name cannot be read, or a package has yet to arrive: nothing is marked, and the next boot is the first', async () => {
        const ql = await ledgerBoot();
        await earlier(ql, null, { hook: HOOK });
        const before = await channelRows(ql);
        const failing = new FlowCredentialChannel(() => ql as never, { ...heldBy(P1), storedPackagesOf: async () => { throw new Error('store down'); } });
        await expect(failing.settleStoredRows(always)).rejects.toThrow('store down');
        const early = new FlowCredentialChannel(() => ql as never, { ...heldBy(P1), isComplete: () => false });
        expect(await early.settleStoredRows(always)).toEqual(nothing);
        expect([await channelRows(ql), await receipts(ql)]).toEqual([before, []]);
        await channelFor(ql, P1).settleStoredRows(always);
        expect(await read(channelFor(ql, P1, P2), P1)).toBe(HOOK);
    });

    it('runs once: a credential an older release writes afterwards is given to nobody', async () => {
        const ql = await ledgerBoot();
        await channelFor(ql, P1).settleStoredRows(always);
        await earlier(ql, null, { hook: HOOK });
        const alone = channelFor(ql, P1);
        expect(await alone.settleStoredRows(always)).toEqual(nothing);
        expect(await read(alone)).toBe(HOOK);
        await refusedRead(channelFor(ql, P1, P2), P1);
    });

    it('two processes boot at once: they record it once, and the one that sees two holders is right', async () => {
        for (const order of [[[P1], [P1, P2]], [[P1, P2], [P1]]]) {
            const ql = await ledgerBoot();
            await earlier(ql, null, { hook: HOOK });
            await Promise.all(order.map((packages) => channelFor(ql, ...packages).settleStoredRows(always)));
            expect(await receipts(ql)).toHaveLength(1);
            // Both saw an open ledger: the first one's mark is judged again by the second.
            await ql.delete('sys_migration', { where: { id: FLOW_CREDENTIAL_OWNERS_MIGRATION_ID }, context: SYSTEM } as never);
            await channelFor(ql, P1, P2).settleStoredRows(always);
            await refusedRead(channelFor(ql, P1, P2), P1);
        }
    });
});

describe('[#20790] a restore strips and writes nothing (R2)', () => {
    it('the body a rollback stores carries no credential, and the channel keeps its current one', async () => {
        const ql = await boot();
        const channel = new FlowCredentialChannel(() => ql as never);
        await channel.store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: ROTATED }) });
        const before = await channelRows(ql);

        // A version written before the move still holds the old literal.
        const restored = channel.strip(inbound({ hook: HOOK, sign: SIGN }));
        for (const s of [HOOK, SIGN]) expect(JSON.stringify(restored)).not.toContain(s);
        expect(await channelRows(ql)).toEqual(before);
        expect(await channel.resolve('pin_inbound', 'begin', 'secret')).toBe(ROTATED);
    });
});

describe('[#20790] no crypto provider ⇒ the save is refused before anything is written', () => {
    it('refuses with the ADR-0112 pair, names the credential by class, writes no row and no ciphertext', async () => {
        const ql = await boot(false);
        const channel = new FlowCredentialChannel(() => ql as never);

        const refusal = await channel
            .store({ name: 'pin_inbound', state: 'active', body: inbound({ hook: HOOK, sign: SIGN }) })
            .then(() => undefined, (e: unknown) => e);
        expect(refusal).toBeInstanceOf(FlowCredentialChannelRefusal);
        expect((refusal as FlowCredentialChannelRefusal).code).toBe(FLOW_CREDENTIAL_UNAVAILABLE_CODE);
        expect((refusal as FlowCredentialChannelRefusal).status).toBe(FLOW_CREDENTIAL_UNAVAILABLE_STATUS);
        expect((refusal as Error).message).toContain('the inbound hook secret');
        for (const s of ALL) expect((refusal as Error).message).not.toContain(s);

        expect(await channelRows(ql)).toEqual([]);
        expect((await ql.find('sys_secret', { context: SYSTEM } as never)) as any[]).toEqual([]);
        expect(channel.holds('pin_inbound', 'begin', 'secret')).toBe(false);

        // A body that carries no credential still saves: nothing needs the provider.
        await expect(channel.store({ name: 'pin_inbound', state: 'active', body: inbound() })).resolves.toBeTruthy();
    });
});

describe('[#20790] Q3 A at the inbound door: a packaged literal asks the channel only for a held position', () => {
    /** An engine whose `api` trigger records the binding it is handed, with `channel` as its credential source. */
    function engineOn(channel: FlowCredentialChannel): { engine: AutomationEngine; started: FlowTriggerBinding[] } {
        const engine = new AutomationEngine({ debug() {}, info() {}, warn() {}, error() {} } as never);
        const started: FlowTriggerBinding[] = [];
        engine.registerTrigger({ type: 'api', start: (b) => { started.push(b); }, stop: () => {} });
        engine.setFlowCredentialSource(channel);
        return { engine, started };
    }
    const packaged = (secret: string) => ({
        name: 'pin_packaged',
        label: 'Pin packaged',
        type: 'api',
        status: 'active',
        nodes: [
            { id: 'begin', type: 'start', label: 'Start', config: { hookId: 'h1', secret } },
            { id: 'finish', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'begin', target: 'finish' }],
    });

    it('with no reachable store, the literal verifies and the channel is never asked', async () => {
        const channel = new FlowCredentialChannel(() => undefined);
        const { engine, started } = engineOn(channel);
        engine.registerFlow('pin_packaged', packaged(PACKAGED));
        expect(started).toHaveLength(1);
        expect(await started[0]!.resolveSecret!()).toBe(PACKAGED);
    });

    it('the control: a HELD position whose store becomes unreachable rejects, never answers the literal', async () => {
        const ql = await boot();
        let reachable: ObjectQL | undefined = ql;
        const channel = new FlowCredentialChannel(() => reachable as never);
        await channel.store({ name: 'pin_packaged', state: 'active', body: packaged(HOOK) });
        expect(channel.holds('pin_packaged', 'begin', 'secret')).toBe(true);
        const { engine, started } = engineOn(channel);
        engine.registerFlow('pin_packaged', packaged(PACKAGED));
        // Held and readable: the channel row wins over the literal.
        expect(await started[0]!.resolveSecret!()).toBe(HOOK);

        reachable = undefined;
        await expect(started[0]!.resolveSecret!()).rejects.toBeInstanceOf(FlowCredentialUnresolvableError);
    });
});

describe('a load of the index, beside many flows packages store', () => {
    it('has a bounded number of stored-package reads in flight, and answers every flow as before', async () => {
        const ql = await boot();
        const names = Array.from({ length: 12 }, (_, i) => `pin_many_${i}`);
        for (const name of names) {
            await channelFor(ql, P1).store({ name, packageId: P1, state: 'active', body: { ...inbound({ hook: HOOK }), name } });
        }
        const seen = { asks: 0, inFlight: 0, most: 0 };
        const channel = new FlowCredentialChannel(() => ql as never, {
            ...heldBy(),
            storedPackagesOf: async (_name, states) => {
                seen.asks += 1;
                seen.inFlight += 1;
                seen.most = Math.max(seen.most, seen.inFlight);
                await new Promise((settle) => setTimeout(settle, 5));
                seen.inFlight -= 1;
                return states.includes('active') ? [P1] : [];
            },
        });
        expect(await channel.loadIndex()).toBe(true);
        expect(seen.asks).toBe(names.length);
        expect(seen.most).toBeGreaterThan(1);
        expect(seen.most).toBeLessThanOrEqual(4);
        for (const name of names) expect(await channel.resolve(name, 'begin', 'secret'), name).toBe(HOOK);
        expect(seen.asks).toBe(names.length);
    });

    it('still refuses, never passes over, a flow whose read fails among many', async () => {
        const ql = await boot();
        const names = Array.from({ length: 9 }, (_, i) => `pin_many_${i}`);
        for (const name of names) {
            await channelFor(ql, P1).store({ name, packageId: P1, state: 'active', body: { ...inbound({ hook: HOOK }), name } });
        }
        const channel = new FlowCredentialChannel(() => ql as never, {
            ...heldBy(),
            storedPackagesOf: async (name) => {
                if (name === 'pin_many_4') throw new Error('store down');
                return [P1];
            },
        });
        await channel.loadIndex();
        expect(channel.holds('pin_many_4', 'begin', 'secret')).toBe(true);
        expect(() => channel.held('pin_many_4')).toThrow(FlowCredentialUnresolvableError);
        for (const name of names.filter((n) => n !== 'pin_many_4')) expect(channel.held(name), name).toEqual([{ nodeId: 'begin', key: 'secret' }]);
    });
});
