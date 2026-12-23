// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
/**
 * A PROBE, not a pin, and not for merging: it records what the action switch
 * answers in each shape of the measured table on PR #43517. It asserts nothing.
 *
 *   PROBE_LABEL=head PROBE_OUT=/tmp/head.jsonl pnpm exec vitest run src/zz-43414-measure.integration.test.ts
 *   git restore --source=origin/main -- src/domains/actions.ts   # then again with PROBE_LABEL=base
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendFileSync } from 'node:fs';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { resolveThrownHttpError } from '@objectstack/types';
import { AppPlugin } from './app-plugin.js';
import { bindAppArtifactHandlers } from './app-artifact-handlers.js';
import { createStandaloneStack } from './standalone-stack.js';
import { Runtime } from './runtime.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { loadArtifactBundle } from './load-artifact-bundle.js';

const ADMIN = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const LEDGER = 'sys_metadata_activation';
const SYS = { isSystem: true, positions: [], permissions: [] };

const HOST = 'com.qa.host';
const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';
const ACTION = 'shared_ping';
const ALPHA_OBJECT = 'alpha_order';
const ALPHA_OTHER = 'alpha_note';
const BETA_OBJECT = 'beta_invoice';

const action = (name: string, objectName: string | null, ran: string) => ({
    name, label: `${name} on ${objectName}`, type: 'script', ...(objectName ? { objectName } : {}),
    body: { language: 'js', source: `return { ran: '${ran}' };`, capabilities: [] },
});
const objectOf = (name: string) => ({ name, label: name, fields: { name: { name: 'name', type: 'text', label: 'Name' } } });
const HOST_MANIFEST = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };

/** A module of the booted app: the one kind of read-only package the disable door admits (#28117). */
const alpha = () => ({
    manifest: {
        id: ALPHA, name: 'alpha', namespace: 'alpha', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
        objects: [objectOf(ALPHA_OBJECT), objectOf(ALPHA_OTHER)],
        actions: [action(ACTION, ALPHA_OBJECT, ALPHA)],
    },
});
const beta = (target: string | null = BETA_OBJECT) => ({
    manifest: {
        id: BETA, name: 'beta', namespace: 'beta', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
        objects: [objectOf(BETA_OBJECT)],
        actions: [action(ACTION, target, BETA)],
    },
});

/** The `manifest` slot as this file calls it: the package body, and where it came from. */
type ManifestService = { register(manifest: unknown, options?: { source?: 'code' | 'marketplace' }): void | Promise<void> };

interface Rig { kernel: ObjectKernel; engine: ObjectQL; dispatcher: HttpDispatcher; ctx: PluginContext; root: string }

async function boot(packages: readonly unknown[], environmentId?: string, atBoot: readonly any[] = []): Promise<Rig> {
    const root = mkdtempSync(join(tmpdir(), 'os-43414-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: HOST_MANIFEST, objects: [], views: [], apps: [], flows: [], requires: [],
        packages: [{ manifest: HOST_MANIFEST }, ...packages],
    }));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root, ...(environmentId ? { environmentId } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true, bridgeLateManifests: true } : {}) } as any));
    let ctx: PluginContext | undefined;
    const lateHandlers: any[] = [];
    await kernel.use(createIdentityObjectsPlugin() as any);
    await kernel.use({
        name: 'qa.ledger-host',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (pluginCtx: PluginContext) => {
            ctx = pluginCtx;
            pluginCtx.getService<ManifestService>('manifest').register({ id: 'com.qa.ledger', name: 'ledger', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysMetadataActivation] });
            for (const p of atBoot) { await pluginCtx.getService<ManifestService>('manifest').register(p.manifest); lateHandlers.push(p); }
        },
    } as Plugin);
    await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#43414 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    await ctx!.trigger('metadata:reloaded', { changed: [] });
    for (const p of lateHandlers) bindAppArtifactHandlers(engine, p.manifest, { appId: p.manifest.id, logger: ctx!.logger, source: 'MarketplaceInstallLocal', withholdHooksWithoutBody: true, getService: (n) => ctx!.getService<unknown>(n) } as any);
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...ADMIN });
    return { kernel, engine, dispatcher, ctx: ctx!, root };
}

/** The steps install-local takes on a running server: register through `manifest`, bind the handlers, announce. */
async function install(rig: Rig, body: any) {
    const { manifest: { objects, actions, ...manifest } } = body;
    await rig.ctx.getService<ManifestService>('manifest').register({ ...manifest, objects, actions }, { source: 'marketplace' });
    bindAppArtifactHandlers(rig.engine, { ...manifest, objects, actions }, { appId: manifest.id, logger: rig.ctx.logger, source: 'MarketplaceInstallLocal', withholdHooksWithoutBody: true, getService: (n) => rig.ctx.getService<unknown>(n) });
    await rig.engine.syncSchemas();
    await rig.ctx.trigger('metadata:reloaded', { changed: [`app/${manifest.id}`] });
}

/** One request through the dispatcher's routes, answered as the wire answers it. */
async function http(rig: Rig, method: string, path: string, body?: unknown) {
    try {
        const request = new Request(`http://localhost/api/v1${path}`, { method });
        const out: any = await rig.dispatcher.dispatch(method, path, body, {}, { request } as any, '/api/v1');
        const answer = out.response?.body;
        return { status: out.response?.status as number, code: answer?.error?.code as string | undefined, message: answer?.error?.message as string | undefined, data: answer?.data };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, code: thrown.code, message: String((e as Error).message), data: undefined };
    }
}
/** The ledger, as `[type, name, package, active]`. */
const rows = async (rig: Rig) => (await rig.engine.find(LEDGER, { where: {}, context: SYS })).map((r) => [r.metadata_type, r.name, r.package_id, !!r.active]);

const RAN = { status: 200, code: undefined };
const OFF = { status: 409, code: 'ACTION_DISABLED' };
const CONFLICT = { status: 409, code: 'RESOURCE_CONFLICT' };
const seen = ({ status, code }: { status: number; code?: string }) => ({ status, code });
const run = async (rig: Rig, object: string | null) => seen(await http(rig, 'POST', `/actions/${object ?? 'global'}/${ACTION}`, {}));
const flip = (rig: Rig, object: string | null, enabled: boolean) => http(rig, 'POST', `/actions/_activation/${object ?? 'global'}/${ACTION}`, { enabled });
async function setPackage(rig: Rig, verb: 'enable' | 'disable') {
    const answer = await http(rig, 'PATCH', `/packages/${BETA}/${verb}`);
    expect(answer.status, `${verb}: ${answer.message}`).toBe(200);
}
const SHAPES3 = [ { shape: 'its own object', target: BETA_OBJECT }, { shape: 'another package\'s object', target: ALPHA_OTHER }, { shape: 'no object', target: null } ] as const;

const LABEL = process.env.PROBE_LABEL ?? '?';
const OUT = process.env.PROBE_OUT!;
const own = (id: string, ns: string, objs: string[], actions: any[], extra: any[] = []) => ({ manifest: { id, name: ns, namespace: ns, version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' }, objects: objs.map(objectOf).map((o, i) => extra[i] ? { ...o, actions: extra[i] } : o), actions } });
const short = (a: any) => a.status + (a.code ? ' ' + a.code : '');
const sw = (rig: Rig, o: string, a: string, enabled: boolean) => http(rig, 'POST', `/actions/_activation/${o}/${a}`, { enabled });
const go = async (rig: Rig, o: string, a: string) => short(await http(rig, 'POST', `/actions/${o}/${a}`, {}));
const record = (shape: string, c: string, v: Record<string, unknown>) => appendFileSync(OUT, JSON.stringify({ label: LABEL, shape, case: c, ...v }) + '\n');
const led = async (rig: Rig) => (await rows(rig)).map((r) => `${r[1]}|${r[2]}|${r[3] ? 'on' : 'off'}`).join(',') || 'none';
/** off then on through `o`, the ledger after each, and what each of `others` answers after the off. */
async function offOn(rig: Rig, shape: string, c: string, o: string, a: string, runs: string[]) {
    const off = await sw(rig, o, a, false); const l1 = await led(rig);
    const ran = []; for (const r of runs) ran.push(`${r}: ${await go(rig, r, a)}`);
    const on = await sw(rig, o, a, true); const l2 = await led(rig);
    record(shape, c, { via: o, off: short(off), offMsg: off.message ?? JSON.stringify(off.data), ledgerAfterOff: l1, runs: ran, on: short(on), onMsg: on.message ?? JSON.stringify(on.data), ledgerAfterOn: l2 });
}
const author = async (rig: Rig, name: string, objectName: string | null) => {
    const body = { ...action(name, objectName, 'env') };
    await rig.engine.insert('sys_metadata', { type: 'action', name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1, metadata: JSON.stringify(body) } as any, { context: SYS } as any);
    const p = rig.kernel.getService<any>('protocol');
    return p.saveMetaItem({ type: 'action', name, item: body });
};

describe('probe 43414', () => {
    const prior = process.env.OS_HOME; let base: string; const live: Rig[] = [];
    const rigOf = async (...args: Parameters<typeof boot>) => { const r = await boot(...args); live.push(r); return r; };
    beforeAll(() => { base = mkdtempSync(join(tmpdir(), 'os-43414-home-')); });
    beforeEach(() => { process.env.OS_HOME = mkdtempSync(join(base, 'case-')); });
    afterEach(async () => { for (const r of live.splice(0)) { await r.kernel.shutdown(); rmSync(r.root, { recursive: true, force: true }); } });
    afterAll(() => { if (prior === undefined) delete process.env.OS_HOME; else process.env.OS_HOME = prior; });
    const T = 60_000;
    for (const env of [undefined, 'env_local']) {
        const S = env ?? 'no environmentId';
        describe(S, () => {
            for (const [o, a, all] of [
                ['sys_user', 'invite_user', ['sys_user', 'sys_member', 'sys_invitation', 'sys_organization']],
                ['sys_organization', 'invite_user', ['sys_user', 'sys_member', 'sys_invitation', 'sys_organization']],
                ['sys_team', 'add_team_member', ['sys_team', 'sys_team_member']],
                ['sys_team_member', 'add_team_member', ['sys_team', 'sys_team_member']],
            ] as const) it(`P1 ${a} via ${o}`, async () => {
                const rig = await rigOf([], env);
                const meta = rig.kernel.getService<any>('metadata');
                const copy = (await meta.listObjects()).filter((x: any) => (x.actions ?? []).some((y: any) => y.name === a)).map((x: any) => x.name);
                record(S, `P1x copies of ${a} in the metadata service`, { copy });
                await offOn(rig, S, `P1 platform ${a}`, o, a, [...all]);
            }, T);

            const TWO = ['two_a', 'two_b'];
            const embedded = () => own('com.qa.two', 'two', TWO, [], TWO.map((o) => [action(ACTION, o, o)]));
            const standalone = () => own('com.qa.two', 'two', TWO, TWO.map((o) => action(ACTION, o, o)));
            for (const [form, mk] of [['embedded', embedded], ['standalone', standalone]] as const) {
                it(`P2 one package ${form} booted artifact`, async () => { await offOn(await rigOf([mk()], env), S, `P2 one package, two own objects, ${form}, in the booted app`, 'two_a', ACTION, TWO); }, T);
                it(`P2 one package ${form} plugin at boot`, async () => { await offOn(await rigOf([], env, [mk()]), S, `P2 one package, two own objects, ${form}, registered by a plugin during the boot`, 'two_a', ACTION, TWO); }, T);
                it(`P2 one package ${form} installed`, async () => { const r = await rigOf([], env); await install(r, mk()); await offOn(r, S, `P2 one package, two own objects, ${form}, installed on the running server`, 'two_a', ACTION, TWO); }, T);
            }

            for (const { shape, target } of SHAPES3) {
                it(`P3 two packages booted ${shape}`, async () => { await offOn(await rigOf([alpha(), beta(target)], env), S, `P3 two packages, both in the booted app, the second bound to ${shape}`, ALPHA_OBJECT, ACTION, [ALPHA_OBJECT, target ?? 'global']); }, T);
                it(`P3 two packages plugin ${shape}`, async () => { await offOn(await rigOf([alpha()], env, [beta(target)]), S, `P3 two packages, the second registered by a plugin during the boot, bound to ${shape}`, ALPHA_OBJECT, ACTION, [ALPHA_OBJECT, target ?? 'global']); }, T);
                it(`P3 two packages installed ${shape}`, async () => { const r = await rigOf([alpha()], env); await install(r, beta(target)); await offOn(r, S, `P3 two packages, the second installed, bound to ${shape}`, ALPHA_OBJECT, ACTION, [ALPHA_OBJECT, target ?? 'global']); }, T);

                it(`P5 off row then second arrives ${shape}`, async () => {
                    const r = await rigOf([alpha()], env); const first = await sw(r, ALPHA_OBJECT, ACTION, false); await install(r, beta(target));
                    const ran = [await go(r, ALPHA_OBJECT, ACTION), await go(r, target ?? 'global', ACTION)];
                    const off = await sw(r, ALPHA_OBJECT, ACTION, false); const on2 = await sw(r, target ?? 'global', ACTION, true); const mid = await led(r); const on = await sw(r, ALPHA_OBJECT, ACTION, true);
                    record(S, `P5 row off, then a second package bound to ${shape} is installed`, { first: short(first), runs: ran, off: short(off), onViaSecond: short(on2), mid, on: short(on), ledgerAfterOn: await led(r), after: [await go(r, ALPHA_OBJECT, ACTION), await go(r, target ?? 'global', ACTION)] });
                }, T);

                for (const how of ['installed', 'booted', 'plugin'] as const) it(`P6 disabled ${how} ${shape}`, async () => {
                    const r = await rigOf(how === 'booted' ? [alpha(), beta(target)] : [alpha()], env, how === 'plugin' ? [beta(target)] : []);
                    if (how === 'installed') await install(r, beta(target));
                    const dis = await http(r, 'PATCH', `/packages/${BETA}/disable`);
                    const off = await sw(r, ALPHA_OBJECT, ACTION, false); const l = await led(r);
                    const en = await http(r, 'PATCH', `/packages/${BETA}/enable`);
                    const ran = [await go(r, ALPHA_OBJECT, ACTION), await go(r, target ?? 'global', ACTION)];
                    const on = await sw(r, ALPHA_OBJECT, ACTION, true);
                    record(S, `P6 second package (${how}, bound to ${shape}) disabled: off; enabled again: on`, { disable: short(dis), off: short(off), ledgerAfterOff: l, enable: short(en), runs: ran, on: short(on), ledgerAfterOn: await led(r) });
                }, T);
            }

            for (const [w, target] of [['the package\'s other object', ALPHA_OTHER], ['no object', null], ['the SAME object', ALPHA_OBJECT]] as const) it(`P4 env beside package ${w}`, async () => {
                const r = await rigOf([alpha()], env);
                let saved = 'ok'; try { await author(r, ACTION, target); } catch (e) { saved = String((e as any)?.code ?? '') + ' ' + String((e as Error).message).slice(0, 300); }
                const listed = (await r.kernel.getService<any>('protocol').getMetaItems({ type: 'action' })).items.filter((x: any) => x.name === ACTION).map((x: any) => `${x.objectName}|${x._packageId}|${x._provenance}`);
                record(S, `P4x listed ${w}`, { saved, listed });
                await offOn(r, S, `P4 a package's action beside one authored in the environment on ${w}`, ALPHA_OBJECT, ACTION, [ALPHA_OBJECT, target ?? 'global']);
            }, T);

            for (const [w, target, home] of [['another package\'s object', ALPHA_OTHER, null], ['no object', null, null], ['another package\'s object', ALPHA_OTHER, 'reboot'], ['no object', null, 'reboot']] as const) for (const [second, mk] of [['one object of its own', () => beta()], ['the platform', null]] as const) it(`P4b env first ${w} ${home} ${second}`, async () => {
                const name = second === 'the platform' ? 'add_team_member' : ACTION;
                const r = await rigOf([{ manifest: { ...alpha().manifest, actions: [] } }], env);
                let saved = 'ok';
                try { await author(r, name, target); } catch (e) { saved = String((e as any)?.code ?? '') + ' ' + String((e as Error).message).slice(0, 200); }
                if (mk) await install(r, mk());
                if (home) { const p = r.kernel.getService<any>('protocol'); await p.loadMetaFromDb?.(); }
                const listed = (await r.kernel.getService<any>('protocol').getMetaItems({ type: 'action' })).items.filter((x: any) => x.name === name).map((x: any) => `${x.objectName}|${x._packageId}|${x._provenance}`);
                const from = second === 'the platform' ? 'sys_team' : BETA_OBJECT;
                record(S, `P4x env action on ${w}, beside ${second}${home ? ', registry re-read' : ''}`, { saved, listed });
                await offOn(r, S, `P4 an action authored in the environment on ${w}, beside ${second}${home ? ', registry re-read' : ''}`, from, name, [from, target ?? 'global']);
            }, T);

            for (const [w, target] of [['the same object', ALPHA_OBJECT], ['no object, both', null]] as const) it(`P5b same key ${w}`, async () => {
                const a = target ? alpha() : { manifest: { ...alpha().manifest, actions: [action(ACTION, null, ALPHA)] } };
                const at = target ?? 'global';
                const r = await rigOf([a], env); const first = await sw(r, at, ACTION, false); await install(r, beta(target));
                const run1 = await go(r, at, ACTION); const off = await sw(r, at, ACTION, false); const on = await sw(r, at, ACTION, true);
                record(S, `P5b row off, then a second package takes the SAME key (${w})`, { first: short(first), runs: run1, off: short(off), offMsg: off.message, on: short(on), ledger: await led(r) });
            }, T);
            for (const [w, target] of [['another object', ALPHA_OTHER], ['no object', null]] as const) it(`P5b env beside embedded ${w}`, async () => {
                const r = await rigOf([{ manifest: { ...alpha().manifest, actions: [] } }], env); await author(r, ACTION, target);
                await install(r, own('com.qa.two', 'two', ['two_a'], [], [[action(ACTION, 'two_a', 'two')]]));
                await offOn(r, S, `P5b an action authored in the environment on ${w}, beside a package's action written inside its object`, 'two_a', ACTION, ['two_a', target ?? 'global']);
            }, T);
            if (env) it('P5b standalone stack', async () => {
                for (const [o, a, all] of [['sys_user', 'invite_user', ['sys_user', 'sys_member', 'sys_invitation', 'sys_organization']], ['sys_member', 'invite_user', []], ['sys_team', 'add_team_member', ['sys_team', 'sys_team_member']], ['sys_team_member', 'add_team_member', []]] as const) {
                    const root = mkdtempSync(join(tmpdir(), 'os-43414-sa-')); const artifactPath = join(root, 'objectstack.json');
                    writeFileSync(artifactPath, JSON.stringify({ manifest: HOST_MANIFEST, objects: [], views: [], apps: [], flows: [], requires: [] }));
                    const stack = await createStandaloneStack({ artifactPath, projectRoot: root, databaseUrl: ':memory:', skipSeedData: true, runPlatformMigrations: false });
                    const kernel = new Runtime({ cluster: false }).getKernel();
                    for (const p of stack.plugins) await kernel.use(p as any);
                    kernel.registerService('tenancy', { posture: 'single' } as any);
                    await kernel.use(createIdentityObjectsPlugin() as any);
                    await kernel.use({ name: 'qa.ledger-host', dependencies: ['com.objectstack.engine.objectql'], init: async (c: PluginContext) => { c.getService<ManifestService>('manifest').register({ id: 'com.qa.ledger', name: 'ledger', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysMetadataActivation] }); } } as Plugin);
                    await kernel.bootstrap();
                    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
                    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...ADMIN });
                    const r = { kernel, engine: kernel.getService<any>('objectql'), dispatcher, ctx: undefined as any, root } as Rig; live.push(r);
                    await offOn(r, 'createStandaloneStack', `P1s platform ${a}`, o, a, [...all]);
                }
            }, 120_000);

            it('P7 launch into a disabled package', async () => {
                const flow = { name: 'beta_flow', label: 'F', type: 'autolaunched', nodes: [], edges: [] };
                const gamma = own('com.qa.gamma', 'gamma', ['gamma_x'], [{ ...action(ACTION, 'gamma_x', 'gamma'), params: [{ name: 'p', label: 'P', objectOverride: BETA_OBJECT, field: 'name' }] }]);
                const r = await rigOf([alpha(), gamma], env); await install(r, { manifest: { ...beta().manifest, actions: [] } }); void flow;
                const before = short(await sw(r, ALPHA_OBJECT, ACTION, false));
                if (before === '200') await sw(r, ALPHA_OBJECT, ACTION, true);
                const dis = short(await http(r, 'PATCH', `/packages/${BETA}/disable`));
                const listed = (await r.kernel.getService<any>('protocol').getMetaItems({ type: 'action' })).items.filter((x: any) => x.name === ACTION).map((x: any) => `${x.objectName}|${x._packageId}`);
                const withheld = await go(r, 'gamma_x', ACTION);
                const off = await sw(r, ALPHA_OBJECT, ACTION, false); const l = await led(r);
                const viaWithheld = short(await sw(r, 'gamma_x', ACTION, false));
                await http(r, 'PATCH', `/packages/${BETA}/enable`);
                record(S, 'P7 enabled package C\'s action whose param reads an object of a disabled package B', { beforeDisable: before, disable: dis, listed, runWithheld: withheld, off: short(off), viaWithheld, ledgerAfterOff: l, afterEnableRunsC: await go(r, 'gamma_x', ACTION), onAfterEnable: short(await sw(r, ALPHA_OBJECT, ACTION, true)) });
            }, T);

            it('P8 enabled:true with no row, and with an on row', async () => {
                const r = await rigOf([alpha()], env); await install(r, beta(ALPHA_OTHER));
                record(S, 'P8 shared name, no row, on', { on: short(await sw(r, ALPHA_OBJECT, ACTION, true)), ledger: await led(r) });
                const r2 = await rigOf([alpha()], env);
                const a1 = short(await sw(r2, ALPHA_OBJECT, ACTION, true)); await install(r2, beta(ALPHA_OTHER));
                record(S, 'P8 row on, then second arrives, on', { first: a1, on: short(await sw(r2, ALPHA_OBJECT, ACTION, true)), off: short(await sw(r2, ALPHA_OBJECT, ACTION, false)), ledger: await led(r2) });
            }, T);

            it('P9 package beside the platform', async () => {
                const mk = own(BETA, 'beta', [BETA_OBJECT], [action('add_team_member', BETA_OBJECT, 'beta')]);
                const r = await rigOf([], env); await install(r, mk);
                await offOn(r, S, 'P9 an installed package declares the platform\'s name add_team_member on its own object', BETA_OBJECT, 'add_team_member', [BETA_OBJECT, 'sys_team']);
            }, T);
        });
    }
});
void expect; void it; void vi; void SHAPES3;
